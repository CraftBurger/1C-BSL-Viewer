import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { extractCommentFolds, extractOutline, highlightBslLines } from './bsl-highlighter.js';

const FONT_FAMILY_MAP = {
  courier: "'Courier New', Courier, monospace",
  consolas: "Consolas, 'Courier New', monospace",
  cascadia: "'Cascadia Mono', Consolas, 'Courier New', monospace",
  jetbrains: "'JetBrains Mono', Consolas, 'Courier New', monospace",
};

const state = {
  prefs: {
    theme: 'configurator',
    highlightQueries: true,
    fontFamily: 'consolas',
    fontSize: 13,
    lineHeight: 1.25,
    foldCommentsOnOpen: true,
    wordWrap: false,
    bslOnly: true,
    sidebarWidth: 260,
    showDiff: true,
    diffBaseDir: 'auto',
    compareLayout: 'inline',
  },
  folders: [],
  selectedFolder: '',
  dirListing: null,
  quickFiles: [],
  quickTotal: 0,
  quickTruncated: false,
  chatFilterActive: false,
  sideServerFiltered: false,
  fromChat: false,
  surfaceMode: 'panel',
  highlightedFiles: new Map(),
  fileStatuses: new Map(),
  batchTitle: '',
  file: null,
  outline: [],
  outlineDiffStats: new Map(),
  foldMap: new Map(),
  foldedLines: new Set(),
  visibleRows: [],
  activeOutlineLine: null,
  activeRegionLine: null,
  activeTab: 'quick',
  activeLine: null,
  searchQuery: '',
  searchMatches: [],
  searchIndex: -1,
  diffHunks: [],
  diffHunkIndex: -1,
  compareMode: 'off',
  compareData: null,
  compareHunkRows: [],
  compareHunkIndex: -1,
  compareOnlyChanges: true,
  compareExpandGroupFn: null,
  origOutline: [],
  origFoldMap: new Map(),
  origFoldedLines: new Set(),
  origActiveLine: null,
  selectedBaseId: '',
  canUpdateContext: false,
  hostTheme: 'light',
  prefsSyncedFromServer: false,
  reqSeq: {
    openFile: 0,
    compare: 0,
    openDir: 0,
    loadAllQuick: 0,
    sideFilter: 0,
  },
};

const el = {
  modeBadge: document.getElementById('modeBadge'),
  btnSidebar: document.getElementById('btnSidebar'),
  themeSelect: document.getElementById('themeSelect'),
  chkQueries: document.getElementById('chkQueries'),
  chkWrap: document.getElementById('chkWrap'),
  btnFontMinus: document.getElementById('btnFontMinus'),
  btnFontPlus: document.getElementById('btnFontPlus'),
  btnSearch: document.getElementById('btnSearch'),
  btnDiff: document.getElementById('btnDiff'),
  btnFoldAll: document.getElementById('btnFoldAll'),
  btnUnfoldAll: document.getElementById('btnUnfoldAll'),
  btnReload: document.getElementById('btnReload'),
  btnSendCtx: document.getElementById('btnSendCtx'),
  btnSettings: document.getElementById('btnSettings'),
  settingsPopover: document.getElementById('settingsPopover'),
  fontFamilySelect: document.getElementById('fontFamilySelect'),
  fontSizeVal: document.getElementById('fontSizeVal'),
  lineHeightSelect: document.getElementById('lineHeightSelect'),
  diffBaseDirSelect: document.getElementById('diffBaseDirSelect'),
  chkFoldComments: document.getElementById('chkFoldComments'),
  chkBslOnly: document.getElementById('chkBslOnly'),
  btnClearDiffBases: document.getElementById('btnClearDiffBases'),
  btnResetSettings: document.getElementById('btnResetSettings'),
  btnUpDir: document.getElementById('btnUpDir'),
  pathInput: document.getElementById('pathInput'),
  btnOpenPath: document.getElementById('btnOpenPath'),
  folderSelect: document.getElementById('folderSelect'),
  sidebar: document.getElementById('sidebar'),
  sidebarResizer: document.getElementById('sidebarResizer'),
  sideTabs: Array.from(document.querySelectorAll('.side-tab')),
  sideFilter: document.getElementById('sideFilter'),
  btnSideFilterClear: document.getElementById('btnSideFilterClear'),
  chatFilterBar: document.getElementById('chatFilterBar'),
  chatFilterText: document.getElementById('chatFilterText'),
  btnClearChatFilter: document.getElementById('btnClearChatFilter'),
  sideList: document.getElementById('sideList'),
  fileTitle: document.getElementById('fileTitle'),
  fileMeta: document.getElementById('fileMeta'),
  diffBaseSelect: document.getElementById('diffBaseSelect'),
  diffSourceBadge: document.getElementById('diffSourceBadge'),
  diffNav: document.getElementById('diffNav'),
  btnDiffPrev: document.getElementById('btnDiffPrev'),
  btnDiffNext: document.getElementById('btnDiffNext'),
  btnCompare: document.getElementById('btnCompare'),
  compareSeg: document.getElementById('compareSeg'),
  compareSegBtns: Array.from(document.querySelectorAll('.compare-seg-btn')),
  btnCompareOnlyChanges: document.getElementById('btnCompareOnlyChanges'),
  searchBar: document.getElementById('searchBar'),
  searchInput: document.getElementById('searchInput'),
  btnSearchInputClear: document.getElementById('btnSearchInputClear'),
  btnSearchPrev: document.getElementById('btnSearchPrev'),
  btnSearchNext: document.getElementById('btnSearchNext'),
  btnSearchClose: document.getElementById('btnSearchClose'),
  searchCount: document.getElementById('searchCount'),
  gotoBar: document.getElementById('gotoBar'),
  gotoInput: document.getElementById('gotoInput'),
  btnGotoGo: document.getElementById('btnGotoGo'),
  gotoHint: document.getElementById('gotoHint'),
  btnGotoClose: document.getElementById('btnGotoClose'),
  codeScroll: document.getElementById('codeScroll'),
  emptyState: document.getElementById('emptyState'),
  codeTable: document.getElementById('codeTable'),
  codeBody: document.getElementById('codeBody'),
  compareView: document.getElementById('compareView'),
  statusLeft: document.getElementById('statusLeft'),
  statusRight: document.getElementById('statusRight'),
};

const app = new App({ name: '1C BSL Viewer', version: '1.2.2' }, {});

function setStatus(msg) {
  el.statusLeft.textContent = msg;
}

function resolveEffectiveTheme() {
  if (state.prefs.theme === 'auto') {
    return state.hostTheme === 'dark' ? 'dark' : 'configurator';
  }
  return state.prefs.theme === 'dark' ? 'dark' : 'configurator';
}

function applyPrefsToDom() {
  const effectiveTheme = resolveEffectiveTheme();
  document.body.classList.remove('theme-configurator', 'theme-dark');
  document.body.classList.add(effectiveTheme === 'dark' ? 'theme-dark' : 'theme-configurator');
  if (el.themeSelect) {
    el.themeSelect.value =
      state.prefs.theme === 'auto' || state.prefs.theme === 'dark' || state.prefs.theme === 'configurator'
        ? state.prefs.theme
        : 'configurator';
  }
  if (el.chkQueries) el.chkQueries.checked = Boolean(state.prefs.highlightQueries);
  if (el.chkWrap) el.chkWrap.checked = Boolean(state.prefs.wordWrap);
  if (el.chkBslOnly) el.chkBslOnly.checked = state.prefs.bslOnly !== false;
  el.codeScroll.classList.toggle('word-wrap', Boolean(state.prefs.wordWrap));
  const showDiff = state.prefs.showDiff !== false;
  if (el.btnDiff) el.btnDiff.classList.toggle('active', showDiff);
  if (el.codeTable) el.codeTable.classList.toggle('diff-hidden', !showDiff);
  if (el.sideList) el.sideList.classList.toggle('diff-hidden', !showDiff);
  const fontKey = FONT_FAMILY_MAP[state.prefs.fontFamily] ? state.prefs.fontFamily : 'consolas';
  const fontSize = state.prefs.fontSize || 13;
  const lineHeight = Number(state.prefs.lineHeight) || 1.25;
  document.documentElement.style.setProperty('--code-font', FONT_FAMILY_MAP[fontKey]);
  document.documentElement.style.setProperty('--code-size', `${fontSize}px`);
  document.documentElement.style.setProperty('--code-line-height', String(lineHeight));
  if (el.fontFamilySelect) el.fontFamilySelect.value = fontKey;
  if (el.fontSizeVal) el.fontSizeVal.textContent = `${fontSize} px`;
  if (el.lineHeightSelect) el.lineHeightSelect.value = String(lineHeight);
  if (el.diffBaseDirSelect) {
    const curVal = state.prefs.diffBaseDir || 'auto';
    if (Array.from(el.diffBaseDirSelect.options).some((o) => o.value === curVal)) {
      el.diffBaseDirSelect.value = curVal;
    }
  }
  if (el.chkFoldComments) el.chkFoldComments.checked = state.prefs.foldCommentsOnOpen !== false;
  if (typeof state.prefs.sidebarWidth === 'number' && state.prefs.sidebarWidth >= 160) {
    el.sidebar.style.width = `${state.prefs.sidebarWidth}px`;
  }
  updateStatusRight();
}

function updateStatusRight() {
  if (!el.statusRight) return;
  const themeLbl = resolveEffectiveTheme() === 'dark' ? 'Темная 1С' : 'Конфигуратор 1С';
  const is1C = !state.file || isFile1CCode(state.file);
  const modeLbl = !is1C ? 'Текст' : state.prefs.highlightQueries ? 'BSL + Запросы' : 'Только BSL';
  el.statusRight.textContent = `${themeLbl} | ${modeLbl}`;
}

function isFile1CCode(fileObj) {
  if (!fileObj) return true;
  if (typeof fileObj.is1CCode === 'boolean') return fileObj.is1CCode;
  return /\.(bsl|os)$/i.test(fileObj.fileName || fileObj.filePath || '');
}

async function persistPrefs(patch) {
  state.prefs = { ...state.prefs, ...patch };
  applyPrefsToDom();
  try {
    await app.callServerTool({ name: 'save_preferences', arguments: patch });
  } catch {
    // Игнорируем ошибку сохранения при закрытии вкладки
  }
}

function renderFolderSelect() {
  const folders = state.folders || [];
  const selected = (state.selectedFolder || '').toLowerCase();
  el.folderSelect.innerHTML = '';

  const groupDefs = [
    { key: 'epics', label: 'Эпики и задачи' },
    { key: 'config', label: 'Конфигурация' },
    { key: 'other', label: 'Обработки и папки' },
    { key: 'root', label: 'Рабочий корень' },
  ];

  for (const gd of groupDefs) {
    const items = folders.filter((f) => f.group === gd.key);
    if (items.length === 0) continue;
    const og = document.createElement('optgroup');
    og.label = gd.label;
    for (const item of items) {
      const opt = document.createElement('option');
      opt.value = item.path;
      opt.textContent = item.level > 0 ? `\u00A0\u00A0|- ${item.label}` : item.label;
      opt.title = item.path;
      if (selected && item.path.toLowerCase() === selected) {
        opt.selected = true;
      }
      og.appendChild(opt);
    }
    el.folderSelect.appendChild(og);
  }
  renderDiffBaseSelect();
}

function renderDiffBaseSelect() {
  if (!el.diffBaseDirSelect) return;
  const curVal = state.prefs.diffBaseDir || 'auto';
  el.diffBaseDirSelect.innerHTML = '';

  const optAuto = document.createElement('option');
  optAuto.value = 'auto';
  optAuto.textContent = 'Авто (из чата / конфигурация)';
  el.diffBaseDirSelect.appendChild(optAuto);

  const folders = state.folders || [];
  const groupDefs = [
    { key: 'config', label: 'Конфигурация' },
    { key: 'epics', label: 'Эпики и задачи' },
  ];
  for (const gd of groupDefs) {
    const items = folders.filter((f) => f.group === gd.key && (gd.key !== 'config' || f.level === 0));
    if (items.length === 0) continue;
    const og = document.createElement('optgroup');
    og.label = gd.label;
    for (const item of items) {
      const opt = document.createElement('option');
      opt.value = item.path;
      opt.textContent = item.level > 0 ? `\u00A0\u00A0|- ${item.label}` : item.label;
      opt.title = item.path;
      og.appendChild(opt);
    }
    el.diffBaseDirSelect.appendChild(og);
  }

  const optNone = document.createElement('option');
  optNone.value = 'none';
  optNone.textContent = 'Отключено (только Git / сессия)';
  el.diffBaseDirSelect.appendChild(optNone);

  if (Array.from(el.diffBaseDirSelect.options).some((o) => o.value === curVal)) {
    el.diffBaseDirSelect.value = curVal;
  } else {
    el.diffBaseDirSelect.value = 'auto';
  }
}

function renderModeBadge() {
  if (!el.modeBadge) return;
  el.modeBadge.classList.remove('mode-chat', 'mode-panel', 'mode-global');
  if (state.fromChat) {
    el.modeBadge.classList.add('mode-chat');
    el.modeBadge.textContent = state.batchTitle ? `Чат: ${state.batchTitle}` : 'Из чата';
    const cnt = state.highlightedFiles.size;
    el.modeBadge.title =
      'Открыт из чата' + (cnt > 0 ? ` (подсвечено измененных модулей: ${cnt})` : '');
  } else if (state.surfaceMode === 'global') {
    el.modeBadge.classList.add('mode-global');
    el.modeBadge.textContent = 'Полный экран';
    el.modeBadge.title = 'Открыт из левого меню Antigravity без привязки к чату';
  } else {
    el.modeBadge.classList.add('mode-panel');
    el.modeBadge.textContent = 'Панель чата';
    el.modeBadge.title = 'Открыт в боковой панели рядом с чатом';
  }
}

function renderChatFilterBar() {
  if (!el.chatFilterBar) return;
  const show = Boolean(state.chatFilterActive && state.activeTab === 'quick');
  el.chatFilterBar.classList.toggle('hidden', !show);
  if (show && el.chatFilterText) {
    const cnt = state.highlightedFiles.size || (state.quickFiles ? state.quickFiles.length : 0);
    el.chatFilterText.textContent = `Отбор из чата (${cnt})`;
  }
}

function recordFileStatuses(list) {
  if (!Array.isArray(list)) return;
  for (const item of list) {
    if (item && item.path && item.changeStatus) {
      state.fileStatuses.set(item.path.toLowerCase(), item.changeStatus);
    }
  }
}

// Асинхронно подтягивает актуальные статусы файлов с сервера (убирает устаревшие бейджи при открытии старых карточек из чата)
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

// Стабильная сортировка списка Модули: вызывается только при загрузке папки, смене фильтра или ручном обновлении,
// чтобы кликнутый файл не прыгал под курсором при уточнении его статуса.
function sortQuickFiles() {
  if (!Array.isArray(state.quickFiles) || state.quickFiles.length <= 1) return;
  state.quickFiles.sort((a, b) => {
    const la = a.path.toLowerCase();
    const lb = b.path.toLowerCase();
    const sa = state.highlightedFiles.has(la) ? 0 : (state.fileStatuses.get(la) && state.fileStatuses.get(la) !== 'none' ? 1 : 2);
    const sb = state.highlightedFiles.has(lb) ? 0 : (state.fileStatuses.get(lb) && state.fileStatuses.get(lb) !== 'none' ? 1 : 2);
    if (sa !== sb) return sa - sb;
    return (a.relPath || a.name || '').localeCompare(b.relPath || b.name || '', 'ru');
  });
}

function renderStatusBadgeHtml(filePath) {
  const st = state.fileStatuses.get(String(filePath || '').toLowerCase()) || 'none';
  if (st === 'new' || st === 'new_session') {
    const title =
      st === 'new_session'
        ? 'Новый модуль (есть правки за текущую сессию)'
        : 'Новый модуль (отсутствует в эталоне)';
    return { cls: ' is-new', html: `<span class="new-badge" title="${title}">нов.</span>` };
  }
  if (st === 'changed') {
    return { cls: ' is-changed', html: '<span class="changed-badge" title="Есть изменения относительно эталона">изм.</span>' };
  }
  return { cls: '', html: '' };
}

function renderSideList() {
  renderChatFilterBar();
  const filter = (el.sideFilter.value || '').trim().toLowerCase();
  el.sideList.innerHTML = '';

  if (state.activeTab === 'quick') {
    const items = (state.quickFiles || []).filter(
      (f) =>
        !filter ||
        f.relPath.toLowerCase().includes(filter) ||
        (f.displayTitle || '').toLowerCase().includes(filter)
    );
    if (items.length === 0) {
      el.sideList.innerHTML = '<div class="empty-state">Нет .bsl файлов в текущей папке</div>';
      return;
    }
    // Сохраняем стабильный порядок списка (пересортировка выполняется только в sortQuickFiles)
    for (const f of items) {
      const hl = state.highlightedFiles.get(f.path.toLowerCase()) || null;
      const badge = renderStatusBadgeHtml(f.path);
      const isActive = Boolean(state.file && state.file.filePath.toLowerCase() === f.path.toLowerCase());
      const div = document.createElement('div');
      div.className = 'list-item' + badge.cls + (isActive ? ' active' : '');
      div.title = f.path;
      const titleText = f.moduleTitle || f.name;
      const subText = f.objectTitle || f.relPath;
      div.innerHTML =
        `<span class="item-icon icon-bsl">1С</span><span>${escapeText(titleText)}${
          subText && subText !== titleText ? `<span class="item-sub">${escapeText(subText)}</span>` : ''
        }</span>` + badge.html;
      div.addEventListener('click', () => openFile(f.path, hl?.line || null));
      el.sideList.appendChild(div);
    }
    if (!state.chatFilterActive && state.quickTruncated) {
      const totalLabel = state.quickTotal > state.quickFiles.length ? state.quickTotal : `${state.quickFiles.length}+`;
      const more = document.createElement('div');
      more.className = 'load-more-bar';
      more.textContent = `Файлов: ${totalLabel} (показано ${state.quickFiles.length}) - Показать все`;
      more.addEventListener('click', () => loadAllQuickFiles());
      el.sideList.appendChild(more);
    }
    return;
  }

  if (state.activeTab === 'outline') {
    const activeOutline = state.compareMode === 'orig' ? state.origOutline : state.outline;
    const items = (activeOutline || []).filter(
      (it) => !filter || it.name.toLowerCase().includes(filter)
    );
    if (items.length === 0) {
      el.sideList.innerHTML = '<div class="empty-state">Нет областей и методов</div>';
      return;
    }
    for (const it of items) {
      const div = document.createElement('div');
      const isCurrentMethod = state.activeOutlineLine === it.line;
      const isCurrentRegion = it.kind === 'region' && state.activeRegionLine === it.line && !isCurrentMethod;
      div.className =
        'list-item' +
        (isCurrentMethod ? ' active' : '') +
        (isCurrentRegion ? ' active-region' : '');
      div.dataset.outlineLine = String(it.line);
      div.style.paddingLeft = `${10 + Math.min(it.depth, 4) * 12}px`;
      let icon = '#';
      let iconCls = 'icon-region';
      if (it.kind === 'proc') {
        icon = 'p()';
        iconCls = 'icon-proc';
      } else if (it.kind === 'func') {
        icon = 'f()';
        iconCls = 'icon-func';
      }
      const badges = [];
      if (it.isExport) badges.push('Экспорт');
      if (it.directive) badges.push(it.directive);
      const diffStat = state.compareMode === 'orig' ? null : (state.outlineDiffStats.get(it.line) || null);
      let diffBadgeHtml = '';
      if (diffStat) {
        const diffTxt = formatRangeDiffText(diffStat);
        const isAddOnly = diffStat.add > 0 && diffStat.mod === 0 && diffStat.del === 0;
        diffBadgeHtml = `<span class="outline-diff-badge ${isAddOnly ? 'is-add' : 'is-mod'}" title="Изменения внутри: ${diffTxt}">${diffTxt}</span>`;
        badges.push(`изм: ${diffTxt}`);
      }
      div.innerHTML =
        `<span class="item-icon ${iconCls}">${icon}</span><span class="outline-name">${escapeText(it.name)}</span>` +
        diffBadgeHtml +
        `<span class="item-badge">${it.line}</span>`;
      div.title = `${it.name} (стр. ${it.line})${badges.length ? ' - ' + badges.join(', ') : ''}`;
      div.addEventListener('click', () => scrollToLine(it.line, { align: 'top', fromOutline: true }));
      el.sideList.appendChild(div);
    }
    return;
  }

  if (state.activeTab === 'dir') {
    if (!state.dirListing) {
      el.sideList.innerHTML = '<div class="empty-state">Каталог не загружен</div>';
      return;
    }
    const entries = (state.dirListing.entries || []).filter(
      (e) => !filter || e.name.toLowerCase().includes(filter)
    );
    if (entries.length === 0) {
      el.sideList.innerHTML = '<div class="empty-state">Пусто</div>';
      return;
    }
    for (const ent of entries) {
      const hl = ent.type === 'file' ? state.highlightedFiles.get(ent.path.toLowerCase()) || null : null;
      const badge = ent.type === 'file' ? renderStatusBadgeHtml(ent.path) : { cls: '', html: '' };
      const isActive = Boolean(state.file && state.file.filePath.toLowerCase() === ent.path.toLowerCase());
      const div = document.createElement('div');
      div.className = 'list-item' + badge.cls + (isActive ? ' active' : '');
      div.title = ent.path;
      const iconCls = ent.type === 'dir' ? 'icon-dir' : 'icon-bsl';
      const iconTxt = ent.type === 'dir' ? '[]' : '1С';
      div.innerHTML =
        `<span class="item-icon ${iconCls}">${iconTxt}</span><span>${escapeText(ent.name)}</span>` +
        badge.html;
      div.addEventListener('click', () => {
        if (ent.type === 'dir') openDirectory(ent.path);
        else openFile(ent.path, hl?.line || null);
      });
      el.sideList.appendChild(div);
    }
    if (state.dirListing.truncated) {
      const totalLabel = state.dirListing.totalEntries || `${state.dirListing.entries.length}+`;
      const more = document.createElement('div');
      more.className = 'load-more-bar';
      more.textContent = `Элементов: ${totalLabel} (показано ${state.dirListing.entries.length}) - Показать все`;
      more.addEventListener('click', () => loadAllDirEntries());
      el.sideList.appendChild(more);
    }
  }
}

function escapeText(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderCode() {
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
  // Синхронизируем реальный статус открытого файла для значка в боковой панели
  if (f.filePath) {
    let liveStatus = 'none';
    if (diff.source === 'new') liveStatus = 'new';
    else if (diff.source === 'new_session') liveStatus = 'new_session';
    else if (diffTotal > 0) liveStatus = 'changed';
    state.fileStatuses.set(f.filePath.toLowerCase(), liveStatus);
  }
  // Собираем начала блоков изменений для быстрого перехода кнопками вверх/вниз (0 -> строка 1)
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
      srcLabel = 'Новый модуль (отсутствует в базовом каталоге)';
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
      el.diffSourceBadge.title = 'Модуль отсутствует в базовом каталоге (новая разработка)';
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

  // Вычисляем маску скрытых строк и префиксные суммы diff за один проход O(N),
  // чтобы мгновенно показывать изменения внутри свернутых методов, областей и в структуре модуля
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
  outlineLockedByClick = false;

  updateActiveOutlineForLine(state.activeLine || 1, false);
  updateFoldButtonsTitle();
  updateStatusRight();

  if (state.activeTab === 'outline' || state.activeTab === 'quick' || state.activeTab === 'dir') {
    renderSideList();
  }

  if (state.searchQuery) {
    runSearch(state.searchQuery, false);
  }
}

function formatRangeDiffText(stat) {
  if (!stat) return '';
  const parts = [];
  if (stat.add > 0) parts.push(`+${stat.add}`);
  if (stat.mod > 0) parts.push(`~${stat.mod}`);
  if (stat.del > 0) parts.push(`-${stat.del}`);
  return parts.join(' ');
}

function findOutlineAtLine(lineNum) {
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

function updateActiveOutlineForLine(lineNum, scrollOutlineIntoView = true) {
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

function getTopVisibleLine() {
  const rows = state.visibleRows;
  const count = rows.length;
  if (count === 0) return 1;
  // Точка определения метода (32px от верхнего края) совпадает с позицией, куда scrollToLine ставит заголовок метода (24px + половина строки)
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

function applyFolds() {
  const rows = el.codeBody.rows;
  const total = rows.length;
  if (total === 0) {
    state.visibleRows = [];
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

// Обновляет доступность и подсказки кнопок действий редактора ("-", "+", "Поиск") для текущего режима
function updateFoldButtonsTitle() {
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

// Двухшаговое сворачивание/разворачивание:
// Свернуть: 1) методы и комментарии, 2) области.
// Развернуть: 1) области, 2) методы и комментарии.
function stepFoldAll(foldMap, foldedLines, action) {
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

function unfoldAncestorsOfLine(lineNum) {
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

function getEnclosingFoldables(lineNum) {
  const res = [];
  for (const it of state.foldMap.values()) {
    if (it.endLine > it.line && it.line <= lineNum && lineNum <= it.endLine) {
      res.push(it);
    }
  }
  // Внутренние блоки первыми (комментарий -> метод -> вложенная область -> внешняя область)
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

function getCurrentAnchorLine() {
  if (state.activeLine) {
    const row = el.codeBody.querySelector(`.code-row[data-line="${state.activeLine}"]`);
    if (row && !row.classList.contains('folded-hidden')) {
      if (outlineLockedByClick) return state.activeLine;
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

function collapseBlock(startLine) {
  const item = state.foldMap.get(startLine);
  if (!item) return false;
  state.foldedLines.add(startLine);
  applyFolds();
  setActiveLine(item.line, true);
  scrollRowIntoViewIfNeeded(item.line);
  return true;
}

function expandBlock(startLine) {
  if (!state.foldedLines.has(startLine)) return false;
  state.foldedLines.delete(startLine);
  applyFolds();
  setActiveLine(startLine, true);
  return true;
}

function toggleFold(startLine) {
  if (state.foldedLines.has(startLine)) {
    expandBlock(startLine);
  } else {
    collapseBlock(startLine);
  }
}

function collapseCurrent() {
  if (state.compareMode === 'orig') {
    collapseOrigCurrent();
    return;
  }
  if (state.compareMode !== 'off' || !state.file || state.foldMap.size === 0) return;
  const anchor = getCurrentAnchorLine();
  const stack = getEnclosingFoldables(anchor);
  const target = stack.find((it) => !state.foldedLines.has(it.line));
  if (target) {
    collapseBlock(target.line);
  }
}

function expandCurrent() {
  if (state.compareMode === 'orig') {
    expandOrigCurrent();
    return;
  }
  if (state.compareMode !== 'off' || !state.file || state.foldMap.size === 0) return;
  const anchor = getCurrentAnchorLine();
  const stack = getEnclosingFoldables(anchor);
  const target = stack.find((it) => state.foldedLines.has(it.line));
  if (target) {
    expandBlock(target.line);
  }
}

function collapseAll() {
  if (state.compareMode === 'orig') {
    collapseOrigAll();
    return;
  }
  if (state.compareMode !== 'off' || !state.file || state.foldMap.size === 0) return;
  const stage = stepFoldAll(state.foldMap, state.foldedLines, 'collapse');
  applyFolds();
  if (state.activeLine) {
    const row = el.codeBody.querySelector(`.code-row[data-line="${state.activeLine}"]`);
    if (row && row.classList.contains('folded-hidden')) {
      const foldedStack = getEnclosingFoldables(state.activeLine).filter((it) =>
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

function expandAll() {
  if (state.compareMode === 'orig') {
    expandOrigAll();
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

function setActiveLine(lineNum, scrollOutlineIntoView = true, isTarget = false) {
  outlineLockedByClick = true;
  const prev = el.codeBody.querySelector('.code-row.active-line');
  if (prev) prev.classList.remove('active-line');
  const prevTarget = el.codeBody.querySelector('.code-row.target-line');
  if (prevTarget) prevTarget.classList.remove('target-line');
  state.activeLine = lineNum;
  const row = el.codeBody.querySelector(`.code-row[data-line="${lineNum}"]`);
  if (row) {
    row.classList.add('active-line');
    if (isTarget) {
      // Принудительный перезапуск анимации подсветки целевой строки
      void row.offsetWidth;
      row.classList.add('target-line');
    }
  }
  updateActiveOutlineForLine(lineNum, scrollOutlineIntoView);
}

function scrollCompareToLine(lineNum, options = {}) {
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

  // Если целевая строка скрыта внутри свернутого неизмененного блока - раскрываем этот блок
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
  outlineLockedByClick = true;
  updateActiveOutlineForLine(lineNum, !fromOutline);
}

function scrollToLine(lineNum, options = {}) {
  if (state.compareMode !== 'off') {
    scrollCompareToLine(lineNum, options);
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

function getSelectedCodeInfo() {
  const sel = window.getSelection ? window.getSelection() : null;
  if (!sel || sel.isCollapsed || !el.codeTable) return null;
  const anchorNode = sel.anchorNode;
  if (!anchorNode || !el.codeTable.contains(anchorNode)) return null;
  const raw = sel.toString();
  if (!raw) return null;
  // Берем первую непустую строку выделения (поиск идет построчно)
  const firstLine = raw.split(/\r?\n/).find((s) => s.trim().length > 0) || '';
  const text = firstLine.trim();
  if (!text || text.length > 200) return null;
  const anchorEl = anchorNode.nodeType === 1 ? anchorNode : anchorNode.parentElement;
  const rowEl = anchorEl ? anchorEl.closest('.code-row') : null;
  const line = rowEl ? Number(rowEl.dataset.line) : null;
  return { text, line };
}

function clearSearchHighlights() {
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

function collectCodeTextNodes(tdCode) {
  const nodes = [];
  const walker = document.createTreeWalker(tdCode, NodeFilter.SHOW_TEXT, {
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

  // Оборачиваем найденные фрагменты с конца строки к началу, чтобы смещения внутри текстовых узлов не сдвигались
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

function runSearch(query, jumpFirst = true, preferLine = null) {
  state.searchQuery = query;
  state.searchMatches = [];
  state.searchIndex = -1;

  clearSearchHighlights();

  const q = (query || '').trim().toLowerCase();
  if (!q || !state.file) {
    el.searchCount.textContent = '';
    return;
  }

  const rawLines = state.file.content.replace(/\r\n/g, '\n').split('\n');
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

function jumpSearch(delta) {
  if (state.searchMatches.length === 0) return;
  state.searchIndex = (state.searchIndex + delta + state.searchMatches.length) % state.searchMatches.length;
  el.searchCount.textContent = `${state.searchIndex + 1} / ${state.searchMatches.length}`;
  applyCurrentSearchHighlight(true);
}

async function openFile(filePath, targetLine = null, baseId = '', restoreCompareMode = 'off') {
  const seq = ++state.reqSeq.openFile;
  // Сбрасываем возможный in-flight запрос сравнения от предыдущего файла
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

function getCurrentViewLine() {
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
  const container =
    el.compareView.querySelector('.cmp-pane-right') || el.codeScroll;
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

function exitCompareMode() {
  const prevMode = state.compareMode;
  const rawAnchor = getCurrentViewLine();
  state.reqSeq.compare++;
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

function setOrigActiveLine(lineNum) {
  const prev = el.compareView.querySelector('.orig-row.active-line');
  if (prev) prev.classList.remove('active-line');
  state.origActiveLine = lineNum;
  const row = el.compareView.querySelector(`.orig-row[data-orig-line="${lineNum}"]`);
  if (row) row.classList.add('active-line');
}

function applyOrigFolds() {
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

function toggleOrigFold(startLine) {
  if (!state.origFoldMap.has(startLine)) return;
  if (state.origFoldedLines.has(startLine)) state.origFoldedLines.delete(startLine);
  else state.origFoldedLines.add(startLine);
  applyOrigFolds();
  setOrigActiveLine(startLine);
}

function getOrigEnclosingFoldables(lineNum) {
  const res = [];
  for (const it of state.origFoldMap.values()) {
    if (it.endLine > it.line && it.line <= lineNum && lineNum <= it.endLine) {
      res.push(it);
    }
  }
  res.sort((a, b) => a.endLine - a.line - (b.endLine - b.line));
  return res;
}

function collapseOrigCurrent() {
  if (state.origFoldMap.size === 0) return;
  const anchor = state.origActiveLine || 1;
  const target = getOrigEnclosingFoldables(anchor).find((it) => !state.origFoldedLines.has(it.line));
  if (target) {
    state.origFoldedLines.add(target.line);
    applyOrigFolds();
    setOrigActiveLine(target.line);
  }
}

function expandOrigCurrent() {
  if (state.origFoldMap.size === 0) return;
  const anchor = state.origActiveLine || 1;
  const target = getOrigEnclosingFoldables(anchor).find((it) => state.origFoldedLines.has(it.line));
  if (target) {
    state.origFoldedLines.delete(target.line);
    applyOrigFolds();
    setOrigActiveLine(target.line);
  }
}

function collapseOrigAll() {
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

function expandOrigAll() {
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

function setCompareContextCollapsed(collapsed) {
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

function renderCompareView(anchorLineInput = 0) {
  if (!state.file || !state.compareData || state.compareMode === 'off') return;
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

  // Состояние каждого свернутого промежутка (позволяет дораскрывать до конца/начала метода или целиком)
  const ctxGroups = new Map();

  const updateExpanderContent = (groupId) => {
    const g = ctxGroups.get(groupId);
    if (!g) return;
    const expanders = el.compareView.querySelectorAll(`[data-ctx-expander="${groupId}"]`);
    const rem = g.curEndIdx - g.curStartIdx + 1;
    if (rem <= 0) {
      for (const ex of expanders) ex.classList.add('cmp-hidden');
      return;
    }
    const newStart = g.baseNewStart + g.curStartIdx;
    const newEnd = g.baseNewStart + g.curEndIdx;
    const topMethod = findMethodCovering(newStart);
    const botMethod = findMethodCovering(newEnd);
    const canExpandDownToMethodEnd = Boolean(topMethod && topMethod.endLine < newEnd);
    const canExpandUpToMethodStart = Boolean(botMethod && botMethod.line > newStart);
    const downCount = canExpandDownToMethodEnd ? topMethod.endLine - newStart + 1 : 0;
    const upCount = canExpandUpToMethodStart ? newEnd - botMethod.line + 1 : 0;
    const sameMethodInside = Boolean(topMethod && botMethod && topMethod === botMethod);

    for (const ex of expanders) {
      ex.innerHTML = '';
      ex.dataset.cmpLine = String(newEnd);

      if (canExpandDownToMethodEnd) {
        const bDown = document.createElement('button');
        bDown.type = 'button';
        bDown.className = 'cmp-exp-btn cmp-exp-method';
        bDown.textContent = `↓ До конца ${topMethod.name} (+${downCount})`;
        bDown.title = `Показать строки ${newStart}..${topMethod.endLine} до конца метода ${topMethod.name}`;
        bDown.addEventListener('click', (e) => {
          e.stopPropagation();
          expandContextTop(groupId, downCount);
        });
        ex.appendChild(bDown);
      }

      const bAll = document.createElement('button');
      bAll.type = 'button';
      bAll.className = 'cmp-exp-btn';
      bAll.textContent = sameMethodInside
        ? `... Показать ${rem} стр. внутри ${topMethod.name} (${newStart}..${newEnd})`
        : `... Показать все ${rem} стр. (${newStart}..${newEnd})`;
      bAll.title = `Раскрыть все ${rem} неизмененных строк`;
      bAll.addEventListener('click', (e) => {
        e.stopPropagation();
        expandContextAll(groupId);
      });
      ex.appendChild(bAll);

      if (canExpandUpToMethodStart) {
        const bUp = document.createElement('button');
        bUp.type = 'button';
        bUp.className = 'cmp-exp-btn cmp-exp-method';
        bUp.textContent = `↑ До начала ${botMethod.name} (+${upCount})`;
        bUp.title = `Показать строки ${botMethod.line}..${newEnd} до начала метода ${botMethod.name}`;
        bUp.addEventListener('click', (e) => {
          e.stopPropagation();
          expandContextBottom(groupId, upCount);
        });
        ex.appendChild(bUp);
      }
    }
  };

  const expandContextTop = (groupId, count) => {
    const g = ctxGroups.get(groupId);
    if (!g || count <= 0) return;
    const fromIdx = g.curStartIdx;
    const toIdx = Math.min(g.curEndIdx, fromIdx + count - 1);
    const scopes = isSideUnwrapped
      ? [el.compareView.querySelector('.cmp-pane-left .cmp-pane-inner'), el.compareView.querySelector('.cmp-pane-right .cmp-pane-inner')].filter(Boolean)
      : [el.compareView];
    for (const sc of scopes) {
      let lastShown = null;
      const rows = sc.querySelectorAll(`[data-ctx-group="${groupId}"]`);
      for (const r of rows) {
        const idx = Number(r.dataset.ctxIdx);
        if (idx >= fromIdx && idx <= toIdx) {
          r.classList.remove('cmp-hidden');
          lastShown = r;
        }
      }
      const exp = sc.querySelector(`[data-ctx-expander="${groupId}"]`);
      if (exp && lastShown) {
        lastShown.after(exp);
      }
    }
    g.curStartIdx = toIdx + 1;
    updateExpanderContent(groupId);
  };

  const expandContextBottom = (groupId, count) => {
    const g = ctxGroups.get(groupId);
    if (!g || count <= 0) return;
    const toIdx = g.curEndIdx;
    const fromIdx = Math.max(g.curStartIdx, toIdx - count + 1);
    const rows = el.compareView.querySelectorAll(`[data-ctx-group="${groupId}"]`);
    for (const r of rows) {
      const idx = Number(r.dataset.ctxIdx);
      if (idx >= fromIdx && idx <= toIdx) {
        r.classList.remove('cmp-hidden');
      }
    }
    g.curEndIdx = fromIdx - 1;
    updateExpanderContent(groupId);
  };

  const expandContextAll = (groupId) => {
    const g = ctxGroups.get(groupId);
    if (!g) return;
    const rows = el.compareView.querySelectorAll(`[data-ctx-group="${groupId}"]`);
    for (const r of rows) r.classList.remove('cmp-hidden');
    g.curStartIdx = g.curEndIdx + 1;
    updateExpanderContent(groupId);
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
      cellNum.addEventListener('click', () => setOrigActiveLine(ln));

      const cellFold = document.createElement('div');
      cellFold.className = 'line-fold';
      if (foldItem) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'fold-btn';
        btn.textContent = '-';
        btn.title = 'Свернуть (Ctrl+Num-)';
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleOrigFold(ln);
        });
        cellFold.appendChild(btn);
      }

      const cellCode = mkCell('cmp-code', oldHtml[i], true);
      if (foldItem) {
        const hiddenCount = foldItem.endLine - foldItem.line;
        const badge = document.createElement('span');
        badge.className = 'fold-ellipsis';
        badge.textContent = `... (${hiddenCount} стр.)`;
        badge.title = 'Развернуть (Ctrl+Num+)';
        badge.addEventListener('click', (e) => {
          e.stopPropagation();
          if (state.origFoldedLines.has(ln)) toggleOrigFold(ln);
        });
        cellCode.appendChild(badge);
      }
      cellCode.addEventListener('click', () => setOrigActiveLine(ln));

      row.appendChild(cellNum);
      row.appendChild(cellFold);
      row.appendChild(cellCode);
      frag.appendChild(row);
    }
  } else if (mode === 'inline') {
    const head = document.createElement('div');
    head.className = 'cmp-head';
    head.textContent = `Сравнение (встроенно): ${cmp.baseLabel || 'эталон'} -> текущая версия`;
    frag.appendChild(head);

    const makeInlineEqRow = (oLn, nLn, ctxGroup = 0, ctxIdx = -1) => {
      const row = document.createElement('div');
      row.className = 'cmp-row cmp-row-inline';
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
          frag.appendChild(
            makeExpanderRow(grp, midCnt, nStart + keepTop, nStart + keepTop + midCnt - 1)
          );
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
    // Без переноса: две независимые панели с синхронной вертикальной и горизонтальной прокруткой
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

    const makePaneRow = (numText, codeHtml, rowExtraCls, cellCls, ctxGroup = 0, cmpLine = 0, ctxIdx = -1) => {
      const row = document.createElement('div');
      row.className = 'cmp-row cmp-row-pane' + rowExtraCls;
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
          innerLeft.appendChild(makePaneRow(String(oStart + k), oldHtml[oStart + k - 1], '', '', grp, 0, ctxIdx));
          innerRight.appendChild(makePaneRow(String(nStart + k), newHtml[nStart + k - 1], '', '', grp, nStart + k, ctxIdx));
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
            lRow = makePaneRow(String(oStart + k), oldHtml[oStart + k - 1], '', ' cmp-del');
          } else {
            lRow = makePaneRow('', ' ', '', ' cmp-empty');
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
      if (outlineLockedByClick || splitScrollRaf) return;
      splitScrollRaf = requestAnimationFrame(() => {
        splitScrollRaf = 0;
        if (outlineLockedByClick || state.compareMode !== 'side') return;
        const topLine = getCurrentViewLine();
        updateActiveOutlineForLine(topLine, true);
      });
    };
    paneLeft.addEventListener('wheel', releaseOutlineLock, { passive: true });
    paneRight.addEventListener('wheel', releaseOutlineLock, { passive: true });
    paneLeft.addEventListener('mousedown', releaseOutlineLock);
    paneRight.addEventListener('mousedown', releaseOutlineLock);
    paneLeft.addEventListener('scroll', () => {
      if (syncingScroll) return;
      syncingScroll = true;
      paneRight.scrollTop = paneLeft.scrollTop;
      paneRight.scrollLeft = paneLeft.scrollLeft;
      syncingScroll = false;
      scheduleSplitOutlineSync();
    });
    paneRight.addEventListener('scroll', () => {
      if (syncingScroll) return;
      syncingScroll = true;
      paneLeft.scrollTop = paneRight.scrollTop;
      paneLeft.scrollLeft = paneRight.scrollLeft;
      syncingScroll = false;
      scheduleSplitOutlineSync();
    });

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
      row.dataset.cmpLine = String(nLn);
      if (ctxGroup) {
        row.dataset.ctxGroup = String(ctxGroup);
        row.dataset.ctxIdx = String(ctxIdx);
        if (state.compareOnlyChanges) row.classList.add('cmp-hidden');
      }
      row.appendChild(mkCell('cmp-num', String(oLn)));
      row.appendChild(mkCell('cmp-code', oldHtml[oLn - 1], true));
      row.appendChild(mkCell('cmp-num cmp-sep', String(nLn)));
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
            frag.appendChild(makeSideEqRow(oStart + k, nStart + k));
          }
          const grp = ++ctxGroupCounter;
          frag.appendChild(
            makeExpanderRow(grp, midCnt, nStart + keepTop, nStart + keepTop + midCnt - 1)
          );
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
          row.dataset.cmpLine = String(k < nCnt ? nStart + k : nStart);
          if (k < oCnt) {
            row.appendChild(mkCell('cmp-num cmp-del', String(oStart + k)));
            row.appendChild(mkCell('cmp-code cmp-del', oldHtml[oStart + k - 1], true));
          } else {
            row.appendChild(mkCell('cmp-num cmp-empty', ''));
            row.appendChild(mkCell('cmp-code cmp-empty', ''));
          }
          if (k < nCnt) {
            row.appendChild(mkCell('cmp-num cmp-sep cmp-ins', String(nStart + k)));
            row.appendChild(mkCell('cmp-code cmp-ins', newHtml[nStart + k - 1], true));
          } else {
            row.appendChild(mkCell('cmp-num cmp-sep cmp-empty', ''));
            row.appendChild(mkCell('cmp-code cmp-empty', ''));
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

  // Сохраняем текущую позицию чтения (не прыгаем в начало модуля при входе или переключении режимов)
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

async function enterCompareMode(modeInput = '') {
  if (!state.file || !state.file.diff?.hasBase) return;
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
      const res = await app.callServerTool({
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
    state.quickTotal = sc.totalFound || sc.quickFiles.length;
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
      state.prefs = { ...state.prefs, ...res.structuredContent.prefs };
      state.prefsSyncedFromServer = true;
      applyPrefsToDom();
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
  // Фоново актуализируем статусы (важно при повторном открытии ранее сохраненной карточки из чата)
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

// Обработчики UI
el.btnSidebar.addEventListener('click', () => {
  const willHide = !el.sidebar.classList.contains('hidden');
  el.sidebar.classList.toggle('hidden', willHide);
  el.sidebarResizer.classList.toggle('hidden', willHide);
  el.btnSidebar.classList.toggle('active', !willHide);
});

// Растягивание левой панели (Модули / Структура / Папка) мышью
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
  // Только сохраняем настройку без перерисовки текущего модуля, чтобы не сбрасывать ручное сворачивание и прокрутку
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

let allCodeSelectedMode = '';
let ignoreNextSelectionChange = false;
document.addEventListener('selectionchange', () => {
  if (ignoreNextSelectionChange) {
    ignoreNextSelectionChange = false;
    return;
  }
  allCodeSelectedMode = '';
});

document.addEventListener('copy', (e) => {
  if (!allCodeSelectedMode || !e.clipboardData) return;
  if (allCodeSelectedMode === 'orig' && state.compareData && typeof state.compareData.baseContent === 'string') {
    e.preventDefault();
    e.clipboardData.setData('text/plain', state.compareData.baseContent);
    const cnt = state.compareData.baseContent.replace(/\r\n/g, '\n').split('\n').length;
    setStatus(`Скопирована исходная версия модуля (${cnt} стр.)`);
    return;
  }
  if (allCodeSelectedMode === 'current' && state.file && typeof state.file.content === 'string') {
    e.preventDefault();
    e.clipboardData.setData('text/plain', state.file.content);
    setStatus(`Скопирован весь модуль (${state.file.lineCount} стр.)`);
  }
});

// Извлекает чистый выделенный текст кода (без номеров строк, знаков diff и бейджей сворачивания)
// и реальный диапазон строк выделения внутри #codeTable или #compareView
function extractCleanCodeSelection() {
  const sel = window.getSelection ? window.getSelection() : null;
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  const inTable = el.codeTable && el.codeTable.contains(range.commonAncestorContainer);
  const inCompare = el.compareView && el.compareView.contains(range.commonAncestorContainer);
  if (!inTable && !inCompare) return null;

  const container = inCompare ? el.compareView : el.codeTable;
  const rowSelector = inCompare ? '.cmp-row' : '.code-row';
  const rows = container.querySelectorAll(rowSelector);
  const lineNums = [];
  for (const row of rows) {
    if (typeof sel.containsNode === 'function' && sel.containsNode(row, true)) {
      const ln = inCompare
        ? Number(row.dataset.origLine || row.dataset.cmpLine || 0)
        : Number(row.dataset.line || 0);
      if (ln > 0) lineNums.push(ln);
    }
  }

  const fragment = range.cloneContents();
  const wrapper = document.createElement('div');
  wrapper.appendChild(fragment);
  for (const junk of wrapper.querySelectorAll(
    '.fold-ellipsis, .fold-diff-badge, .fold-btn, .line-num, .line-fold, .cmp-num, .cmp-sign, .cmp-head, .cmp-ctx-expander'
  )) {
    junk.remove();
  }

  // Если в выделении несколько строк таблицы/grid, собираем их построчно с \n
  const clonedRows = wrapper.querySelectorAll('tr, .cmp-row');
  let cleanText = '';
  if (clonedRows.length > 0) {
    const outLines = [];
    for (const cr of clonedRows) {
      outLines.push((cr.textContent || '').replace(/\r\n/g, '\n'));
    }
    cleanText = outLines.join('\n').trim();
  } else {
    cleanText = (wrapper.textContent || '').trim();
  }

  if (!cleanText) return null;
  const startLine = lineNums.length > 0 ? Math.min(...lineNums) : null;
  const endLine = lineNums.length > 0 ? Math.max(...lineNums) : null;
  return { text: cleanText, startLine, endLine };
}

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
  const label = lineLabel ? `${state.file.fileName}:${lineLabel}` : state.file.fileName;
  const langTag = isFile1CCode(state.file) ? 'bsl' : '';
  const text = selInfo
    ? `Файл ${state.file.filePath}${lineLabel ? ` (строки ${lineLabel})` : ''}:\n\`\`\`${langTag}\n${selInfo.text}\n\`\`\``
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

function syncClearButtons() {
  if (el.btnSideFilterClear && el.sideFilter) {
    el.btnSideFilterClear.classList.toggle('hidden', !el.sideFilter.value);
  }
  if (el.btnSearchInputClear && el.searchInput) {
    el.btnSearchInputClear.classList.toggle('hidden', !el.searchInput.value);
  }
}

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

// Автоподсветка текущего метода в Структуре при ручной прокрутке кода
let scrollRaf = 0;
let outlineLockedByClick = false;
const releaseOutlineLock = () => {
  outlineLockedByClick = false;
};
el.codeScroll.addEventListener('wheel', releaseOutlineLock, { passive: true });
el.codeScroll.addEventListener('mousedown', releaseOutlineLock);
el.codeScroll.addEventListener('touchstart', releaseOutlineLock, { passive: true });
window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) {
    outlineLockedByClick = false;
  }
});
el.codeScroll.addEventListener('scroll', () => {
  if (outlineLockedByClick) return;
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    if (outlineLockedByClick) return;
    const activeOutline = state.compareMode === 'orig' ? state.origOutline : state.outline;
    if (!state.file || !activeOutline || activeOutline.length === 0) return;
    const topLine = state.compareMode !== 'off' ? getCurrentViewLine() : getTopVisibleLine();
    updateActiveOutlineForLine(topLine, true);
  });
});

// Выделение идентификатора 1С по двойному клику (как в Конфигураторе 1С / VS Code, без захвата пробелов)
const BSL_WORD_CHAR_RE = /[А-Яа-яЁёA-Za-z0-9_]/;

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

// Делегированный обработчик кликов по строкам кода (один listener вместо тысяч на каждую строку)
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

function handleCodeDoubleClick(e, codeCellSelector) {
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

  // Если клик пришелся ровно на правую границу слова, сдвигаемся на последний символ слова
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

function getActiveViewMaxLine() {
  if (state.compareMode === 'orig' && state.compareData && typeof state.compareData.baseContent === 'string') {
    return Math.max(1, state.compareData.baseContent.replace(/\r\n/g, '\n').split('\n').length);
  }
  return Math.max(1, state.file?.lineCount || 1);
}

function openGotoBar() {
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

function closeGotoBar() {
  el.gotoBar.classList.add('hidden');
}

function submitGotoLine() {
  if (!state.file) return;
  const maxLine = getActiveViewMaxLine();
  const parsed = parseInt(el.gotoInput.value, 10);
  if (Number.isNaN(parsed)) return;
  const clamped = Math.min(maxLine, Math.max(1, parsed));
  scrollToLine(clamped, { align: 'center', isTarget: true });
  closeGotoBar();
}

function openSearchBar(allowToggle = false) {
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

function jumpDiffHunk(delta) {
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

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && el.settingsPopover && !el.settingsPopover.classList.contains('hidden')) {
    closeSettingsPopover();
    return;
  }

  // Ctrl+A вне полей ввода выделяет только код модуля (в обычном просмотре или Было),
  // а Ctrl+C после него копирует полный исходник включая свернутые блоки.
  // В режимах Встроенно/Рядом не перехватываем Ctrl+A на скрытый #codeTable.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyA') {
    const activeTag = (document.activeElement?.tagName || '').toLowerCase();
    if (activeTag !== 'input' && activeTag !== 'textarea' && state.file) {
      if (state.compareMode === 'orig' && el.compareView) {
        e.preventDefault();
        const sel = window.getSelection ? window.getSelection() : null;
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(el.compareView);
          allCodeSelectedMode = 'orig';
          ignoreNextSelectionChange = true;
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
          allCodeSelectedMode = 'current';
          ignoreNextSelectionChange = true;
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

  // F3 - следующее совпадение поиска, Shift+F3 - предыдущее совпадение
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

  // Ctrl+G - быстрый переход к номеру строки (работает на любой раскладке)
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyG') {
    e.preventDefault();
    openGotoBar();
    return;
  }

  // Ctrl+Alt+P - как в Конфигураторе 1С: фокус на списке процедур и функций (Структура)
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

  // Горячие клавиши сворачивания как в Конфигураторе 1С:
  // Ctrl+Num+ / Ctrl+Num- - развернуть/свернуть текущий метод или область
  // Ctrl+Shift+Num+ / Ctrl+Shift+Num- - развернуть/свернуть все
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
}, true);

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
  } catch (err) {
    setStatus(`Ошибка подключения MCP App: ${err.message}`);
  }
}

init();
