// Общая логика сворачивания блоков, оглавления, поиска по тексту, навигации Ctrl+G,
// выделения идентификатора по dblclick и извлечения чистого выделения для "В чат".

import { el, setStatus, syncClearButtons } from './dom.js';
import { state } from './state.js';

const BSL_WORD_CHAR_RE = /[А-Яа-яЁёA-Za-z0-9_]/;

let deps = {
  scrollCompareToLine: () => {},
  collapseOrigCurrent: () => {},
  expandOrigCurrent: () => {},
  collapseOrigAll: () => {},
  expandOrigAll: () => {},
};

export function registerFoldSearchDeps(nextDeps) {
  deps = { ...deps, ...nextDeps };
}

// Двухшаговое сворачивание/разворачивание (переиспользуется в обычном просмотре и Сравнить -> Было):
// Свернуть: 1) методы и комментарии, 2) области.
// Развернуть: 1) области, 2) методы и комментарии.
export function stepFoldAll(foldMap, foldedLines, action) {
  if (!foldMap || foldMap.size === 0) return 'noop';

  if (action === 'collapse') {
    let hasUnfoldedNonRegion = false;
    let hasUnfoldedRegion = false;
    for (const it of foldMap.values()) {
      if (foldedLines.has(it.line)) continue;
      if (it.kind === 'region') hasUnfoldedRegion = true;
      else hasUnfoldedNonRegion = true;
    }
    if (hasUnfoldedNonRegion) {
      for (const it of foldMap.values()) {
        if (it.kind !== 'region') foldedLines.add(it.line);
      }
      return 'methods';
    }
    if (hasUnfoldedRegion) {
      for (const startLine of foldMap.keys()) {
        foldedLines.add(startLine);
      }
      return 'regions';
    }
    return 'noop';
  }

  let hasFoldedRegion = false;
  for (const it of foldMap.values()) {
    if (it.kind === 'region' && foldedLines.has(it.line)) {
      hasFoldedRegion = true;
      break;
    }
  }
  if (hasFoldedRegion) {
    for (const it of foldMap.values()) {
      if (it.kind === 'region') foldedLines.delete(it.line);
    }
    return foldedLines.size > 0 ? 'regions' : 'all';
  }
  if (foldedLines.size > 0) {
    foldedLines.clear();
    return 'all';
  }
  return 'noop';
}

// Возвращает вложенные сворачиваемые блоки вокруг строки (от внутреннего к внешнему)
export function getEnclosingFoldablesFromMap(foldMap, lineNum) {
  const res = [];
  for (const it of foldMap.values()) {
    if (it.endLine > it.line && it.line <= lineNum && lineNum <= it.endLine) {
      res.push(it);
    }
  }
  res.sort((a, b) => {
    const spanDiff = (a.endLine - a.line) - (b.endLine - b.line);
    if (spanDiff !== 0) return spanDiff;
    const rank = (k) => (k === 'comment' ? 0 : k === 'region' ? 2 : 1);
    const rankDiff = rank(a.kind) - rank(b.kind);
    if (rankDiff !== 0) return rankDiff;
    return b.line - a.line;
  });
  return res;
}

// Обновляет доступность и всплывающие подсказки кнопок "-", "+" и "Поиск"
export function updateFoldButtonsTitle() {
  if (el.btnSearch) {
    const searchUnavailable = !state.file || state.compareMode !== 'off';
    el.btnSearch.disabled = searchUnavailable;
    el.btnSearch.title = !state.file
      ? 'Откройте модуль для поиска'
      : state.compareMode !== 'off'
        ? 'Поиск по модулю недоступен в режиме сравнения'
        : 'Поиск по модулю (Ctrl+F)';
    if (searchUnavailable && el.searchBar && !el.searchBar.classList.contains('hidden')) {
      el.searchBar.classList.add('hidden');
      runSearch('', false);
    }
  }
  if (!el.btnFoldAll || !el.btnUnfoldAll) return;
  if (state.compareMode === 'inline' || state.compareMode === 'side') {
    el.btnFoldAll.disabled = true;
    el.btnUnfoldAll.disabled = true;
    el.btnFoldAll.title = 'Сворачивание методов и областей недоступно в этом режиме сравнения (используйте "Только изм.")';
    el.btnUnfoldAll.title = 'Разворачивание методов и областей недоступно в этом режиме сравнения (используйте "Только изм.")';
    return;
  }
  const map = state.compareMode === 'orig' ? state.origFoldMap : state.foldMap;
  const folded = state.compareMode === 'orig' ? state.origFoldedLines : state.foldedLines;
  if (!state.file || !map || map.size === 0) {
    el.btnFoldAll.disabled = true;
    el.btnUnfoldAll.disabled = true;
    el.btnFoldAll.title = 'Нет областей, методов или комментариев для сворачивания';
    el.btnUnfoldAll.title = 'Нет областей, методов или комментариев для разворачивания';
    return;
  }

  let hasUnfoldedNonRegion = false;
  let hasUnfoldedRegion = false;
  let hasFoldedRegion = false;
  let hasFoldedNonRegion = false;

  for (const it of map.values()) {
    const isFolded = folded.has(it.line);
    if (it.kind === 'region') {
      if (isFolded) hasFoldedRegion = true;
      else hasUnfoldedRegion = true;
    } else {
      if (isFolded) hasFoldedNonRegion = true;
      else hasUnfoldedNonRegion = true;
    }
  }

  el.btnFoldAll.disabled = !(hasUnfoldedNonRegion || hasUnfoldedRegion);
  el.btnUnfoldAll.disabled = !(hasFoldedRegion || hasFoldedNonRegion);

  if (hasUnfoldedNonRegion && hasUnfoldedRegion) {
    el.btnFoldAll.title = 'Свернуть методы и комментарии (1-й шаг; повторно - области) [Ctrl+Shift+Num-]';
  } else if (hasUnfoldedNonRegion) {
    el.btnFoldAll.title = 'Свернуть методы и комментарии [Ctrl+Shift+Num-]';
  } else if (hasUnfoldedRegion) {
    el.btnFoldAll.title = 'Свернуть области (2-й шаг) [Ctrl+Shift+Num-]';
  } else {
    el.btnFoldAll.title = 'Все области, методы и комментарии уже свернуты [Ctrl+Shift+Num-]';
  }

  if (hasFoldedRegion && hasFoldedNonRegion) {
    el.btnUnfoldAll.title = 'Развернуть области (1-й шаг; повторно - методы и комментарии) [Ctrl+Shift+Num+]';
  } else if (hasFoldedRegion) {
    el.btnUnfoldAll.title = 'Развернуть области [Ctrl+Shift+Num+]';
  } else if (hasFoldedNonRegion) {
    el.btnUnfoldAll.title = 'Развернуть методы и комментарии (2-й шаг) [Ctrl+Shift+Num+]';
  } else {
    el.btnUnfoldAll.title = 'Все области, методы и комментарии уже развернуты [Ctrl+Shift+Num+]';
  }
}

export function findOutlineAtLine(lineNum) {
  const list = state.compareMode === 'orig' ? state.origOutline : state.outline;
  let method = null;
  let region = null;
  for (const it of list || []) {
    if (it.kind === 'region') {
      if (it.line <= lineNum && lineNum <= (it.endLine || Infinity)) {
        region = it;
      }
    } else if (it.line <= lineNum && lineNum <= (it.endLine || Infinity)) {
      method = it;
    }
  }
  return { method, region };
}

export function updateActiveOutlineForLine(lineNum, scrollOutlineIntoView = true) {
  const { method, region } = findOutlineAtLine(lineNum);
  const nextOutlineLine = method ? method.line : region ? region.line : null;
  const nextRegionLine = region ? region.line : null;

  if (method) {
    const prefix = method.kind === 'func' ? 'Функция' : 'Процедура';
    setStatus(`${prefix} ${method.name}() (стр. ${lineNum})`);
  } else if (region) {
    setStatus(`#Область ${region.name} (стр. ${lineNum})`);
  }

  if (nextOutlineLine === state.activeOutlineLine && nextRegionLine === state.activeRegionLine) {
    return;
  }

  state.activeOutlineLine = nextOutlineLine;
  state.activeRegionLine = nextRegionLine;

  if (state.activeTab !== 'outline') return;

  const nodes = el.sideList.querySelectorAll('.list-item[data-outline-line]');
  let activeNode = null;
  for (const node of nodes) {
    const ln = Number(node.dataset.outlineLine);
    const isAct = ln === nextOutlineLine;
    const isReg = ln === nextRegionLine && !isAct;
    node.classList.toggle('active', isAct);
    node.classList.toggle('active-region', isReg);
    if (isAct) activeNode = node;
  }

  if (scrollOutlineIntoView && activeNode) {
    activeNode.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }
}

export function getTopVisibleLine() {
  const rows = state.visibleRows;
  const count = rows.length;
  if (count === 0) return 1;
  const probeY = el.codeScroll.getBoundingClientRect().top + 32;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rows[mid].getBoundingClientRect().top <= probeY) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return Number(rows[lo].dataset.line) || 1;
}

export function getCurrentViewLine() {
  if (state.compareMode === 'off') {
    if (state.activeLine && el.codeScroll) {
      const row = el.codeBody.querySelector(`.code-row[data-line="${state.activeLine}"]`);
      if (row && !row.classList.contains('folded-hidden')) {
        const sr = el.codeScroll.getBoundingClientRect();
        const rr = row.getBoundingClientRect();
        if (rr.bottom >= sr.top && rr.top <= sr.bottom) {
          return state.activeLine;
        }
      }
    }
    return getTopVisibleLine();
  }
  const container = el.compareView.querySelector('.cmp-pane-right') || el.codeScroll;
  if (!container) return state.activeLine || 1;
  const topEdge = container.getBoundingClientRect().top + 36;
  const scope = el.compareView.querySelector('.cmp-pane-right') || el.compareView;
  const nodes = scope.querySelectorAll('[data-cmp-line]:not(.cmp-hidden):not(.folded-hidden)');
  let best = 1;
  for (const node of nodes) {
    const ln = Number(node.dataset.cmpLine) || 1;
    best = ln;
    if (node.getBoundingClientRect().top >= topEdge) {
      return ln;
    }
  }
  return best;
}

export function applyFolds() {
  const rows = el.codeBody.rows;
  const total = rows.length;
  if (total === 0) {
    state.visibleRows = [];
    updateFoldButtonsTitle();
    return;
  }

  const hiddenMask = new Uint8Array(total + 1);
  for (const startLine of state.foldedLines) {
    const item = state.foldMap.get(startLine);
    if (!item) continue;
    const end = Math.min(item.endLine, total);
    for (let ln = item.line + 1; ln <= end; ln++) {
      hiddenMask[ln] = 1;
    }
  }

  const visibleRows = [];
  for (let i = 0; i < total; i++) {
    const row = rows[i];
    const ln = i + 1;
    const isHidden = hiddenMask[ln] === 1;
    row.classList.toggle('folded-hidden', isHidden);
    if (!isHidden) {
      visibleRows.push(row);
    }
    if (state.foldMap.has(ln)) {
      const isFolded = state.foldedLines.has(ln);
      row.classList.toggle('is-folded', isFolded);
      const btn = row.querySelector('.fold-btn');
      if (btn) {
        btn.textContent = isFolded ? '+' : '-';
        btn.classList.toggle('collapsed', isFolded);
        btn.title = isFolded ? 'Развернуть (Ctrl+Num+)' : 'Свернуть (Ctrl+Num-)';
      }
    }
  }
  state.visibleRows = visibleRows;
  updateFoldButtonsTitle();
}

export function unfoldAncestorsOfLine(lineNum) {
  let changed = false;
  for (const it of state.foldMap.values()) {
    if (it.line < lineNum && lineNum <= it.endLine && state.foldedLines.has(it.line)) {
      state.foldedLines.delete(it.line);
      changed = true;
    }
  }
  if (changed) {
    applyFolds();
  }
}

function getCurrentAnchorLine() {
  if (state.activeLine) {
    const row = el.codeBody.querySelector(`.code-row[data-line="${state.activeLine}"]`);
    if (row && !row.classList.contains('folded-hidden')) {
      if (state.outlineLockedByClick) return state.activeLine;
      const rr = row.getBoundingClientRect();
      const sr = el.codeScroll.getBoundingClientRect();
      if (rr.bottom >= sr.top && rr.top <= sr.bottom) {
        return state.activeLine;
      }
    }
  }
  return getTopVisibleLine();
}

function scrollRowIntoViewIfNeeded(lineNum) {
  const row = el.codeBody.querySelector(`.code-row[data-line="${lineNum}"]`);
  if (!row || row.classList.contains('folded-hidden')) return;
  const rr = row.getBoundingClientRect();
  const sr = el.codeScroll.getBoundingClientRect();
  if (rr.top < sr.top || rr.bottom > sr.bottom) {
    const rowTop = rr.top - sr.top + el.codeScroll.scrollTop;
    el.codeScroll.scrollTo({ top: Math.max(0, rowTop - 24), behavior: 'auto' });
  }
}

export function setActiveLine(lineNum, scrollOutlineIntoView = true, isTarget = false) {
  state.outlineLockedByClick = true;
  const prev = el.codeBody.querySelector('.code-row.active-line');
  if (prev) prev.classList.remove('active-line');
  const prevTarget = el.codeBody.querySelector('.code-row.target-line');
  if (prevTarget) prevTarget.classList.remove('target-line');
  state.activeLine = lineNum;
  const row = el.codeBody.querySelector(`.code-row[data-line="${lineNum}"]`);
  if (row) {
    row.classList.add('active-line');
    if (isTarget) {
      void row.offsetWidth;
      row.classList.add('target-line');
    }
  }
  updateActiveOutlineForLine(lineNum, scrollOutlineIntoView);
}

export function collapseBlock(startLine) {
  const item = state.foldMap.get(startLine);
  if (!item) return false;
  state.foldedLines.add(startLine);
  applyFolds();
  setActiveLine(item.line, true);
  scrollRowIntoViewIfNeeded(item.line);
  return true;
}

export function expandBlock(startLine) {
  if (!state.foldedLines.has(startLine)) return false;
  state.foldedLines.delete(startLine);
  applyFolds();
  setActiveLine(startLine, true);
  return true;
}

export function toggleFold(startLine) {
  if (state.foldedLines.has(startLine)) {
    expandBlock(startLine);
  } else {
    collapseBlock(startLine);
  }
}

export function collapseCurrent() {
  if (state.compareMode === 'orig') {
    deps.collapseOrigCurrent();
    return;
  }
  if (state.compareMode !== 'off' || !state.file || state.foldMap.size === 0) return;
  const anchor = getCurrentAnchorLine();
  const stack = getEnclosingFoldablesFromMap(state.foldMap, anchor);
  const target = stack.find((it) => !state.foldedLines.has(it.line));
  if (target) collapseBlock(target.line);
}

export function expandCurrent() {
  if (state.compareMode === 'orig') {
    deps.expandOrigCurrent();
    return;
  }
  if (state.compareMode !== 'off' || !state.file || state.foldMap.size === 0) return;
  const anchor = getCurrentAnchorLine();
  const stack = getEnclosingFoldablesFromMap(state.foldMap, anchor);
  const target = stack.find((it) => state.foldedLines.has(it.line));
  if (target) expandBlock(target.line);
}

export function collapseAll() {
  if (state.compareMode === 'orig') {
    deps.collapseOrigAll();
    return;
  }
  if (state.compareMode !== 'off' || !state.file || state.foldMap.size === 0) return;
  const stage = stepFoldAll(state.foldMap, state.foldedLines, 'collapse');
  applyFolds();
  if (state.activeLine) {
    const row = el.codeBody.querySelector(`.code-row[data-line="${state.activeLine}"]`);
    if (row && row.classList.contains('folded-hidden')) {
      const foldedStack = getEnclosingFoldablesFromMap(state.foldMap, state.activeLine).filter((it) =>
        state.foldedLines.has(it.line)
      );
      const outermostFolded = foldedStack[foldedStack.length - 1];
      if (outermostFolded) setActiveLine(outermostFolded.line, true);
    }
  }
  if (stage === 'methods') {
    setStatus('Свернуты методы и комментарии (нажмите еще раз, чтобы свернуть области)');
  } else if (stage === 'regions') {
    setStatus('Свернуты области, методы и комментарии');
  } else {
    setStatus('Все области, методы и комментарии уже свернуты');
  }
}

export function expandAll() {
  if (state.compareMode === 'orig') {
    deps.expandOrigAll();
    return;
  }
  if (state.compareMode !== 'off' || !state.file) return;
  const stage = stepFoldAll(state.foldMap, state.foldedLines, 'expand');
  applyFolds();
  if (stage === 'regions') {
    setStatus('Развернуты области (нажмите еще раз, чтобы развернуть методы и комментарии)');
  } else if (stage === 'all') {
    setStatus('Развернуты все области, методы и комментарии');
  } else {
    setStatus('Все области, методы и комментарии уже развернуты');
  }
}

export function scrollToLine(lineNum, options = {}) {
  if (state.compareMode !== 'off') {
    deps.scrollCompareToLine(lineNum, options);
    return;
  }
  const { align = 'center', fromOutline = false, isTarget = false } = options;
  unfoldAncestorsOfLine(lineNum);
  setActiveLine(lineNum, !fromOutline, isTarget);
  const row = el.codeBody.querySelector(`.code-row[data-line="${lineNum}"]`);
  if (!row) return;
  if (align === 'top') {
    const rowTop = row.getBoundingClientRect().top - el.codeScroll.getBoundingClientRect().top + el.codeScroll.scrollTop;
    el.codeScroll.scrollTo({ top: Math.max(0, rowTop - 24), behavior: 'smooth' });
  } else {
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

export function collectCodeTextNodes(codeCell) {
  const nodes = [];
  const walker = document.createTreeWalker(codeCell, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
      const parentEl = node.parentElement;
      if (parentEl && (parentEl.closest('.fold-ellipsis') || parentEl.closest('.fold-diff-badge'))) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let current = walker.nextNode();
  while (current) {
    nodes.push(current);
    current = walker.nextNode();
  }
  return nodes;
}

function getCaretPoint(x, y) {
  if (typeof document.caretRangeFromPoint === 'function') {
    const r = document.caretRangeFromPoint(x, y);
    if (r) return { node: r.startContainer, offset: r.startOffset };
  }
  if (typeof document.caretPositionFromPoint === 'function') {
    const pos = document.caretPositionFromPoint(x, y);
    if (pos) return { node: pos.offsetNode, offset: pos.offset };
  }
  return null;
}

function locateOffsetInSegments(segments, flatOffset, isEnd = false) {
  for (const seg of segments) {
    if (isEnd ? flatOffset <= seg.end : flatOffset < seg.end) {
      return { node: seg.node, offset: Math.max(0, flatOffset - seg.start) };
    }
  }
  const last = segments[segments.length - 1];
  return last ? { node: last.node, offset: last.end - last.start } : null;
}

// Выделение идентификатора 1С по двойному клику без захвата окружающих пробелов
export function handleCodeDoubleClick(e, codeCellSelector) {
  if (e.detail !== 2) return;
  const targetEl = e.target && e.target.nodeType === 1 ? e.target : e.target?.parentElement;
  if (!targetEl || targetEl.closest('.fold-ellipsis') || targetEl.closest('.fold-diff-badge')) return;
  const codeCell = targetEl.closest(codeCellSelector);
  if (!codeCell) return;

  const caret = getCaretPoint(e.clientX, e.clientY);
  if (!caret || !codeCell.contains(caret.node)) return;

  const textNodes = collectCodeTextNodes(codeCell);
  if (textNodes.length === 0) return;

  const segments = [];
  let fullText = '';
  let clickIdx = -1;
  for (const node of textNodes) {
    const start = fullText.length;
    fullText += node.nodeValue || '';
    const end = fullText.length;
    segments.push({ node, start, end });
    if (node === caret.node) {
      clickIdx = start + Math.min(caret.offset, end - start);
    }
  }
  if (clickIdx < 0 || fullText.length === 0) return;

  if (
    (clickIdx >= fullText.length || !BSL_WORD_CHAR_RE.test(fullText[clickIdx])) &&
    clickIdx > 0 &&
    BSL_WORD_CHAR_RE.test(fullText[clickIdx - 1])
  ) {
    clickIdx--;
  }
  if (clickIdx >= fullText.length || !BSL_WORD_CHAR_RE.test(fullText[clickIdx])) return;

  let wordStart = clickIdx;
  let wordEnd = clickIdx + 1;
  while (wordStart > 0 && BSL_WORD_CHAR_RE.test(fullText[wordStart - 1])) wordStart--;
  while (wordEnd < fullText.length && BSL_WORD_CHAR_RE.test(fullText[wordEnd])) wordEnd++;

  const startPos = locateOffsetInSegments(segments, wordStart, false);
  const endPos = locateOffsetInSegments(segments, wordEnd, true);
  if (!startPos || !endPos) return;

  const sel = window.getSelection ? window.getSelection() : null;
  if (!sel) return;
  const range = document.createRange();
  range.setStart(startPos.node, startPos.offset);
  range.setEnd(endPos.node, endPos.offset);
  sel.removeAllRanges();
  sel.addRange(range);
}

export function getSelectedCodeInfo() {
  const sel = window.getSelection ? window.getSelection() : null;
  if (!sel || sel.isCollapsed || !el.codeTable) return null;
  const anchorNode = sel.anchorNode;
  if (!anchorNode || !el.codeTable.contains(anchorNode)) return null;
  const raw = sel.toString();
  if (!raw) return null;
  const firstLine = raw.split(/\r?\n/).find((s) => s.trim().length > 0) || '';
  const text = firstLine.trim();
  if (!text || text.length > 200) return null;
  const anchorEl = anchorNode.nodeType === 1 ? anchorNode : anchorNode.parentElement;
  const rowEl = anchorEl ? anchorEl.closest('.code-row') : null;
  const line = rowEl ? Number(rowEl.dataset.line) : null;
  return { text, line };
}

// Убирает пустые переводы строк по краям и хвостовые пробелы, сохраняя ведущие отступы первой строки
export function trimSelectedCodeBlock(text) {
  const norm = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return norm
    .replace(/^(?:[ \t]*\n)+/, '')
    .replace(/(?:\n[ \t]*)+$/, '')
    .trimEnd();
}

// Форматирует массив выбранных строк из режима Сравнить -> Встроенно (inline):
// если есть и удаленные, и добавленные/обычные строки - выдает diff с префиксами "- " / "+ " / "  ";
// если только удаленные - чистый исходник "Было"; иначе - чистый новый код.
export function formatInlineSelectedRows(rowsInfo) {
  const hasDel = rowsInfo.some((r) => r.kind === 'del');
  const hasIns = rowsInfo.some((r) => r.kind === 'ins');
  const hasEq = rowsInfo.some((r) => r.kind === 'eq');

  if (hasDel && (hasIns || hasEq)) {
    const lines = rowsInfo.map((r) => {
      const prefix = r.kind === 'del' ? '- ' : r.kind === 'ins' ? '+ ' : '  ';
      return prefix + r.text;
    });
    return {
      text: trimSelectedCodeBlock(lines.join('\n')),
      source: 'diff',
      isDiff: true,
    };
  }
  if (hasDel) {
    return {
      text: trimSelectedCodeBlock(rowsInfo.map((r) => r.text).join('\n')),
      source: 'orig',
      isDiff: false,
    };
  }
  const cleanRows = rowsInfo.filter((r) => r.kind !== 'del');
  return {
    text: trimSelectedCodeBlock(cleanRows.map((r) => r.text).join('\n')),
    source: 'current',
    isDiff: false,
  };
}

function getCleanCellText(cellEl) {
  if (!cellEl) return '';
  const clone = cellEl.cloneNode(true);
  for (const junk of clone.querySelectorAll('.fold-ellipsis, .fold-diff-badge, .fold-btn')) {
    junk.remove();
  }
  return (clone.textContent || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function extractNodeCodeText(rootEl) {
  const wrapper = document.createElement('div');
  wrapper.appendChild(rootEl);
  for (const junk of wrapper.querySelectorAll(
    '.fold-ellipsis, .fold-diff-badge, .fold-btn, .line-num, .line-fold, .cmp-num, .cmp-sign, .cmp-head, .cmp-ctx-expander'
  )) {
    junk.remove();
  }
  return wrapper;
}

export function extractCleanCodeSelection() {
  const sel = window.getSelection ? window.getSelection() : null;
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  const inTable = el.codeTable && el.codeTable.contains(range.commonAncestorContainer);
  const inCompare = el.compareView && el.compareView.contains(range.commonAncestorContainer);
  if (!inTable && !inCompare) return null;

  const startEl =
    range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
  const endEl =
    range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;

  const containsRow = (row) => typeof sel.containsNode === 'function' && sel.containsNode(row, true);

  // 1. Обычный просмотр (#codeTable)
  if (inTable) {
    const rows = Array.from(el.codeTable.querySelectorAll('.code-row')).filter(containsRow);
    const lineNums = rows.map((r) => Number(r.dataset.line || 0)).filter((n) => n > 0);
    const wrapper = extractNodeCodeText(range.cloneContents());
    const clonedRows = wrapper.querySelectorAll('tr');
    const rawText =
      clonedRows.length > 0
        ? Array.from(clonedRows, (cr) => (cr.textContent || '').replace(/\r\n/g, '\n')).join('\n')
        : wrapper.textContent || '';
    const cleanText = trimSelectedCodeBlock(rawText);
    if (!cleanText) return null;
    return {
      text: cleanText,
      startLine: lineNums.length > 0 ? Math.min(...lineNums) : null,
      endLine: lineNums.length > 0 ? Math.max(...lineNums) : null,
      source: 'current',
      isDiff: false,
    };
  }

  // 2. Сравнить -> Было (orig)
  if (state.compareMode === 'orig') {
    const rows = Array.from(el.compareView.querySelectorAll('.orig-row')).filter(containsRow);
    const lineNums = rows.map((r) => Number(r.dataset.origLine || 0)).filter((n) => n > 0);
    const wrapper = extractNodeCodeText(range.cloneContents());
    const clonedRows = wrapper.querySelectorAll('.cmp-row');
    const rawText =
      clonedRows.length > 0
        ? Array.from(clonedRows, (cr) => (cr.textContent || '').replace(/\r\n/g, '\n')).join('\n')
        : wrapper.textContent || '';
    const cleanText = trimSelectedCodeBlock(rawText);
    if (!cleanText) return null;
    return {
      text: cleanText,
      startLine: lineNums.length > 0 ? Math.min(...lineNums) : null,
      endLine: lineNums.length > 0 ? Math.max(...lineNums) : null,
      source: 'orig',
      isDiff: false,
    };
  }

  // 3. Сравнить -> Рядом без переноса (compare-side-split: .cmp-pane-left и .cmp-pane-right)
  const paneLeft = el.compareView.querySelector('.cmp-pane-left');
  const paneRight = el.compareView.querySelector('.cmp-pane-right');
  if (paneLeft && paneRight) {
    const inLeft =
      paneLeft.contains(range.commonAncestorContainer) ||
      (Boolean(startEl && paneLeft.contains(startEl)) && Boolean(endEl && paneLeft.contains(endEl)));
    const targetPane = inLeft ? paneLeft : paneRight;
    const isOrig = inLeft;
    const rows = Array.from(targetPane.querySelectorAll('.cmp-row')).filter(containsRow);
    const lineNums = rows
      .map((r) => Number(isOrig ? r.dataset.origLine || 0 : r.dataset.cmpLine || 0))
      .filter((n) => n > 0);

    let cleanText = '';
    if (rows.length <= 1 && targetPane.contains(range.commonAncestorContainer)) {
      const wrapper = extractNodeCodeText(range.cloneContents());
      cleanText = trimSelectedCodeBlock(wrapper.textContent || '');
    } else {
      const outLines = [];
      for (const r of rows) {
        const codeCell = r.querySelector('.cmp-code');
        if (!codeCell || codeCell.classList.contains('cmp-empty')) continue;
        outLines.push(getCleanCellText(codeCell));
      }
      cleanText = trimSelectedCodeBlock(outLines.join('\n'));
    }
    if (!cleanText) return null;
    return {
      text: cleanText,
      startLine: lineNums.length > 0 ? Math.min(...lineNums) : null,
      endLine: lineNums.length > 0 ? Math.max(...lineNums) : null,
      source: isOrig ? 'orig' : 'current',
      isDiff: false,
    };
  }

  // 4. Сравнить -> Рядом с переносом (cmp-row-side: колонки data-cmp-side="left" и "right")
  if (state.compareMode === 'side') {
    const rows = Array.from(el.compareView.querySelectorAll('.cmp-row-side')).filter(containsRow);
    const startLeft = Boolean(startEl && startEl.closest('[data-cmp-side="left"]'));
    const endLeft = Boolean(endEl && endEl.closest('[data-cmp-side="left"]'));
    const startRight = Boolean(startEl && startEl.closest('[data-cmp-side="right"]'));
    const endRight = Boolean(endEl && endEl.closest('[data-cmp-side="right"]'));
    const onlyLeft = startLeft && endLeft && !startRight && !endRight;
    const colAttr = onlyLeft ? 'left' : 'right';

    const lineNums = rows
      .map((r) => Number(onlyLeft ? r.dataset.origLine || 0 : r.dataset.cmpLine || 0))
      .filter((n) => n > 0);

    let cleanText = '';
    if (rows.length === 1 && range.commonAncestorContainer.nodeType !== 9) {
      const commonEl =
        range.commonAncestorContainer.nodeType === 1
          ? range.commonAncestorContainer
          : range.commonAncestorContainer.parentElement;
      const singleCell = commonEl ? commonEl.closest('.cmp-code') : null;
      if (singleCell) {
        const wrapper = extractNodeCodeText(range.cloneContents());
        cleanText = trimSelectedCodeBlock(wrapper.textContent || '');
      }
    }
    if (!cleanText) {
      const outLines = [];
      for (const r of rows) {
        const cell = r.querySelector(`.cmp-code[data-cmp-side="${colAttr}"]`);
        if (!cell || cell.classList.contains('cmp-empty')) continue;
        outLines.push(getCleanCellText(cell));
      }
      cleanText = trimSelectedCodeBlock(outLines.join('\n'));
    }
    if (!cleanText) return null;
    return {
      text: cleanText,
      startLine: lineNums.length > 0 ? Math.min(...lineNums) : null,
      endLine: lineNums.length > 0 ? Math.max(...lineNums) : null,
      source: onlyLeft ? 'orig' : 'current',
      isDiff: false,
    };
  }

  // 5. Сравнить -> Встроенно (inline)
  const inlineRows = Array.from(el.compareView.querySelectorAll('.cmp-row-inline')).filter(containsRow);
  if (inlineRows.length === 0) return null;

  if (inlineRows.length === 1) {
    const onlyRow = inlineRows[0];
    const isDel = onlyRow.classList.contains('cmp-del');
    const wrapper = extractNodeCodeText(range.cloneContents());
    const cleanText = trimSelectedCodeBlock(wrapper.textContent || '');
    if (!cleanText) return null;
    const ln = Number(isDel ? onlyRow.dataset.origLine || 0 : onlyRow.dataset.cmpLine || 0) || null;
    return {
      text: cleanText,
      startLine: ln,
      endLine: ln,
      source: isDel ? 'orig' : 'current',
      isDiff: false,
    };
  }

  const rowsInfo = [];
  for (const r of inlineRows) {
    const kind = r.classList.contains('cmp-del')
      ? 'del'
      : r.classList.contains('cmp-ins')
        ? 'ins'
        : 'eq';
    const codeCell = r.querySelector('.cmp-code');
    rowsInfo.push({
      kind,
      text: getCleanCellText(codeCell),
      origLine: Number(r.dataset.origLine || 0),
      cmpLine: Number(r.dataset.cmpLine || 0),
    });
  }
  const formatted = formatInlineSelectedRows(rowsInfo);
  if (!formatted.text) return null;

  const lineNums = rowsInfo
    .filter((r) => (formatted.source === 'orig' ? r.kind === 'del' : r.kind !== 'del' || formatted.isDiff))
    .map((r) => (formatted.source === 'orig' ? r.origLine : r.cmpLine || r.origLine))
    .filter((n) => n > 0);

  return {
    text: formatted.text,
    startLine: lineNums.length > 0 ? Math.min(...lineNums) : null,
    endLine: lineNums.length > 0 ? Math.max(...lineNums) : null,
    source: formatted.source,
    isDiff: formatted.isDiff,
  };
}

export function clearSearchHighlights() {
  const marks = el.codeBody.querySelectorAll('mark.search-hit');
  const touchedParents = new Set();
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    touchedParents.add(parent);
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
  }
  for (const parent of touchedParents) {
    parent.normalize();
  }
  const rows = el.codeBody.querySelectorAll('.code-row.search-match');
  for (const r of rows) {
    r.classList.remove('search-match');
  }
}

function highlightRowMatches(row, lineNum, queryLower) {
  const tdCode = row.querySelector('.line-code');
  if (!tdCode) return [];

  const textNodes = collectCodeTextNodes(tdCode);
  if (textNodes.length === 0) return [];

  const segments = [];
  let fullText = '';
  for (const node of textNodes) {
    const val = node.nodeValue;
    const start = fullText.length;
    fullText += val;
    segments.push({ node, start, end: fullText.length });
  }

  const lowerFull = fullText.toLowerCase();
  const qLen = queryLower.length;
  const ranges = [];
  let pos = 0;
  while (pos <= lowerFull.length - qLen) {
    const found = lowerFull.indexOf(queryLower, pos);
    if (found < 0) break;
    ranges.push({ start: found, end: found + qLen });
    pos = found + qLen;
  }
  if (ranges.length === 0) return [];

  const matches = ranges.map(() => ({ line: lineNum, marks: [] }));

  for (let rIdx = ranges.length - 1; rIdx >= 0; rIdx--) {
    const range = ranges[rIdx];
    const marksForRange = [];
    for (let sIdx = segments.length - 1; sIdx >= 0; sIdx--) {
      const seg = segments[sIdx];
      if (seg.end <= range.start || seg.start >= range.end) continue;
      const localStart = Math.max(0, range.start - seg.start);
      const localEnd = Math.min(seg.end - seg.start, range.end - seg.start);
      if (localEnd <= localStart) continue;

      let targetNode = seg.node;
      if (localEnd < targetNode.nodeValue.length) {
        targetNode.splitText(localEnd);
      }
      if (localStart > 0) {
        targetNode = targetNode.splitText(localStart);
      }

      const mark = document.createElement('mark');
      mark.className = 'search-hit';
      targetNode.parentNode.insertBefore(mark, targetNode);
      mark.appendChild(targetNode);
      marksForRange.unshift(mark);
    }
    matches[rIdx].marks = marksForRange;
  }

  row.classList.add('search-match');
  return matches;
}

function applyCurrentSearchHighlight(scrollToMatch = true) {
  const prevMarks = el.codeBody.querySelectorAll('mark.search-hit-current');
  for (const m of prevMarks) {
    m.classList.remove('search-hit-current');
  }
  if (state.searchIndex < 0 || state.searchIndex >= state.searchMatches.length) return;

  const match = state.searchMatches[state.searchIndex];
  for (const m of match.marks) {
    m.classList.add('search-hit-current');
  }

  if (scrollToMatch) {
    scrollToLine(match.line, { align: 'center' });
    const firstMark = match.marks[0];
    if (firstMark && typeof firstMark.scrollIntoView === 'function') {
      firstMark.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
    }
  }
}

export function runSearch(query, jumpFirst = true, preferLine = null) {
  state.searchQuery = query;
  state.searchMatches = [];
  state.searchIndex = -1;

  clearSearchHighlights();

  const q = (query || '').trim().toLowerCase();
  if (!q || !state.file) {
    el.searchCount.textContent = '';
    return;
  }

  const rawLines = state.file.content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  for (let i = 0; i < rawLines.length; i++) {
    if (rawLines[i].toLowerCase().includes(q)) {
      const ln = i + 1;
      const row = el.codeBody.rows[i];
      if (!row) continue;
      const lineMatches = highlightRowMatches(row, ln, q);
      for (const m of lineMatches) {
        state.searchMatches.push(m);
      }
    }
  }

  if (state.searchMatches.length === 0) {
    el.searchCount.textContent = '0 совпадений';
    return;
  }

  let idx = 0;
  if (preferLine) {
    const exact = state.searchMatches.findIndex((m) => m.line === preferLine);
    if (exact >= 0) {
      idx = exact;
    } else {
      const after = state.searchMatches.findIndex((m) => m.line >= preferLine);
      idx = after >= 0 ? after : 0;
    }
  }

  state.searchIndex = idx;
  el.searchCount.textContent = `${idx + 1} / ${state.searchMatches.length}`;
  const targetLn = state.searchMatches[idx].line;
  const keepPosition = Boolean(preferLine && targetLn === preferLine);
  applyCurrentSearchHighlight(jumpFirst && !keepPosition);
  if (jumpFirst && keepPosition) {
    setActiveLine(targetLn, true);
  }
}

export function jumpSearch(delta) {
  if (state.searchMatches.length === 0) return;
  state.searchIndex = (state.searchIndex + delta + state.searchMatches.length) % state.searchMatches.length;
  el.searchCount.textContent = `${state.searchIndex + 1} / ${state.searchMatches.length}`;
  applyCurrentSearchHighlight(true);
}

export function getActiveViewMaxLine() {
  if (state.compareMode === 'orig' && state.compareData && typeof state.compareData.baseContent === 'string') {
    return Math.max(1, state.compareData.baseContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').length);
  }
  return Math.max(1, state.file?.lineCount || 1);
}

export function openGotoBar() {
  if (!state.file) return;
  const maxLine = getActiveViewMaxLine();
  const curLine = state.compareMode !== 'off' ? getCurrentViewLine() : state.activeLine;
  el.searchBar.classList.add('hidden');
  el.gotoBar.classList.remove('hidden');
  el.gotoInput.max = String(maxLine);
  el.gotoInput.value = curLine ? String(curLine) : '';
  el.gotoHint.textContent = `1 .. ${maxLine}`;
  el.gotoInput.focus();
  el.gotoInput.select();
}

export function closeGotoBar() {
  el.gotoBar.classList.add('hidden');
}

export function submitGotoLine() {
  if (!state.file) return;
  const maxLine = getActiveViewMaxLine();
  const parsed = parseInt(el.gotoInput.value, 10);
  if (Number.isNaN(parsed)) return;
  const clamped = Math.min(maxLine, Math.max(1, parsed));
  scrollToLine(clamped, { align: 'center', isTarget: true });
  closeGotoBar();
}

export function openSearchBar(allowToggle = false) {
  if (!state.file || state.compareMode !== 'off') return;
  const sel = getSelectedCodeInfo();
  closeGotoBar();
  if (allowToggle && !sel && !el.searchBar.classList.contains('hidden')) {
    el.searchBar.classList.add('hidden');
    runSearch('', false);
    return;
  }
  el.searchBar.classList.remove('hidden');
  if (sel) {
    el.searchInput.value = sel.text;
    syncClearButtons();
    runSearch(sel.text, true, sel.line);
  } else if (el.searchInput.value) {
    syncClearButtons();
    runSearch(el.searchInput.value, false);
  } else {
    syncClearButtons();
  }
  el.searchInput.focus();
  el.searchInput.select();
}
