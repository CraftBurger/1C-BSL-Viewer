// Точка входа клиента 1C BSL Viewer (MCP App): связь с сервером, события UI и горячие клавиши.

import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { registerCodeViewDeps, renderCode } from './code-view.js';
import {
  cleanupCompareView,
  collapseOrigAll,
  collapseOrigCurrent,
  enterCompareMode,
  exitCompareMode,
  expandOrigAll,
  expandOrigCurrent,
  jumpDiffHunk,
  registerCompareDeps,
  renderCompareView,
  scrollCompareToLine,
  setCompareContextCollapsed,
} from './compare-view.js';
import {
  applyPrefsToDom,
  el,
  renderModeBadge,
  setStatus,
  syncClearButtons,
} from './dom.js';
import {
  closeGotoBar,
  collapseAll,
  collapseCurrent,
  expandAll,
  expandBlock,
  expandCurrent,
  extractCleanCodeSelection,
  getCurrentViewLine,
  getTopVisibleLine,
  handleCodeDoubleClick,
  jumpSearch,
  openGotoBar,
  openSearchBar,
  registerFoldSearchDeps,
  runSearch,
  scrollToLine,
  setActiveLine,
  submitGotoLine,
  toggleFold,
  updateActiveOutlineForLine,
} from './fold-search.js';
import {
  registerSidebarActions,
  renderFolderSelect,
  renderSideList,
} from './sidebar.js';
import {
  isFile1CCode,
  recordFileStatuses,
  releaseOutlineLock,
  sortQuickFiles,
  state,
} from './state.js';

const app = new App({ name: '1C BSL Viewer', version: '1.3.1' }, {});

async function persistPrefs(patch) {
  state.prefs = { ...state.prefs, ...patch };
  applyPrefsToDom();
  try {
    await app.callServerTool({ name: 'save_preferences', arguments: patch });
  } catch {
    // Игнорируем ошибку сохранения при закрытии вкладки
  }
}

async function refreshFileStatuses(paths) {
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > 200) return;
  const unique = Array.from(new Set(paths.filter((p) => typeof p === 'string' && p.trim())));
  if (unique.length === 0) return;
  try {
    const res = await app.callServerTool({
      name: 'get_file_statuses',
      arguments: { paths: unique },
    });
    if (res.isError || !res.structuredContent?.statuses) return;
    const statuses = res.structuredContent.statuses;
    let changed = false;
    for (const [lowPath, st] of Object.entries(statuses)) {
      if (state.fileStatuses.get(lowPath) !== st) {
        state.fileStatuses.set(lowPath, st);
        changed = true;
      }
    }
    if (changed && (state.activeTab === 'quick' || state.activeTab === 'dir')) {
      renderSideList();
    }
  } catch {
    // Фоновое обновление статусов не должно мешать основному просмотру
  }
}

async function openFile(filePath, targetLine = null, baseId = '', restoreCompareMode = 'off') {
  const seq = ++state.reqSeq.openFile;
  state.reqSeq.compare++;
  setStatus(`Чтение ${filePath}...`);
  try {
    const args = { filePath };
    if (baseId) args.baseId = baseId;
    const res = await app.callServerTool({
      name: 'read_bsl_file',
      arguments: args,
    });
    if (seq !== state.reqSeq.openFile) return;
    if (res.isError) {
      setStatus(res.content?.[0]?.text || 'Ошибка чтения файла');
      return;
    }
    state.file = res.structuredContent;
    state.activeLine = targetLine;
    renderCode();
    if (restoreCompareMode && restoreCompareMode !== 'off' && state.file?.diff?.hasBase) {
      await enterCompareMode(restoreCompareMode);
    } else {
      if (targetLine) scrollToLine(targetLine, { align: 'center', isTarget: true });
      setStatus(`Открыт: ${state.file.displayTitle || state.file.fileName}${targetLine ? ` (стр. ${targetLine})` : ''}`);
    }
  } catch (err) {
    if (seq !== state.reqSeq.openFile) return;
    setStatus(`Ошибка: ${err.message}`);
  }
}

async function openDirectory(dirPath, options = {}) {
  const { keepChatFilter = false, maxEntries = 200, query = '', skipQuick = false } = options;
  const seq = ++state.reqSeq.openDir;
  if (!keepChatFilter) {
    state.chatFilterActive = false;
  }
  state.sideServerFiltered = Boolean(query);
  setStatus(`Открытие папки ${dirPath}...`);
  try {
    const res = await app.callServerTool({
      name: 'list_directory',
      arguments: { dirPath, bslOnly: state.prefs.bslOnly, maxEntries, query, skipQuick },
    });
    if (seq !== state.reqSeq.openDir) return;
    if (res.isError) {
      setStatus(res.content?.[0]?.text || 'Ошибка чтения папки');
      return;
    }
    const sc = res.structuredContent;
    state.dirListing = sc.dirListing;
    recordFileStatuses(sc.dirListing?.entries);
    if (!skipQuick && !keepChatFilter && Array.isArray(sc.quickFiles)) {
      state.quickFiles = sc.quickFiles;
      state.quickTotal = sc.quickTotal || sc.quickFiles.length;
      state.quickTruncated = Boolean(sc.quickTruncated);
      recordFileStatuses(sc.quickFiles);
      sortQuickFiles();
    }
    if (sc.folders) state.folders = sc.folders;
    if (sc.selectedFolder !== undefined) state.selectedFolder = sc.selectedFolder;
    renderFolderSelect();
    el.pathInput.value = state.dirListing.dirPath;
    renderSideList();
    setStatus(`Папка: ${state.dirListing.dirPath} (${state.quickTotal || state.quickFiles.length} модулей)`);
  } catch (err) {
    if (seq !== state.reqSeq.openDir) return;
    setStatus(`Ошибка: ${err.message}`);
  }
}

async function loadAllQuickFiles() {
  const dir = (state.dirListing && state.dirListing.dirPath) || (state.file && state.file.dirPath) || '';
  if (!dir) return;
  const seq = ++state.reqSeq.loadAllQuick;
  const query = (el.sideFilter.value || '').trim();
  setStatus('Загрузка всех модулей папки...');
  try {
    const res = await app.callServerTool({
      name: 'find_bsl_files',
      arguments: { dirPath: dir, query, limit: 0 },
    });
    if (seq !== state.reqSeq.loadAllQuick) return;
    if (res.isError) {
      setStatus(res.content?.[0]?.text || 'Ошибка загрузки модулей');
      return;
    }
    const sc = res.structuredContent;
    state.quickFiles = sc.files || [];
    state.quickTotal = sc.totalFound || state.quickFiles.length;
    state.quickTruncated = Boolean(sc.truncated);
    sortQuickFiles();
    renderSideList();
    setStatus(`Загружено модулей: ${state.quickFiles.length}`);
  } catch (err) {
    if (seq !== state.reqSeq.loadAllQuick) return;
    setStatus(`Ошибка: ${err.message}`);
  }
}

async function loadAllDirEntries() {
  const dir = (state.dirListing && state.dirListing.dirPath) || '';
  if (!dir) return;
  const query = (el.sideFilter.value || '').trim();
  await openDirectory(dir, { keepChatFilter: state.chatFilterActive, maxEntries: 0, query, skipQuick: true });
}

async function openPathFromInput() {
  const val = (el.pathInput.value || '').trim();
  if (!val) return;
  try {
    const res = await app.callServerTool({
      name: 'stat_path',
      arguments: { targetPath: val },
    });
    const st = res?.structuredContent;
    if (res?.isError || !st || !st.exists) {
      setStatus(`Путь не найден: ${val}`);
      return;
    }
    if (st.type === 'dir') {
      await openDirectory(st.path);
    } else if (st.type === 'file') {
      await openFile(st.path);
    } else {
      setStatus(`Неподдерживаемый тип пути: ${val}`);
    }
  } catch (err) {
    setStatus(`Ошибка проверки пути: ${err.message}`);
  }
}

async function syncLivePrefsFromServer() {
  try {
    const res = await app.callServerTool({ name: 'get_preferences', arguments: {} });
    if (!res.isError && res.structuredContent?.prefs) {
      const prev = { ...state.prefs };
      state.prefs = { ...state.prefs, ...res.structuredContent.prefs };
      state.prefsSyncedFromServer = true;
      applyPrefsToDom();

      const diffBaseChanged = prev.diffBaseDir !== state.prefs.diffBaseDir;
      const highlightChanged = prev.highlightQueries !== state.prefs.highlightQueries;
      const wrapChangedInSide = prev.wordWrap !== state.prefs.wordWrap && state.compareMode === 'side';

      if (diffBaseChanged || state.folders.length > 0) {
        renderFolderSelect();
      }
      if (state.file) {
        if (diffBaseChanged) {
          const anchorLine = getCurrentViewLine();
          await openFile(state.file.filePath, anchorLine, '', state.compareMode);
        } else if (highlightChanged || wrapChangedInSide) {
          if (state.compareMode !== 'off') {
            renderCompareView(getCurrentViewLine());
          } else {
            const savedScrollTop = el.codeScroll ? el.codeScroll.scrollTop : 0;
            const savedLine = state.activeLine;
            renderCode();
            if (savedLine) state.activeLine = savedLine;
            if (el.codeScroll) el.codeScroll.scrollTop = savedScrollTop;
          }
        }
      }
    }
  } catch {
    // Игнорируем ошибку фоновой синхронизации настроек
  }
}

async function verifyInlineFileFreshness(fileObj, targetLine) {
  if (!fileObj || !fileObj.filePath) return;
  try {
    const res = await app.callServerTool({
      name: 'stat_path',
      arguments: { targetPath: fileObj.filePath },
    });
    const st = res?.structuredContent;
    if (!st || !st.exists || st.type !== 'file') return;
    if (
      state.file &&
      state.file.filePath.toLowerCase() === fileObj.filePath.toLowerCase() &&
      (st.mtime !== fileObj.mtime || st.sizeBytes !== fileObj.sizeBytes)
    ) {
      await openFile(fileObj.filePath, targetLine, state.selectedBaseId, state.compareMode);
    }
  } catch {
    // Игнорируем ошибку фоновой проверки актуальности
  }
}

async function applyPayload(payload) {
  if (!payload) return;
  if (payload.prefs && !state.prefsSyncedFromServer) {
    state.prefs = { ...state.prefs, ...payload.prefs };
    applyPrefsToDom();
  }
  syncLivePrefsFromServer();
  if (payload.folders) {
    state.folders = payload.folders;
  }
  if (payload.selectedFolder !== undefined) {
    state.selectedFolder = payload.selectedFolder;
  }
  renderFolderSelect();
  if (payload.dirListing) {
    state.dirListing = payload.dirListing;
    el.pathInput.value = state.dirListing.dirPath || '';
  }
  if (payload.quickFiles) {
    state.quickFiles = payload.quickFiles;
  }
  state.quickTotal = typeof payload.quickTotal === 'number' ? payload.quickTotal : state.quickFiles.length;
  state.quickTruncated = Boolean(payload.quickTruncated);
  state.chatFilterActive = Boolean(payload.chatFilterActive);
  state.sideServerFiltered = false;
  state.fromChat = Boolean(payload.fromChat);
  state.batchTitle = payload.batchTitle || '';
  state.highlightedFiles = new Map();
  state.fileStatuses = new Map();
  if (Array.isArray(payload.highlightedFiles)) {
    for (const hf of payload.highlightedFiles) {
      if (hf && hf.path) {
        state.highlightedFiles.set(hf.path.toLowerCase(), hf);
      }
    }
    recordFileStatuses(payload.highlightedFiles);
  }
  recordFileStatuses(payload.quickFiles);
  recordFileStatuses(payload.dirListing?.entries);
  sortQuickFiles();
  renderModeBadge();
  renderSideList();
  if (state.quickFiles.length > 0 && state.quickFiles.length <= 200) {
    refreshFileStatuses(state.quickFiles.map((f) => f.path));
  }
  if (payload.file) {
    if (payload.deferredLoad) {
      await openFile(payload.file.filePath, payload.targetLine);
    } else {
      state.file = payload.file;
      state.activeLine = payload.targetLine || null;
      renderCode();
      if (payload.targetLine) scrollToLine(payload.targetLine, { align: 'center', isTarget: true });
      verifyInlineFileFreshness(payload.file, payload.targetLine);
    }
  } else {
    renderSideList();
  }
  setStatus(
    state.file
      ? `Открыт: ${state.file.displayTitle || state.file.fileName}${payload.targetLine ? ` (стр. ${payload.targetLine})` : ''}`
      : 'Выберите файл'
  );
}

// Связываем зависимости между модулями клиента
registerCodeViewDeps({ cleanupCompareView });
registerCompareDeps({ callServerTool: (req) => app.callServerTool(req) });
registerFoldSearchDeps({
  scrollCompareToLine,
  collapseOrigCurrent,
  expandOrigCurrent,
  collapseOrigAll,
  expandOrigAll,
});
registerSidebarActions({
  openFile,
  openDirectory,
  loadAllQuickFiles,
  loadAllDirEntries,
  scrollToLine,
});

// Обработчики UI
el.btnSidebar.addEventListener('click', () => {
  const willHide = !el.sidebar.classList.contains('hidden');
  el.sidebar.classList.toggle('hidden', willHide);
  el.sidebarResizer.classList.toggle('hidden', willHide);
  el.btnSidebar.classList.toggle('active', !willHide);
});

(function initSidebarResizer() {
  let startX = 0;
  let startWidth = 260;
  let dragging = false;

  el.sidebarResizer.addEventListener('mousedown', (e) => {
    e.preventDefault();
    dragging = true;
    startX = e.clientX;
    startWidth = el.sidebar.getBoundingClientRect().width;
    el.sidebarResizer.classList.add('dragging');
    document.body.classList.add('resizing');
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const maxW = Math.max(240, Math.floor(window.innerWidth * 0.7));
    const nextW = Math.min(maxW, Math.max(160, Math.round(startWidth + (e.clientX - startX))));
    el.sidebar.style.width = `${nextW}px`;
  });

  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    el.sidebarResizer.classList.remove('dragging');
    document.body.classList.remove('resizing');
    const finalW = Math.round(el.sidebar.getBoundingClientRect().width);
    if (finalW >= 160) {
      persistPrefs({ sidebarWidth: finalW });
    }
  });
})();

function closeSettingsPopover() {
  if (el.settingsPopover) el.settingsPopover.classList.add('hidden');
  if (el.btnSettings) el.btnSettings.classList.remove('active');
}

el.btnSettings.addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = el.settingsPopover.classList.contains('hidden');
  el.settingsPopover.classList.toggle('hidden', !willOpen);
  el.btnSettings.classList.toggle('active', willOpen);
});

el.settingsPopover.addEventListener('click', (e) => {
  e.stopPropagation();
});

document.addEventListener('click', () => {
  if (!el.settingsPopover.classList.contains('hidden')) {
    closeSettingsPopover();
  }
});

el.themeSelect.addEventListener('change', () => {
  persistPrefs({ theme: el.themeSelect.value });
  if (state.compareMode !== 'off') renderCompareView(getCurrentViewLine());
  else renderCode();
});

el.fontFamilySelect.addEventListener('change', () => {
  persistPrefs({ fontFamily: el.fontFamilySelect.value });
});

el.lineHeightSelect.addEventListener('change', () => {
  persistPrefs({ lineHeight: Number(el.lineHeightSelect.value) || 1.25 });
});

el.diffBaseDirSelect.addEventListener('change', async () => {
  const prevMode = state.compareMode;
  const anchorLine = getCurrentViewLine();
  await persistPrefs({ diffBaseDir: el.diffBaseDirSelect.value });
  if (state.file) {
    await openFile(state.file.filePath, anchorLine, '', prevMode);
  }
});

el.chkFoldComments.addEventListener('change', () => {
  persistPrefs({ foldCommentsOnOpen: el.chkFoldComments.checked });
});

if (el.chkBslOnly) {
  el.chkBslOnly.addEventListener('change', async () => {
    await persistPrefs({ bslOnly: el.chkBslOnly.checked });
    if (state.dirListing && state.dirListing.dirPath) {
      await openDirectory(state.dirListing.dirPath, {
        keepChatFilter: state.chatFilterActive,
        skipQuick: true,
      });
    }
  });
}

if (el.btnClearDiffBases) {
  el.btnClearDiffBases.addEventListener('click', async () => {
    const prevMode = state.compareMode;
    const anchorLine = getCurrentViewLine();
    try {
      await app.callServerTool({ name: 'clear_diff_bases', arguments: {} });
      setStatus('Сохраненные привязки эталонов очищены');
      if (state.file) {
        await openFile(state.file.filePath, anchorLine, '', prevMode);
      }
    } catch (err) {
      setStatus(`Ошибка сброса эталонов: ${err.message}`);
    }
  });
}

el.btnResetSettings.addEventListener('click', async () => {
  const prevMode = state.compareMode;
  const anchorLine = getCurrentViewLine();
  await persistPrefs({
    theme: 'configurator',
    fontFamily: 'consolas',
    fontSize: 13,
    lineHeight: 1.25,
    highlightQueries: true,
    wordWrap: false,
    foldCommentsOnOpen: true,
    bslOnly: true,
    diffBaseDir: 'auto',
  });
  if (state.file) {
    await openFile(state.file.filePath, anchorLine, '', prevMode);
  } else {
    renderCode();
  }
});

if (el.chkQueries) {
  el.chkQueries.addEventListener('change', () => {
    persistPrefs({ highlightQueries: el.chkQueries.checked });
    if (state.compareMode !== 'off') renderCompareView(getCurrentViewLine());
    else renderCode();
  });
}

if (el.chkWrap) {
  el.chkWrap.addEventListener('change', () => {
    persistPrefs({ wordWrap: el.chkWrap.checked });
    if (state.compareMode === 'side') renderCompareView(getCurrentViewLine());
  });
}

el.btnFontMinus.addEventListener('click', () => {
  const next = Math.max(10, (state.prefs.fontSize || 13) - 1);
  persistPrefs({ fontSize: next });
});

el.btnFontPlus.addEventListener('click', () => {
  const next = Math.min(22, (state.prefs.fontSize || 13) + 1);
  persistPrefs({ fontSize: next });
});

el.btnReload.addEventListener('click', () => {
  if (state.file) {
    openFile(state.file.filePath, getCurrentViewLine(), state.selectedBaseId, state.compareMode);
    if (state.quickFiles.length > 0 && state.quickFiles.length <= 200) {
      refreshFileStatuses(state.quickFiles.map((f) => f.path)).then(() => {
        sortQuickFiles();
        if (state.activeTab === 'quick') renderSideList();
      });
    }
  }
});

document.addEventListener('selectionchange', () => {
  if (state.ignoreNextSelectionChange) {
    state.ignoreNextSelectionChange = false;
    return;
  }
  state.allCodeSelectedMode = '';
});

document.addEventListener('copy', (e) => {
  if (!state.allCodeSelectedMode || !e.clipboardData) return;
  if (
    state.allCodeSelectedMode === 'orig' &&
    state.compareData &&
    typeof state.compareData.baseContent === 'string'
  ) {
    e.preventDefault();
    e.clipboardData.setData('text/plain', state.compareData.baseContent);
    const cnt = state.compareData.baseContent.replace(/\r\n/g, '\n').split('\n').length;
    setStatus(`Скопирована исходная версия модуля (${cnt} стр.)`);
    return;
  }
  if (
    state.allCodeSelectedMode === 'current' &&
    state.file &&
    typeof state.file.content === 'string'
  ) {
    e.preventDefault();
    e.clipboardData.setData('text/plain', state.file.content);
    setStatus(`Скопирован весь модуль (${state.file.lineCount} стр.)`);
  }
});

el.btnSendCtx.addEventListener('click', async () => {
  if (!state.canUpdateContext || !state.file) return;
  const selInfo = extractCleanCodeSelection();
  const fallbackLine = state.compareMode !== 'off' ? getCurrentViewLine() : state.activeLine;
  let lineLabel = '';
  if (selInfo && selInfo.startLine) {
    lineLabel =
      selInfo.endLine && selInfo.endLine !== selInfo.startLine
        ? `${selInfo.startLine}-${selInfo.endLine}`
        : `${selInfo.startLine}`;
  } else if (fallbackLine) {
    lineLabel = `${fallbackLine}`;
  }
  const isOrigSource = Boolean(selInfo && selInfo.source === 'orig');
  const isDiffSource = Boolean(selInfo && selInfo.isDiff);
  const labelSuffix = isOrigSource ? ' (Было)' : isDiffSource ? ' (diff)' : '';
  const label = `${lineLabel ? `${state.file.fileName}:${lineLabel}` : state.file.fileName}${labelSuffix}`;
  const langTag = isDiffSource ? 'diff' : isFile1CCode(state.file) ? 'bsl' : '';

  let metaNote = '';
  if (isOrigSource) {
    const baseName = state.compareData?.baseLabel || 'исходная версия';
    metaNote = lineLabel
      ? ` (версия "Было" - ${baseName}, строки ${lineLabel})`
      : ` (версия "Было" - ${baseName})`;
  } else if (isDiffSource) {
    metaNote = lineLabel ? ` (сравнение Было/Стало, строки ${lineLabel})` : ' (сравнение Было/Стало)';
  } else if (lineLabel) {
    metaNote = ` (строки ${lineLabel})`;
  }

  const text = selInfo
    ? `Файл ${state.file.filePath}${metaNote}:\n\`\`\`${langTag}\n${selInfo.text}\n\`\`\``
    : `Файл ${state.file.filePath}${lineLabel ? `, строка ${lineLabel}` : ''}`;
  try {
    await app.updateModelContext({
      content: [
        {
          type: 'text',
          text,
          _meta: { 'com.google.antigravity/ui': { label } },
        },
      ],
    });
    setStatus(`Добавлено в контекст чата: ${label}`);
  } catch (err) {
    setStatus(`Не удалось добавить в контекст: ${err.message}`);
  }
});

el.btnUpDir.addEventListener('click', () => {
  if (state.dirListing && state.dirListing.parentPath) {
    openDirectory(state.dirListing.parentPath);
  }
});

el.btnOpenPath.addEventListener('click', openPathFromInput);
el.pathInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') openPathFromInput();
});

el.folderSelect.addEventListener('change', () => {
  if (el.folderSelect.value) openDirectory(el.folderSelect.value);
});

for (const tab of el.sideTabs) {
  tab.addEventListener('click', () => {
    state.activeTab = tab.dataset.tab;
    for (const t of el.sideTabs) t.classList.toggle('active', t === tab);
    el.sideFilter.value = '';
    syncClearButtons();
    if (state.activeTab === 'dir' && state.dirListing?.deferred && state.dirListing.dirPath) {
      openDirectory(state.dirListing.dirPath, { keepChatFilter: state.chatFilterActive, skipQuick: true });
      return;
    }
    renderSideList();
    if (state.activeTab === 'outline') {
      const act = el.sideList.querySelector('.list-item.active');
      if (act) act.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
  });
}

if (el.btnClearChatFilter) {
  el.btnClearChatFilter.addEventListener('click', () => {
    const dir = (state.dirListing && state.dirListing.dirPath) || (state.file && state.file.dirPath) || '';
    state.chatFilterActive = false;
    el.sideFilter.value = '';
    syncClearButtons();
    if (dir) openDirectory(dir);
    else renderSideList();
  });
}

if (el.btnSideFilterClear) {
  el.btnSideFilterClear.addEventListener('click', () => {
    el.sideFilter.value = '';
    syncClearButtons();
    el.sideFilter.dispatchEvent(new Event('input'));
    el.sideFilter.focus();
  });
}

if (el.btnSearchInputClear) {
  el.btnSearchInputClear.addEventListener('click', () => {
    el.searchInput.value = '';
    syncClearButtons();
    runSearch('', false);
    el.searchInput.focus();
  });
}

let scrollRaf = 0;
el.codeScroll.addEventListener('wheel', releaseOutlineLock, { passive: true });
el.codeScroll.addEventListener('mousedown', releaseOutlineLock);
el.codeScroll.addEventListener('touchstart', releaseOutlineLock, { passive: true });
window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) {
    state.outlineLockedByClick = false;
  }
});
el.codeScroll.addEventListener('scroll', () => {
  if (state.outlineLockedByClick || scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    if (state.outlineLockedByClick) return;
    const activeOutline = state.compareMode === 'orig' ? state.origOutline : state.outline;
    if (!state.file || !activeOutline || activeOutline.length === 0) return;
    const topLine = state.compareMode !== 'off' ? getCurrentViewLine() : getTopVisibleLine();
    updateActiveOutlineForLine(topLine, true);
  });
});

el.codeBody.addEventListener('click', (e) => {
  const target = e.target && e.target.nodeType === 1 ? e.target : e.target?.parentElement;
  if (!target) return;
  const foldBtn = target.closest('.fold-btn');
  if (foldBtn) {
    e.stopPropagation();
    const ln = Number(foldBtn.dataset.foldLine);
    if (ln) toggleFold(ln);
    return;
  }
  const ellipsis = target.closest('[data-expand-line]');
  if (ellipsis) {
    e.stopPropagation();
    const ln = Number(ellipsis.dataset.expandLine);
    if (ln) expandBlock(ln);
    return;
  }
  const row = target.closest('.code-row');
  if (row) {
    const ln = Number(row.dataset.line);
    if (ln) setActiveLine(ln);
  }
});

el.codeTable.addEventListener('dblclick', (e) => handleCodeDoubleClick(e, '.line-code'));
el.compareView.addEventListener('dblclick', (e) => handleCodeDoubleClick(e, '.cmp-code'));

let sideFilterTimer = 0;
el.sideFilter.addEventListener('input', () => {
  syncClearButtons();
  renderSideList();
  const q = (el.sideFilter.value || '').trim();
  const needServerQuick =
    state.activeTab === 'quick' &&
    !state.chatFilterActive &&
    (state.quickTruncated || state.sideServerFiltered);
  const needServerDir =
    state.activeTab === 'dir' &&
    state.dirListing &&
    (state.dirListing.truncated || state.sideServerFiltered);
  if (!needServerQuick && !needServerDir) return;

  clearTimeout(sideFilterTimer);
  const seq = ++state.reqSeq.sideFilter;
  sideFilterTimer = setTimeout(async () => {
    const dir = (state.dirListing && state.dirListing.dirPath) || '';
    if (!dir) return;
    if (needServerQuick) {
      state.sideServerFiltered = Boolean(q);
      try {
        const res = await app.callServerTool({
          name: 'find_bsl_files',
          arguments: { dirPath: dir, query: q, limit: 200 },
        });
        if (seq !== state.reqSeq.sideFilter) return;
        if (!res.isError && res.structuredContent) {
          state.quickFiles = res.structuredContent.files || [];
          state.quickTotal = res.structuredContent.totalFound || state.quickFiles.length;
          state.quickTruncated = Boolean(res.structuredContent.truncated);
          sortQuickFiles();
          renderSideList();
        }
      } catch {
        // Игнорируем ошибку серверной фильтрации
      }
    } else if (needServerDir) {
      await openDirectory(dir, {
        keepChatFilter: state.chatFilterActive,
        maxEntries: 200,
        query: q,
        skipQuick: true,
      });
    }
  }, 220);
});

el.btnSearch.addEventListener('click', () => openSearchBar(true));
el.btnGotoGo.addEventListener('click', submitGotoLine);
el.btnGotoClose.addEventListener('click', closeGotoBar);
el.gotoInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    submitGotoLine();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeGotoBar();
  }
});

el.btnDiff.addEventListener('click', () => {
  const next = state.prefs.showDiff === false;
  persistPrefs({ showDiff: next });
});

if (el.btnDiffPrev) el.btnDiffPrev.addEventListener('click', () => jumpDiffHunk(-1));
if (el.btnDiffNext) el.btnDiffNext.addEventListener('click', () => jumpDiffHunk(1));

if (el.btnCompare) {
  el.btnCompare.addEventListener('click', () => {
    if (state.compareMode !== 'off') exitCompareMode();
    else enterCompareMode();
  });
}

for (const btn of el.compareSegBtns) {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode;
    if (!mode || state.compareMode === mode) return;
    if (mode === 'inline' || mode === 'side' || mode === 'orig') {
      persistPrefs({ compareLayout: mode });
      enterCompareMode(mode);
    }
  });
}

if (el.btnCompareOnlyChanges) {
  el.btnCompareOnlyChanges.addEventListener('click', () => {
    setCompareContextCollapsed(!state.compareOnlyChanges);
  });
}

if (el.diffBaseSelect) {
  el.diffBaseSelect.addEventListener('change', () => {
    if (!state.file) return;
    openFile(state.file.filePath, state.activeLine, el.diffBaseSelect.value, state.compareMode);
  });
}

el.btnSearchClose.addEventListener('click', () => {
  el.searchBar.classList.add('hidden');
  runSearch('', false);
});

el.searchInput.addEventListener('input', () => {
  syncClearButtons();
  runSearch(el.searchInput.value, true);
});
el.searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    jumpSearch(e.shiftKey ? -1 : 1);
  } else if (e.key === 'Escape') {
    el.searchBar.classList.add('hidden');
    runSearch('', false);
  }
});
el.btnSearchNext.addEventListener('click', () => jumpSearch(1));
el.btnSearchPrev.addEventListener('click', () => jumpSearch(-1));

el.btnFoldAll.addEventListener('click', collapseAll);
el.btnUnfoldAll.addEventListener('click', expandAll);

window.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && el.settingsPopover && !el.settingsPopover.classList.contains('hidden')) {
      closeSettingsPopover();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyA') {
      const activeTag = (document.activeElement?.tagName || '').toLowerCase();
      if (activeTag !== 'input' && activeTag !== 'textarea' && state.file) {
        if (state.compareMode === 'orig' && el.compareView) {
          e.preventDefault();
          const sel = window.getSelection ? window.getSelection() : null;
          if (sel) {
            const range = document.createRange();
            range.selectNodeContents(el.compareView);
            state.allCodeSelectedMode = 'orig';
            state.ignoreNextSelectionChange = true;
            sel.removeAllRanges();
            sel.addRange(range);
          }
          return;
        }
        if (state.compareMode === 'off' && el.codeBody.rows.length > 0) {
          e.preventDefault();
          const sel = window.getSelection ? window.getSelection() : null;
          if (sel) {
            const range = document.createRange();
            range.selectNodeContents(el.codeBody);
            state.allCodeSelectedMode = 'current';
            state.ignoreNextSelectionChange = true;
            sel.removeAllRanges();
            sel.addRange(range);
          }
          return;
        }
      }
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyF') {
      e.preventDefault();
      openSearchBar(false);
      return;
    }

    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'F3' || e.code === 'F3')) {
      e.preventDefault();
      e.stopPropagation();
      if (state.searchMatches.length > 0) {
        jumpSearch(e.shiftKey ? -1 : 1);
      } else if (el.searchInput.value.trim()) {
        el.searchBar.classList.remove('hidden');
        runSearch(el.searchInput.value, true);
      } else {
        openSearchBar(false);
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyG') {
      e.preventDefault();
      openGotoBar();
      return;
    }

    if (e.ctrlKey && e.altKey && e.code === 'KeyP') {
      e.preventDefault();
      el.sidebar.classList.remove('hidden');
      el.sidebarResizer.classList.remove('hidden');
      el.btnSidebar.classList.add('active');
      state.activeTab = 'outline';
      for (const t of el.sideTabs) t.classList.toggle('active', t.dataset.tab === 'outline');
      renderSideList();
      el.sideFilter.focus();
      el.sideFilter.select();
      return;
    }

    if (e.ctrlKey && !e.altKey && (e.code === 'NumpadAdd' || e.code === 'NumpadSubtract')) {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'NumpadAdd') {
        if (e.shiftKey) expandAll();
        else expandCurrent();
      } else {
        if (e.shiftKey) collapseAll();
        else collapseCurrent();
      }
    }
  },
  true
);

// Регистрация обработчиков MCP Apps ДО connect()
app.ontoolinput = ({ arguments: args }) => {
  if (!args) return;
  if (args.path) {
    setStatus(`Загрузка ${args.path}...`);
  } else if (Array.isArray(args.files) && args.files.length > 0) {
    setStatus(`Загрузка: ${args.title || `${args.files.length} модулей`}...`);
  }
};

app.ontoolresult = (result) => {
  if (result && result.structuredContent) {
    applyPayload(result.structuredContent);
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) {
    state.hostTheme = ctx.theme === 'dark' ? 'dark' : 'light';
    applyDocumentTheme(ctx.theme);
    applyPrefsToDom();
  }
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init() {
  applyPrefsToDom();
  try {
    await app.connect();
    const ctx = app.getHostContext();
    if (ctx?.theme) {
      state.hostTheme = ctx.theme === 'dark' ? 'dark' : 'light';
      applyDocumentTheme(ctx.theme);
      applyPrefsToDom();
    }
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    const caps = app.getHostCapabilities();
    if (caps?.updateModelContext) {
      state.canUpdateContext = true;
      el.btnSendCtx.style.display = 'inline-flex';
    }
    state.surfaceMode = caps?.updateModelContext || caps?.message ? 'panel' : 'global';
    renderModeBadge();
    syncLivePrefsFromServer();
  } catch (err) {
    setStatus(`Ошибка подключения MCP App: ${err.message}`);
  }
}

init();
