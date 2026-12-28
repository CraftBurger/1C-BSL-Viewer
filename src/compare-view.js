// Режим сравнения Было/Стало (Встроенно, Рядом, Было) без утечек слушателей и дублирования логики.

import {
  extractCommentFolds,
  extractOutline,
  highlightBslLines,
} from './bsl-highlighter.js';
import { el, setStatus } from './dom.js';
import {
  getCurrentViewLine,
  getEnclosingFoldablesFromMap,
  getTopVisibleLine,
  scrollToLine,
  stepFoldAll,
  unfoldAncestorsOfLine,
  updateActiveOutlineForLine,
  updateFoldButtonsTitle,
} from './fold-search.js';
import { renderSideList } from './sidebar.js';
import { escapeText, isFile1CCode, releaseOutlineLock, state } from './state.js';

let callCompareTool = null;
let compareAbortCtrl = null;

export function registerCompareDeps({ callServerTool }) {
  callCompareTool = callServerTool;
}

// Снимает все временные слушатели текущего compareView перед перерисовкой или выходом
export function cleanupCompareView() {
  if (compareAbortCtrl) {
    compareAbortCtrl.abort();
    compareAbortCtrl = null;
  }
}

export function setOrigActiveLine(lineNum) {
  const prev = el.compareView.querySelector('.orig-row.active-line');
  if (prev) prev.classList.remove('active-line');
  state.origActiveLine = lineNum;
  const row = el.compareView.querySelector(`.orig-row[data-orig-line="${lineNum}"]`);
  if (row) row.classList.add('active-line');
}

export function applyOrigFolds() {
  const rows = el.compareView.querySelectorAll('.orig-row');
  const total = rows.length;
  if (total === 0) return;

  const hiddenMask = new Uint8Array(total + 1);
  for (const startLine of state.origFoldedLines) {
    const item = state.origFoldMap.get(startLine);
    if (!item) continue;
    const end = Math.min(item.endLine, total);
    for (let ln = item.line + 1; ln <= end; ln++) {
      hiddenMask[ln] = 1;
    }
  }

  for (let i = 0; i < total; i++) {
    const row = rows[i];
    const ln = i + 1;
    row.classList.toggle('folded-hidden', hiddenMask[ln] === 1);
    if (state.origFoldMap.has(ln)) {
      const isFolded = state.origFoldedLines.has(ln);
      row.classList.toggle('is-folded', isFolded);
      const btn = row.querySelector('.fold-btn');
      if (btn) {
        btn.textContent = isFolded ? '+' : '-';
        btn.classList.toggle('collapsed', isFolded);
        btn.title = isFolded ? 'Развернуть (Ctrl+Num+)' : 'Свернуть (Ctrl+Num-)';
      }
    }
  }
  updateFoldButtonsTitle();
}

export function toggleOrigFold(startLine) {
  if (!state.origFoldMap.has(startLine)) return;
  if (state.origFoldedLines.has(startLine)) state.origFoldedLines.delete(startLine);
  else state.origFoldedLines.add(startLine);
  applyOrigFolds();
  setOrigActiveLine(startLine);
}

export function collapseOrigCurrent() {
  if (state.origFoldMap.size === 0) return;
  const anchor = state.origActiveLine || 1;
  const target = getEnclosingFoldablesFromMap(state.origFoldMap, anchor).find(
    (it) => !state.origFoldedLines.has(it.line)
  );
  if (target) {
    state.origFoldedLines.add(target.line);
    applyOrigFolds();
    setOrigActiveLine(target.line);
  }
}

export function expandOrigCurrent() {
  if (state.origFoldMap.size === 0) return;
  const anchor = state.origActiveLine || 1;
  const target = getEnclosingFoldablesFromMap(state.origFoldMap, anchor).find((it) =>
    state.origFoldedLines.has(it.line)
  );
  if (target) {
    state.origFoldedLines.delete(target.line);
    applyOrigFolds();
    setOrigActiveLine(target.line);
  }
}

export function collapseOrigAll() {
  const stage = stepFoldAll(state.origFoldMap, state.origFoldedLines, 'collapse');
  applyOrigFolds();
  if (stage === 'methods') {
    setStatus('Свернуты методы и комментарии исходника (повторно - области)');
  } else if (stage === 'regions') {
    setStatus('Свернуты области, методы и комментарии (исходник)');
  } else {
    setStatus('Все области, методы и комментарии исходника уже свернуты');
  }
}

export function expandOrigAll() {
  const stage = stepFoldAll(state.origFoldMap, state.origFoldedLines, 'expand');
  applyOrigFolds();
  if (stage === 'regions') {
    setStatus('Развернуты области исходника (повторно - методы и комментарии)');
  } else if (stage === 'all') {
    setStatus('Развернуты все области, методы и комментарии (исходник)');
  } else {
    setStatus('Все области, методы и комментарии исходника уже развернуты');
  }
}

export function scrollCompareToLine(lineNum, options = {}) {
  const { align = 'center', fromOutline = false } = options;
  if (!el.compareView || state.compareMode === 'off') return;

  if (state.compareMode === 'orig') {
    let changed = false;
    for (const it of state.origFoldMap.values()) {
      if (it.line < lineNum && lineNum <= it.endLine && state.origFoldedLines.has(it.line)) {
        state.origFoldedLines.delete(it.line);
        changed = true;
      }
    }
    if (changed) applyOrigFolds();
    setOrigActiveLine(lineNum);
    updateActiveOutlineForLine(lineNum, !fromOutline);
    const row = el.compareView.querySelector(`.orig-row[data-orig-line="${lineNum}"]`);
    if (row) {
      row.scrollIntoView({ block: align === 'top' ? 'start' : 'center', behavior: 'smooth' });
    }
    return;
  }

  const scrollScope = el.compareView.querySelector('.cmp-pane-right') || el.compareView;
  let targetNode = scrollScope.querySelector(`[data-cmp-line="${lineNum}"]:not(.cmp-ctx-expander)`);
  if (!targetNode) {
    const allNodes = scrollScope.querySelectorAll('[data-cmp-line]:not(.cmp-ctx-expander)');
    for (const node of allNodes) {
      targetNode = node;
      if ((Number(node.dataset.cmpLine) || 0) >= lineNum) break;
    }
  }
  if (!targetNode) return;

  if (targetNode.classList.contains('cmp-hidden') && targetNode.dataset.ctxGroup && state.compareExpandGroupFn) {
    state.compareExpandGroupFn(Number(targetNode.dataset.ctxGroup));
  }

  targetNode.scrollIntoView({ block: align === 'top' ? 'start' : 'center', behavior: 'smooth' });
  const paneLeft = el.compareView.querySelector('.cmp-pane-left');
  const paneRight = el.compareView.querySelector('.cmp-pane-right');
  if (paneLeft && paneRight) {
    requestAnimationFrame(() => {
      paneLeft.scrollTop = paneRight.scrollTop;
    });
  }
  state.outlineLockedByClick = true;
  updateActiveOutlineForLine(lineNum, !fromOutline);
}

export function exitCompareMode() {
  const prevMode = state.compareMode;
  const rawAnchor = getCurrentViewLine();
  state.reqSeq.compare++;
  cleanupCompareView();
  state.compareMode = 'off';
  state.compareHunkRows = [];
  state.compareHunkIndex = -1;
  state.compareExpandGroupFn = null;
  state.origOutline = [];
  state.origFoldMap = new Map();
  state.origFoldedLines = new Set();
  state.origActiveLine = null;
  if (el.compareView) {
    el.compareView.classList.add('hidden');
    el.compareView.classList.remove('compare-side', 'compare-side-split');
    el.compareView.innerHTML = '';
  }
  if (el.codeScroll) el.codeScroll.classList.remove('compare-split-host');
  if (el.compareSeg) el.compareSeg.classList.add('hidden');
  if (el.btnCompareOnlyChanges) el.btnCompareOnlyChanges.classList.add('hidden');
  if (el.btnCompare) el.btnCompare.classList.remove('active');
  if (el.codeTable && state.file) el.codeTable.style.display = 'table';
  if (el.diffNav) el.diffNav.classList.toggle('hidden', state.diffHunks.length === 0);
  if (state.file) {
    const maxLine = Math.max(1, state.file.lineCount || 1);
    const anchorLine = Math.max(1, Math.min(rawAnchor, maxLine));
    if (anchorLine > 1) {
      const row = el.codeBody.querySelector(`.code-row[data-line="${anchorLine}"]`);
      if (row) {
        unfoldAncestorsOfLine(anchorLine);
        row.scrollIntoView({ block: 'center', behavior: 'auto' });
      }
    }
    if (prevMode === 'orig' && state.activeTab === 'outline') {
      renderSideList();
    }
    updateActiveOutlineForLine(anchorLine, false);
    setStatus(`Открыт: ${state.file.displayTitle || state.file.fileName}`);
  }
  updateFoldButtonsTitle();
}

export function setCompareContextCollapsed(collapsed) {
  const anchorLine = getCurrentViewLine();
  state.compareOnlyChanges = Boolean(collapsed);
  if (el.btnCompareOnlyChanges) {
    el.btnCompareOnlyChanges.classList.toggle('active', state.compareOnlyChanges);
  }
  renderCompareView(anchorLine);
  setStatus(
    state.compareOnlyChanges
      ? 'Свернуты неизмененные участки (оставлен контекст 4 строки)'
      : 'Развернуты все неизмененные строки'
  );
}

export function renderCompareView(anchorLineInput = 0) {
  if (!state.file || !state.compareData || state.compareMode === 'off') return;
  cleanupCompareView();
  compareAbortCtrl = new AbortController();
  const { signal } = compareAbortCtrl;

  const anchorLine = Number(anchorLineInput) || 0;
  const mode = state.compareMode;
  const cmp = state.compareData;
  const is1CCode = isFile1CCode(state.file);
  const hlOpts = { highlightQueries: state.prefs.highlightQueries };
  const oldText = cmp.baseContent || '';
  const newText = state.file.content || '';
  const oldHtml = is1CCode
    ? highlightBslLines(oldText, hlOpts).htmlLines
    : oldText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').map((ln) => escapeText(ln));
  const newHtml = is1CCode
    ? highlightBslLines(newText, hlOpts).htmlLines
    : newText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').map((ln) => escapeText(ln));

  const isSideUnwrapped = mode === 'side' && !state.prefs.wordWrap;
  el.compareView.classList.toggle('compare-side', mode === 'side' && !isSideUnwrapped);
  el.compareView.classList.toggle('compare-side-split', isSideUnwrapped);
  if (el.codeScroll) el.codeScroll.classList.toggle('compare-split-host', isSideUnwrapped);
  el.compareView.innerHTML = '';
  const frag = document.createDocumentFragment();
  const hunkRows = [];
  let ctxGroupCounter = 0;

  const mkCell = (cls, text, isHtml = false) => {
    const div = document.createElement('div');
    div.className = cls;
    if (isHtml) div.innerHTML = text || ' ';
    else div.textContent = text;
    return div;
  };

  const methodsOnly = (state.outline || []).filter((it) => it.kind === 'proc' || it.kind === 'func');
  const findMethodCovering = (ln) => {
    for (const m of methodsOnly) {
      if (m.line <= ln && ln <= m.endLine) return m;
    }
    return null;
  };

  const ctxGroups = new Map();

  const updateExpanderContent = (groupId) => {
    const g = ctxGroups.get(groupId);
    if (!g) return;
    const expanders = el.compareView.querySelectorAll(`[data-ctx-expander="${groupId}"]`);
    const rem = g.curEndIdx - g.curStartIdx + 1;
    if (rem <= 0) {
      for (const exp of expanders) exp.classList.add('cmp-hidden');
      return;
    }
    const topLine = g.baseNewStart + g.curStartIdx;
    const botLine = g.baseNewStart + g.curEndIdx;
    const topMethod = findMethodCovering(topLine);
    const botMethod = findMethodCovering(botLine);

    const topBtnCnt = topMethod ? Math.min(rem, topMethod.endLine - topLine + 1) : 0;
    const botBtnCnt = botMethod ? Math.min(rem, botLine - botMethod.line + 1) : 0;

    const showDownMethod = topMethod && topBtnCnt > 0 && topBtnCnt < rem;
    const showUpMethod = botMethod && botBtnCnt > 0 && botBtnCnt < rem;
    const sameMethodInside = Boolean(topMethod && botMethod && topMethod === botMethod);

    for (const exp of expanders) {
      exp.dataset.cmpLine = String(botLine);
      exp.innerHTML = '';
      if (showDownMethod) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cmp-exp-btn cmp-exp-method';
        b.textContent = `↓ До конца ${topMethod.name} (+${topBtnCnt})`;
        b.title = `Показать строки ${topLine}..${topMethod.endLine} до конца метода ${topMethod.name}`;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          revealRange(groupId, g.curStartIdx, g.curStartIdx + topBtnCnt - 1, 'top');
        });
        exp.appendChild(b);
      }

      const bAll = document.createElement('button');
      bAll.type = 'button';
      bAll.className = 'cmp-exp-btn cmp-exp-all';
      bAll.textContent = sameMethodInside
        ? `... Показать ${rem} стр. внутри ${topMethod.name} (${topLine}..${botLine})`
        : `... Показать все ${rem} стр. (${topLine}..${botLine})`;
      bAll.title = `Раскрыть все ${rem} неизмененных строк`;
      bAll.addEventListener('click', (e) => {
        e.stopPropagation();
        revealRange(groupId, g.curStartIdx, g.curEndIdx, 'all');
      });
      exp.appendChild(bAll);

      if (showUpMethod) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cmp-exp-btn cmp-exp-method';
        b.textContent = `↑ До начала ${botMethod.name} (+${botBtnCnt})`;
        b.title = `Показать строки ${botMethod.line}..${botLine} до начала метода ${botMethod.name}`;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          revealRange(groupId, g.curEndIdx - botBtnCnt + 1, g.curEndIdx, 'bot');
        });
        exp.appendChild(b);
      }
    }
  };

  const revealRange = (groupId, fromIdx, toIdx, edge) => {
    const g = ctxGroups.get(groupId);
    if (!g) return;
    const rows = el.compareView.querySelectorAll(`[data-ctx-group="${groupId}"]`);
    let lastTopRevealed = null;
    for (const r of rows) {
      const idx = Number(r.dataset.ctxIdx);
      if (idx >= fromIdx && idx <= toIdx) {
        r.classList.remove('cmp-hidden');
        if (edge === 'top') lastTopRevealed = r;
      }
    }
    if (edge === 'all') {
      g.curStartIdx = g.curEndIdx + 1;
    } else if (edge === 'top') {
      g.curStartIdx = toIdx + 1;
      const expanders = el.compareView.querySelectorAll(`[data-ctx-expander="${groupId}"]`);
      for (const exp of expanders) {
        const parent = exp.parentNode;
        if (!parent) continue;
        const anchor = parent.querySelector(`[data-ctx-group="${groupId}"][data-ctx-idx="${toIdx}"]`);
        if (anchor && anchor.nextSibling !== exp) {
          parent.insertBefore(exp, anchor.nextSibling);
        }
      }
    } else if (edge === 'bot') {
      g.curEndIdx = fromIdx - 1;
      const expanders = el.compareView.querySelectorAll(`[data-ctx-expander="${groupId}"]`);
      for (const exp of expanders) {
        const parent = exp.parentNode;
        if (!parent) continue;
        const anchor = parent.querySelector(`[data-ctx-group="${groupId}"][data-ctx-idx="${fromIdx}"]`);
        if (anchor && exp.nextSibling !== anchor) {
          parent.insertBefore(exp, anchor);
        }
      }
    }
    updateExpanderContent(groupId);
    if (lastTopRevealed) {
      lastTopRevealed.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
  };

  const makeExpanderRow = (groupId, hiddenCount, newStartLine, newEndLine) => {
    if (!ctxGroups.has(groupId)) {
      ctxGroups.set(groupId, {
        curStartIdx: 0,
        curEndIdx: hiddenCount - 1,
        baseNewStart: newStartLine,
      });
    }
    const div = document.createElement('div');
    div.className = 'cmp-ctx-expander' + (state.compareOnlyChanges ? '' : ' cmp-hidden');
    div.dataset.ctxExpander = String(groupId);
    div.dataset.cmpLine = String(newEndLine);
    return div;
  };

  const hunks = cmp.hunks || [];
  const hasChanges = hunks.some((h) => h[0] !== 'eq');
  const CTX_LINES = 4;
  const MIN_COLLAPSE = 6;

  if (mode === 'orig') {
    const origOutline = is1CCode ? extractOutline(oldText) : [];
    const origComments = is1CCode ? extractCommentFolds(oldText) : [];
    state.origOutline = origOutline;
    state.origFoldMap = new Map();
    state.origFoldedLines = new Set();
    state.origActiveLine = null;
    for (const it of origOutline) {
      if (it.endLine > it.line && !state.origFoldMap.has(it.line)) {
        state.origFoldMap.set(it.line, it);
      }
    }
    const foldCommentsOnOpen = state.prefs.foldCommentsOnOpen !== false;
    for (const cf of origComments) {
      if (cf.endLine > cf.line && !state.origFoldMap.has(cf.line)) {
        state.origFoldMap.set(cf.line, cf);
        if (foldCommentsOnOpen) state.origFoldedLines.add(cf.line);
      }
    }

    const head = document.createElement('div');
    head.className = 'cmp-head';
    head.textContent = `Было (исходник: ${cmp.baseLabel || cmp.basePath}) - ${oldHtml.length} стр.`;
    frag.appendChild(head);

    for (let i = 0; i < oldHtml.length; i++) {
      const ln = i + 1;
      const foldItem = state.origFoldMap.get(ln) || null;
      const row = document.createElement('div');
      row.className = 'cmp-row cmp-row-orig orig-row';
      row.dataset.origLine = String(ln);
      row.dataset.cmpLine = String(ln);

      const cellNum = mkCell('cmp-num', String(ln));
      const cellFold = document.createElement('div');
      cellFold.className = 'line-fold';
      if (foldItem) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'fold-btn';
        btn.dataset.origFold = String(ln);
        btn.textContent = '-';
        btn.title = 'Свернуть (Ctrl+Num-)';
        cellFold.appendChild(btn);
      }

      const cellCode = mkCell('cmp-code', oldHtml[i], true);
      if (foldItem) {
        const hiddenCount = foldItem.endLine - foldItem.line;
        const badge = document.createElement('span');
        badge.className = 'fold-ellipsis';
        badge.dataset.origExpand = String(ln);
        badge.textContent = `... (${hiddenCount} стр.)`;
        badge.title = 'Развернуть (Ctrl+Num+)';
        cellCode.appendChild(badge);
      }

      row.appendChild(cellNum);
      row.appendChild(cellFold);
      row.appendChild(cellCode);
      frag.appendChild(row);
    }

    // Делегированный обработчик кликов для режима Было (с автоочисткой через signal)
    el.compareView.addEventListener(
      'click',
      (e) => {
        const target = e.target && e.target.nodeType === 1 ? e.target : e.target?.parentElement;
        if (!target) return;
        const foldBtn = target.closest('[data-orig-fold]');
        if (foldBtn) {
          e.stopPropagation();
          toggleOrigFold(Number(foldBtn.dataset.origFold));
          return;
        }
        const expBadge = target.closest('[data-orig-expand]');
        if (expBadge) {
          e.stopPropagation();
          const ln = Number(expBadge.dataset.origExpand);
          if (state.origFoldedLines.has(ln)) toggleOrigFold(ln);
          return;
        }
        const row = target.closest('.orig-row');
        if (row) {
          const ln = Number(row.dataset.origLine);
          if (ln) setOrigActiveLine(ln);
        }
      },
      { signal }
    );
  } else if (mode === 'inline') {
    const head = document.createElement('div');
    head.className = 'cmp-head';
    head.textContent = `Сравнение (встроенно): ${cmp.baseLabel || 'эталон'} -> текущая версия`;
    frag.appendChild(head);

    const makeInlineEqRow = (oLn, nLn, ctxGroup = 0, ctxIdx = -1) => {
      const row = document.createElement('div');
      row.className = 'cmp-row cmp-row-inline';
      row.dataset.origLine = String(oLn);
      row.dataset.cmpLine = String(nLn);
      if (ctxGroup) {
        row.dataset.ctxGroup = String(ctxGroup);
        row.dataset.ctxIdx = String(ctxIdx);
        if (state.compareOnlyChanges) row.classList.add('cmp-hidden');
      }
      row.appendChild(mkCell('cmp-num', String(oLn)));
      row.appendChild(mkCell('cmp-num', String(nLn)));
      row.appendChild(mkCell('cmp-sign', ''));
      row.appendChild(mkCell('cmp-code', newHtml[nLn - 1], true));
      return row;
    };

    for (let hIdx = 0; hIdx < hunks.length; hIdx++) {
      const [type, oStart, oCnt, nStart, nCnt] = hunks[hIdx];
      if (type === 'eq') {
        const keepTop = !hasChanges || hIdx === 0 ? 0 : CTX_LINES;
        const keepBot = !hasChanges || hIdx === hunks.length - 1 ? 0 : CTX_LINES;
        const midCnt = hasChanges ? nCnt - keepTop - keepBot : 0;
        if (midCnt >= MIN_COLLAPSE) {
          for (let k = 0; k < keepTop; k++) {
            frag.appendChild(makeInlineEqRow(oStart + k, nStart + k));
          }
          const grp = ++ctxGroupCounter;
          frag.appendChild(makeExpanderRow(grp, midCnt, nStart + keepTop, nStart + keepTop + midCnt - 1));
          for (let k = keepTop; k < keepTop + midCnt; k++) {
            frag.appendChild(makeInlineEqRow(oStart + k, nStart + k, grp, k - keepTop));
          }
          for (let k = nCnt - keepBot; k < nCnt; k++) {
            frag.appendChild(makeInlineEqRow(oStart + k, nStart + k));
          }
        } else {
          for (let k = 0; k < nCnt; k++) {
            frag.appendChild(makeInlineEqRow(oStart + k, nStart + k));
          }
        }
      } else {
        let firstRow = null;
        for (let k = 0; k < oCnt; k++) {
          const row = document.createElement('div');
          row.className = 'cmp-row cmp-row-inline cmp-del';
          row.dataset.origLine = String(oStart + k);
          row.dataset.cmpLine = String(nStart);
          row.appendChild(mkCell('cmp-num', String(oStart + k)));
          row.appendChild(mkCell('cmp-num', ''));
          row.appendChild(mkCell('cmp-sign', '-'));
          row.appendChild(mkCell('cmp-code', oldHtml[oStart + k - 1], true));
          if (!firstRow) firstRow = row;
          frag.appendChild(row);
        }
        for (let k = 0; k < nCnt; k++) {
          const row = document.createElement('div');
          row.className = 'cmp-row cmp-row-inline cmp-ins';
          row.dataset.cmpLine = String(nStart + k);
          row.appendChild(mkCell('cmp-num', ''));
          row.appendChild(mkCell('cmp-num', String(nStart + k)));
          row.appendChild(mkCell('cmp-sign', '+'));
          row.appendChild(mkCell('cmp-code', newHtml[nStart + k - 1], true));
          if (!firstRow) firstRow = row;
          frag.appendChild(row);
        }
        if (firstRow) hunkRows.push({ row: firstRow, pairRow: null, line: nStart });
      }
    }
  } else if (mode === 'side' && isSideUnwrapped) {
    const paneLeft = document.createElement('div');
    paneLeft.className = 'cmp-pane cmp-pane-left';
    const innerLeft = document.createElement('div');
    innerLeft.className = 'cmp-pane-inner';
    const headL = document.createElement('div');
    headL.className = 'cmp-head';
    headL.textContent = `Было: ${cmp.baseLabel || 'эталон'}`;
    innerLeft.appendChild(headL);

    const paneRight = document.createElement('div');
    paneRight.className = 'cmp-pane cmp-pane-right cmp-sep';
    const innerRight = document.createElement('div');
    innerRight.className = 'cmp-pane-inner';
    const headR = document.createElement('div');
    headR.className = 'cmp-head';
    headR.textContent = 'Стало: текущая версия';
    innerRight.appendChild(headR);

    const makePaneRow = (
      numText,
      codeHtml,
      rowExtraCls,
      cellCls,
      ctxGroup = 0,
      cmpLine = 0,
      ctxIdx = -1,
      origLine = 0
    ) => {
      const row = document.createElement('div');
      row.className = 'cmp-row cmp-row-pane' + rowExtraCls;
      if (origLine) row.dataset.origLine = String(origLine);
      if (cmpLine) row.dataset.cmpLine = String(cmpLine);
      if (ctxGroup) {
        row.dataset.ctxGroup = String(ctxGroup);
        row.dataset.ctxIdx = String(ctxIdx);
        if (state.compareOnlyChanges) row.classList.add('cmp-hidden');
      }
      row.appendChild(mkCell('cmp-num' + cellCls, numText));
      row.appendChild(mkCell('cmp-code' + cellCls, codeHtml, true));
      return row;
    };

    for (let hIdx = 0; hIdx < hunks.length; hIdx++) {
      const [type, oStart, oCnt, nStart, nCnt] = hunks[hIdx];
      if (type === 'eq') {
        const keepTop = !hasChanges || hIdx === 0 ? 0 : CTX_LINES;
        const keepBot = !hasChanges || hIdx === hunks.length - 1 ? 0 : CTX_LINES;
        const midCnt = hasChanges ? nCnt - keepTop - keepBot : 0;
        const pushEqPair = (k, grp = 0, ctxIdx = -1) => {
          innerLeft.appendChild(makePaneRow(String(oStart + k), oldHtml[oStart + k - 1], '', '', grp, 0, ctxIdx, oStart + k));
          innerRight.appendChild(makePaneRow(String(nStart + k), newHtml[nStart + k - 1], '', '', grp, nStart + k, ctxIdx, 0));
        };
        if (midCnt >= MIN_COLLAPSE) {
          for (let k = 0; k < keepTop; k++) pushEqPair(k, 0);
          const grp = ++ctxGroupCounter;
          innerLeft.appendChild(makeExpanderRow(grp, midCnt, nStart + keepTop, nStart + keepTop + midCnt - 1));
          innerRight.appendChild(makeExpanderRow(grp, midCnt, nStart + keepTop, nStart + keepTop + midCnt - 1));
          for (let k = keepTop; k < keepTop + midCnt; k++) pushEqPair(k, grp, k - keepTop);
          for (let k = nCnt - keepBot; k < nCnt; k++) pushEqPair(k, 0);
        } else {
          for (let k = 0; k < nCnt; k++) pushEqPair(k, 0);
        }
      } else {
        const rowsCount = Math.max(oCnt, nCnt);
        let firstLeftRow = null;
        let firstRightRow = null;
        for (let k = 0; k < rowsCount; k++) {
          let lRow;
          if (k < oCnt) {
            lRow = makePaneRow(String(oStart + k), oldHtml[oStart + k - 1], '', ' cmp-del', 0, 0, -1, oStart + k);
          } else {
            lRow = makePaneRow('', ' ', '', ' cmp-empty', 0, 0, -1, 0);
          }
          innerLeft.appendChild(lRow);
          if (!firstLeftRow) firstLeftRow = lRow;

          let rRow;
          if (k < nCnt) {
            rRow = makePaneRow(String(nStart + k), newHtml[nStart + k - 1], '', ' cmp-ins', 0, nStart + k);
          } else {
            rRow = makePaneRow('', ' ', '', ' cmp-empty', 0, nStart);
          }
          innerRight.appendChild(rRow);
          if (!firstRightRow) firstRightRow = rRow;
        }
        if (firstRightRow) {
          hunkRows.push({ row: firstRightRow, pairRow: firstLeftRow, line: nStart });
        }
      }
    }

    paneLeft.appendChild(innerLeft);
    paneRight.appendChild(innerRight);

    let syncingScroll = false;
    let splitScrollRaf = 0;
    const scheduleSplitOutlineSync = () => {
      if (state.outlineLockedByClick || splitScrollRaf) return;
      splitScrollRaf = requestAnimationFrame(() => {
        splitScrollRaf = 0;
        if (state.outlineLockedByClick || state.compareMode !== 'side') return;
        const topLine = getCurrentViewLine();
        updateActiveOutlineForLine(topLine, true);
      });
    };
    paneLeft.addEventListener('wheel', releaseOutlineLock, { passive: true, signal });
    paneRight.addEventListener('wheel', releaseOutlineLock, { passive: true, signal });
    paneLeft.addEventListener('mousedown', releaseOutlineLock, { signal });
    paneRight.addEventListener('mousedown', releaseOutlineLock, { signal });
    paneLeft.addEventListener(
      'scroll',
      () => {
        if (syncingScroll) return;
        syncingScroll = true;
        paneRight.scrollTop = paneLeft.scrollTop;
        paneRight.scrollLeft = paneLeft.scrollLeft;
        syncingScroll = false;
        scheduleSplitOutlineSync();
      },
      { signal }
    );
    paneRight.addEventListener(
      'scroll',
      () => {
        if (syncingScroll) return;
        syncingScroll = true;
        paneLeft.scrollTop = paneRight.scrollTop;
        paneLeft.scrollLeft = paneRight.scrollLeft;
        syncingScroll = false;
        scheduleSplitOutlineSync();
      },
      { signal }
    );

    frag.appendChild(paneLeft);
    frag.appendChild(paneRight);
  } else if (mode === 'side') {
    const head = document.createElement('div');
    head.className = 'cmp-head cmp-head-side';
    const hL = document.createElement('div');
    hL.textContent = `Было: ${cmp.baseLabel || 'эталон'}`;
    const hR = document.createElement('div');
    hR.className = 'cmp-sep';
    hR.textContent = 'Стало: текущая версия';
    head.appendChild(hL);
    head.appendChild(hR);
    frag.appendChild(head);

    const makeSideEqRow = (oLn, nLn, ctxGroup = 0, ctxIdx = -1) => {
      const row = document.createElement('div');
      row.className = 'cmp-row cmp-row-side';
      row.dataset.origLine = String(oLn);
      row.dataset.cmpLine = String(nLn);
      if (ctxGroup) {
        row.dataset.ctxGroup = String(ctxGroup);
        row.dataset.ctxIdx = String(ctxIdx);
        if (state.compareOnlyChanges) row.classList.add('cmp-hidden');
      }
      const leftCode = mkCell('cmp-code', oldHtml[oLn - 1], true);
      leftCode.dataset.cmpSide = 'left';
      const rightCode = mkCell('cmp-code', newHtml[nLn - 1], true);
      rightCode.dataset.cmpSide = 'right';
      row.appendChild(mkCell('cmp-num', String(oLn)));
      row.appendChild(leftCode);
      row.appendChild(mkCell('cmp-num cmp-sep', String(nLn)));
      row.appendChild(rightCode);
      return row;
    };

    for (let hIdx = 0; hIdx < hunks.length; hIdx++) {
      const [type, oStart, oCnt, nStart, nCnt] = hunks[hIdx];
      if (type === 'eq') {
        const keepTop = !hasChanges || hIdx === 0 ? 0 : CTX_LINES;
        const keepBot = !hasChanges || hIdx === hunks.length - 1 ? 0 : CTX_LINES;
        const midCnt = hasChanges ? nCnt - keepTop - keepBot : 0;
        if (midCnt >= MIN_COLLAPSE) {
          for (let k = 0; k < keepTop; k++) {
            frag.appendChild(makeSideEqRow(oStart + k, nStart + k));
          }
          const grp = ++ctxGroupCounter;
          frag.appendChild(makeExpanderRow(grp, midCnt, nStart + keepTop, nStart + keepTop + midCnt - 1));
          for (let k = keepTop; k < keepTop + midCnt; k++) {
            frag.appendChild(makeSideEqRow(oStart + k, nStart + k, grp, k - keepTop));
          }
          for (let k = nCnt - keepBot; k < nCnt; k++) {
            frag.appendChild(makeSideEqRow(oStart + k, nStart + k));
          }
        } else {
          for (let k = 0; k < nCnt; k++) {
            frag.appendChild(makeSideEqRow(oStart + k, nStart + k));
          }
        }
      } else {
        const rowsCount = Math.max(oCnt, nCnt);
        let firstRow = null;
        for (let k = 0; k < rowsCount; k++) {
          const row = document.createElement('div');
          row.className = 'cmp-row cmp-row-side';
          if (k < oCnt) row.dataset.origLine = String(oStart + k);
          row.dataset.cmpLine = String(k < nCnt ? nStart + k : nStart);
          if (k < oCnt) {
            row.appendChild(mkCell('cmp-num cmp-del', String(oStart + k)));
            const lCell = mkCell('cmp-code cmp-del', oldHtml[oStart + k - 1], true);
            lCell.dataset.cmpSide = 'left';
            row.appendChild(lCell);
          } else {
            row.appendChild(mkCell('cmp-num cmp-empty', ''));
            const lCell = mkCell('cmp-code cmp-empty', '');
            lCell.dataset.cmpSide = 'left';
            row.appendChild(lCell);
          }
          if (k < nCnt) {
            row.appendChild(mkCell('cmp-num cmp-sep cmp-ins', String(nStart + k)));
            const rCell = mkCell('cmp-code cmp-ins', newHtml[nStart + k - 1], true);
            rCell.dataset.cmpSide = 'right';
            row.appendChild(rCell);
          } else {
            row.appendChild(mkCell('cmp-num cmp-sep cmp-empty', ''));
            const rCell = mkCell('cmp-code cmp-empty', '');
            rCell.dataset.cmpSide = 'right';
            row.appendChild(rCell);
          }
          if (!firstRow) firstRow = row;
          frag.appendChild(row);
        }
        if (firstRow) hunkRows.push({ row: firstRow, pairRow: null, line: nStart });
      }
    }
  }

  el.compareView.appendChild(frag);
  for (const grpId of ctxGroups.keys()) {
    updateExpanderContent(grpId);
  }
  state.compareExpandGroupFn = (groupId) => {
    const g = ctxGroups.get(groupId);
    if (!g) return;
    const rows = el.compareView.querySelectorAll(`[data-ctx-group="${groupId}"]`);
    for (const r of rows) r.classList.remove('cmp-hidden');
    g.curStartIdx = g.curEndIdx + 1;
    updateExpanderContent(groupId);
  };
  if (mode === 'orig') {
    applyOrigFolds();
  }
  state.compareHunkRows = hunkRows;
  state.compareHunkIndex = -1;

  el.codeTable.style.display = 'none';
  el.compareView.classList.remove('hidden');
  if (el.btnCompare) el.btnCompare.classList.add('active');
  if (el.compareSeg) el.compareSeg.classList.remove('hidden');
  if (el.btnCompareOnlyChanges) {
    const showCtxToggle = mode !== 'orig' && ctxGroupCounter > 0;
    el.btnCompareOnlyChanges.classList.toggle('hidden', !showCtxToggle);
    el.btnCompareOnlyChanges.classList.toggle('active', state.compareOnlyChanges);
  }
  for (const b of el.compareSegBtns) {
    b.classList.toggle('active', b.dataset.mode === mode);
  }
  if (el.diffNav) {
    el.diffNav.classList.toggle('hidden', mode === 'orig' || hunkRows.length === 0);
  }
  if (state.activeTab === 'outline') {
    renderSideList();
  }

  const scrollScope = el.compareView.querySelector('.cmp-pane-right') || el.compareView;
  if (anchorLine > 1) {
    const visibleNodes = scrollScope.querySelectorAll('[data-cmp-line]:not(.cmp-hidden):not(.folded-hidden)');
    let targetNode = null;
    for (const node of visibleNodes) {
      targetNode = node;
      if ((Number(node.dataset.cmpLine) || 0) >= anchorLine) break;
    }
    if (targetNode) {
      targetNode.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  } else {
    el.codeScroll.scrollTop = 0;
  }
  const modeTitle = mode === 'side' ? 'рядом' : mode === 'orig' ? 'исходник' : 'встроенно';
  updateFoldButtonsTitle();
  setStatus(`Сравнение (${modeTitle}) с ${cmp.baseLabel || 'эталоном'}`);
}

export async function enterCompareMode(modeInput = '') {
  if (!state.file || !state.file.diff?.hasBase || !callCompareTool) return;
  const seq = ++state.reqSeq.compare;
  const targetFilePath = state.file.filePath;
  const anchorLine = getCurrentViewLine();
  const targetMode = modeInput || state.prefs.compareLayout || 'inline';
  const baseId = state.selectedBaseId || state.file.diff?.activeBaseId || '';

  if (
    !state.compareData ||
    state.compareData.filePath !== targetFilePath ||
    state.compareData.baseId !== baseId
  ) {
    setStatus('Загрузка исходной версии для сравнения...');
    try {
      const res = await callCompareTool({
        name: 'get_file_compare',
        arguments: { filePath: targetFilePath, baseId },
      });
      if (seq !== state.reqSeq.compare || !state.file || state.file.filePath !== targetFilePath) {
        return;
      }
      if (res.isError) {
        setStatus(res.content?.[0]?.text || 'Не удалось загрузить исходник');
        return;
      }
      state.compareData = res.structuredContent;
    } catch (err) {
      if (seq !== state.reqSeq.compare) return;
      setStatus(`Ошибка сравнения: ${err.message}`);
      return;
    }
  }

  if (seq !== state.reqSeq.compare || !state.file || state.file.filePath !== targetFilePath) return;
  state.compareMode = targetMode;
  renderCompareView(anchorLine);
}

export function jumpDiffHunk(delta) {
  if (state.compareMode !== 'off') {
    const items = state.compareHunkRows || [];
    if (items.length === 0) return;
    if (state.compareHunkIndex >= 0 && items[state.compareHunkIndex]) {
      const prev = items[state.compareHunkIndex];
      if (prev.row) prev.row.classList.remove('cmp-hunk-focus');
      if (prev.pairRow) prev.pairRow.classList.remove('cmp-hunk-focus');
    }
    if (state.compareHunkIndex < 0) {
      const cur = getCurrentViewLine();
      if (delta > 0) {
        const nextIdx = items.findIndex((it) => it.line > cur);
        state.compareHunkIndex = nextIdx >= 0 ? nextIdx : 0;
      } else {
        let prevIdx = items.length - 1;
        for (let i = items.length - 1; i >= 0; i--) {
          if (items[i].line < cur) {
            prevIdx = i;
            break;
          }
        }
        state.compareHunkIndex = prevIdx;
      }
    } else {
      state.compareHunkIndex = (state.compareHunkIndex + delta + items.length) % items.length;
    }
    const item = items[state.compareHunkIndex];
    if (item.row) item.row.classList.add('cmp-hunk-focus');
    if (item.pairRow) item.pairRow.classList.add('cmp-hunk-focus');
    if (item.row) item.row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const paneLeft = el.compareView.querySelector('.cmp-pane-left');
    const paneRight = el.compareView.querySelector('.cmp-pane-right');
    if (paneLeft && paneRight) {
      requestAnimationFrame(() => {
        paneLeft.scrollTop = paneRight.scrollTop;
      });
    }
    setStatus(`Изменение ${state.compareHunkIndex + 1} / ${items.length}`);
    return;
  }

  if (!state.diffHunks || state.diffHunks.length === 0) return;
  if (state.diffHunkIndex < 0) {
    const cur = state.activeLine || getTopVisibleLine();
    if (delta > 0) {
      const nextIdx = state.diffHunks.findIndex((ln) => ln > cur);
      state.diffHunkIndex = nextIdx >= 0 ? nextIdx : 0;
    } else {
      let prevIdx = state.diffHunks.length - 1;
      for (let i = state.diffHunks.length - 1; i >= 0; i--) {
        if (state.diffHunks[i] < cur) {
          prevIdx = i;
          break;
        }
      }
      state.diffHunkIndex = prevIdx;
    }
  } else {
    state.diffHunkIndex = (state.diffHunkIndex + delta + state.diffHunks.length) % state.diffHunks.length;
  }
  const targetLn = state.diffHunks[state.diffHunkIndex];
  scrollToLine(targetLn, { align: 'center' });
  setStatus(`Изменение ${state.diffHunkIndex + 1} / ${state.diffHunks.length} (стр. ${targetLn})`);
}
