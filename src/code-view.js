// Рендер основного просмотра модуля (код, фолды, подсветка diff и индикаторы в свернутых блоках).

import {
  extractCommentFolds,
  extractOutline,
  highlightBslLines,
} from './bsl-highlighter.js';
import { el, updateStatusRight } from './dom.js';
import {
  runSearch,
  updateActiveOutlineForLine,
  updateFoldButtonsTitle,
} from './fold-search.js';
import { renderSideList, syncSidebarActiveFile } from './sidebar.js';
import {
  escapeText,
  formatRangeDiffText,
  isFile1CCode,
  state,
} from './state.js';

let cleanupCompareCb = () => {};

export function registerCodeViewDeps({ cleanupCompareView }) {
  if (cleanupCompareView) cleanupCompareCb = cleanupCompareView;
}

export function renderCode() {
  if (!state.file || typeof state.file.content !== 'string') {
    el.codeTable.style.display = 'none';
    el.emptyState.style.display = 'block';
    el.fileTitle.textContent = 'Файл не выбран';
    el.fileMeta.textContent = '';
    updateFoldButtonsTitle();
    return;
  }

  const f = state.file;
  const matchedHighlighted = state.highlightedFiles.get(f.filePath.toLowerCase()) || null;
  el.fileTitle.textContent = (matchedHighlighted && matchedHighlighted.label) || f.displayTitle || f.filePath;
  el.fileTitle.title = f.filePath;
  el.fileMeta.textContent = `${f.lineCount} стр. | ${(f.sizeBytes / 1024).toFixed(1)} КБ`;
  el.pathInput.value = (state.dirListing && state.dirListing.dirPath) || f.dirPath || '';

  const is1CCode = isFile1CCode(f);
  let htmlLines;
  let commentFolds = [];
  if (is1CCode) {
    htmlLines = highlightBslLines(f.content, {
      highlightQueries: state.prefs.highlightQueries,
    }).htmlLines;
    state.outline = extractOutline(f.content);
    commentFolds = extractCommentFolds(f.content);
  } else {
    htmlLines = f.content
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((ln) => escapeText(ln));
    state.outline = [];
  }
  state.origOutline = [];
  state.foldedLines = new Set();
  state.foldMap = new Map();
  for (const it of state.outline) {
    if (it.endLine > it.line && !state.foldMap.has(it.line)) {
      state.foldMap.set(it.line, it);
    }
  }
  const foldCommentsOnOpen = state.prefs.foldCommentsOnOpen !== false;
  for (const cf of commentFolds) {
    if (cf.endLine > cf.line && !state.foldMap.has(cf.line)) {
      state.foldMap.set(cf.line, cf);
      if (foldCommentsOnOpen) {
        state.foldedLines.add(cf.line);
      }
    }
  }

  cleanupCompareCb();
  state.compareMode = 'off';
  state.compareData = null;
  state.compareHunkRows = [];
  state.compareHunkIndex = -1;
  state.compareExpandGroupFn = null;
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

  const diff = f.diff || { source: 'none', added: [], modified: [], deletedAfter: [] };
  const availableBases = Array.isArray(diff.availableBases) ? diff.availableBases : [];
  const activeBaseId = diff.activeBaseId || (availableBases[0]?.id || '');
  state.selectedBaseId = activeBaseId;
  const hasBase = Boolean(diff.hasBase || availableBases.length > 0);
  const showBaseSelect = availableBases.length > 1;

  if (el.diffBaseSelect) {
    el.diffBaseSelect.innerHTML = '';
    if (showBaseSelect) {
      for (const b of availableBases) {
        const opt = document.createElement('option');
        opt.value = b.id;
        opt.textContent = `vs ${b.label}`;
        opt.title = b.path || b.label;
        if (b.id === activeBaseId) opt.selected = true;
        el.diffBaseSelect.appendChild(opt);
      }
      el.diffBaseSelect.classList.remove('hidden');
    } else {
      el.diffBaseSelect.classList.add('hidden');
    }
  }
  if (el.btnCompare) {
    el.btnCompare.classList.toggle('hidden', !hasBase);
  }

  const diffAddSet = new Set(diff.added || []);
  const diffModSet = new Set(diff.modified || []);
  const diffDelSet = new Set(diff.deletedAfter || []);
  const diffTotal = diffAddSet.size + diffModSet.size + diffDelSet.size;
  if (f.filePath) {
    let liveStatus = 'none';
    if (diff.source === 'new') liveStatus = 'new';
    else if (diff.source === 'new_session') liveStatus = 'new_session';
    else if (diffTotal > 0) liveStatus = 'changed';
    state.fileStatuses.set(f.filePath.toLowerCase(), liveStatus);
  }

  const changedLines = Array.from(
    new Set([...diffAddSet, ...diffModSet, ...Array.from(diffDelSet, (ln) => Math.max(1, ln))])
  ).sort((a, b) => a - b);
  state.diffHunks = [];
  for (let i = 0; i < changedLines.length; i++) {
    if (i === 0 || changedLines[i] > changedLines[i - 1] + 1) {
      state.diffHunks.push(changedLines[i]);
    }
  }
  state.diffHunkIndex = -1;
  if (el.diffNav) {
    el.diffNav.classList.toggle('hidden', state.diffHunks.length === 0);
  }
  if (el.btnDiff) {
    el.btnDiff.textContent = diffTotal > 0 ? `Подсветка изменений (${diffTotal})` : 'Подсветка изменений';
    let srcLabel = 'Изменений не обнаружено';
    if (diff.source === 'git') {
      srcLabel = 'Git diff относительно HEAD';
    } else if (diff.source === 'base') {
      srcLabel = diff.unchanged
        ? `Без отличий от эталона: ${diff.basePath || diff.baseLabel || ''}`
        : `Сравнение с эталоном: ${diff.basePath || diff.baseLabel || ''}`;
    } else if (diff.source === 'new') {
      srcLabel = 'Новый модуль (отсутствует в базовом каталоге / Git HEAD)';
    } else if (diff.source === 'new_session') {
      srcLabel = 'Новый модуль (показаны правки за текущую сессию)';
    } else if (diff.source === 'session') {
      srcLabel = 'Изменения за текущую сессию';
    }
    el.btnDiff.title = `Подсветка измененных строк: ${srcLabel}`;
  }
  if (el.diffSourceBadge) {
    el.diffSourceBadge.classList.remove('hidden', 'diff-source-new', 'diff-source-unchanged');
    if (diff.source === 'git' && diffTotal > 0) {
      el.diffSourceBadge.textContent = showBaseSelect
        ? `+${diffAddSet.size} ~${diffModSet.size}`
        : `Git: +${diffAddSet.size} ~${diffModSet.size}`;
      el.diffSourceBadge.title = 'Сравнение с Git HEAD';
    } else if (diff.source === 'base') {
      if (diff.unchanged || diffTotal === 0) {
        el.diffSourceBadge.classList.add('diff-source-unchanged');
        el.diffSourceBadge.textContent = showBaseSelect ? 'без отличий' : `= ${diff.baseLabel || 'эталон'}`;
        el.diffSourceBadge.title = `Без отличий от ${diff.basePath || diff.baseLabel}`;
      } else {
        el.diffSourceBadge.textContent = showBaseSelect
          ? `+${diffAddSet.size} ~${diffModSet.size}`
          : `vs ${diff.baseLabel || 'эталон'} (+${diffAddSet.size} ~${diffModSet.size})`;
        el.diffSourceBadge.title = `Сравнение с ${diff.basePath || diff.baseLabel}`;
      }
    } else if (diff.source === 'new') {
      el.diffSourceBadge.classList.add('diff-source-new');
      el.diffSourceBadge.textContent = 'Новый модуль';
      el.diffSourceBadge.title = 'Модуль отсутствует в базовом каталоге / Git HEAD (новая разработка)';
    } else if (diff.source === 'new_session' && diffTotal > 0) {
      el.diffSourceBadge.classList.add('diff-source-new');
      el.diffSourceBadge.textContent = showBaseSelect
        ? `+${diffAddSet.size} ~${diffModSet.size}`
        : `Новый модуль (сессия: +${diffAddSet.size} ~${diffModSet.size})`;
      el.diffSourceBadge.title = 'Модуль отсутствует в базовом каталоге; полосками показаны правки за текущую сессию';
    } else if (diff.source === 'session' && diffTotal > 0) {
      el.diffSourceBadge.textContent = showBaseSelect
        ? `+${diffAddSet.size} ~${diffModSet.size}`
        : `Сессия: +${diffAddSet.size} ~${diffModSet.size}`;
      el.diffSourceBadge.title = 'Изменения с момента первого открытия файла в сессии';
    } else {
      el.diffSourceBadge.classList.add('hidden');
    }
  }

  const totalLines = htmlLines.length;
  const hiddenMask = new Uint8Array(totalLines + 1);
  for (const startLine of state.foldedLines) {
    const item = state.foldMap.get(startLine);
    if (!item) continue;
    const end = Math.min(item.endLine, totalLines);
    for (let ln = item.line + 1; ln <= end; ln++) {
      hiddenMask[ln] = 1;
    }
  }

  const addPrefix = new Int32Array(totalLines + 1);
  const modPrefix = new Int32Array(totalLines + 1);
  const delPrefix = new Int32Array(totalLines + 1);
  for (const ln of diffAddSet) if (ln >= 1 && ln <= totalLines) addPrefix[ln] = 1;
  for (const ln of diffModSet) if (ln >= 1 && ln <= totalLines) modPrefix[ln] = 1;
  for (const ln of diffDelSet) {
    const mapped = Math.max(1, ln);
    if (mapped <= totalLines) delPrefix[mapped] += 1;
  }
  for (let i = 1; i <= totalLines; i++) {
    addPrefix[i] += addPrefix[i - 1];
    modPrefix[i] += modPrefix[i - 1];
    delPrefix[i] += delPrefix[i - 1];
  }

  const calcRangeDiff = (startLine, endLine) => {
    if (totalLines === 0 || diffTotal === 0) return null;
    const s = Math.max(1, Math.min(startLine, totalLines));
    const e = Math.max(s, Math.min(endLine || startLine, totalLines));
    const add = addPrefix[e] - addPrefix[s - 1];
    const mod = modPrefix[e] - modPrefix[s - 1];
    const del = delPrefix[e] - delPrefix[s - 1];
    return add + mod + del > 0 ? { add, mod, del } : null;
  };

  state.outlineDiffStats = new Map();
  for (const it of state.outline) {
    const st = calcRangeDiff(it.line, it.endLine || it.line);
    if (st) state.outlineDiffStats.set(it.line, st);
  }

  const rowParts = new Array(totalLines);
  for (let i = 0; i < totalLines; i++) {
    const lineNum = i + 1;
    const foldItem = state.foldMap.get(lineNum) || null;
    const isHidden = hiddenMask[lineNum] === 1;
    const isFolded = foldItem ? state.foldedLines.has(lineNum) : false;
    const diffCls =
      (diffAddSet.has(lineNum) ? ' diff-add' : diffModSet.has(lineNum) ? ' diff-mod' : '') +
      (diffDelSet.has(lineNum) ? ' diff-del' : '') +
      (lineNum === 1 && diffDelSet.has(0) ? ' diff-del-top' : '');

    let foldCell = '';
    let ellipsisHtml = '';
    let foldDiffCls = '';
    if (foldItem) {
      const btnCls = isFolded ? 'fold-btn collapsed' : 'fold-btn';
      const btnTxt = isFolded ? '+' : '-';
      const btnTitle = isFolded ? 'Развернуть (Ctrl+Num+)' : 'Свернуть (Ctrl+Num-)';
      foldCell = `<button type="button" class="${btnCls}" data-fold-line="${lineNum}" title="${btnTitle}">${btnTxt}</button>`;
      const hiddenCount = foldItem.endLine - foldItem.line;
      ellipsisHtml = `<span class="fold-ellipsis" data-expand-line="${lineNum}" title="Развернуть (Ctrl+Num+)">... (${hiddenCount} стр.)</span>`;

      const innerDiff = calcRangeDiff(foldItem.line, foldItem.endLine);
      if (innerDiff) {
        const diffTxt = formatRangeDiffText(innerDiff);
        const isAddOnly = innerDiff.add > 0 && innerDiff.mod === 0 && innerDiff.del === 0;
        foldDiffCls = isAddOnly ? ' diff-folded-add' : ' diff-folded-mod';
        ellipsisHtml +=
          `<span class="fold-diff-badge ${isAddOnly ? 'is-add' : 'is-mod'}" data-expand-line="${lineNum}" ` +
          `title="Внутри есть изменения (${diffTxt}) - нажмите, чтобы развернуть">изм: ${diffTxt}</span>`;
      }
    }

    const rowCls =
      'code-row' +
      (state.activeLine === lineNum ? ' active-line' : '') +
      diffCls +
      foldDiffCls +
      (isHidden ? ' folded-hidden' : '') +
      (isFolded ? ' is-folded' : '');

    rowParts[i] =
      `<tr class="${rowCls}" data-line="${lineNum}">` +
      `<td class="line-num">${lineNum}</td>` +
      `<td class="line-fold">${foldCell}</td>` +
      `<td class="line-code">${htmlLines[i] || ' '}${ellipsisHtml}</td>` +
      '</tr>';
  }

  el.codeBody.innerHTML = rowParts.join('');
  const allRows = el.codeBody.rows;
  const visibleRows = [];
  for (let i = 0; i < allRows.length; i++) {
    if (hiddenMask[i + 1] !== 1) visibleRows.push(allRows[i]);
  }
  state.visibleRows = visibleRows;
  el.emptyState.style.display = 'none';
  el.codeTable.style.display = 'table';
  el.codeScroll.scrollTop = 0;
  state.outlineLockedByClick = false;

  updateActiveOutlineForLine(state.activeLine || 1, false);
  updateFoldButtonsTitle();
  updateStatusRight();

  if (state.activeTab === 'outline') {
    renderSideList();
  } else if (state.activeTab === 'quick' || state.activeTab === 'dir') {
    if (!el.sideList || el.sideList.children.length === 0) {
      renderSideList();
    } else {
      syncSidebarActiveFile(f.filePath);
    }
  }

  if (state.searchQuery) {
    runSearch(state.searchQuery, false);
  }
}
