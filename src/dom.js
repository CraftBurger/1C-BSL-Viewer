// Ссылки на DOM-элементы и базовые функции обновления UI (тема, статусы, режим работы).

import { FONT_FAMILY_MAP, isFile1CCode, resolveEffectiveTheme, state } from './state.js';

export const el = {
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

export function setStatus(msg) {
  if (el.statusLeft) el.statusLeft.textContent = msg;
}

export function updateStatusRight() {
  if (!el.statusRight) return;
  const themeLbl = resolveEffectiveTheme() === 'dark' ? 'Темная 1С' : 'Конфигуратор 1С';
  const is1C = !state.file || isFile1CCode(state.file);
  const modeLbl = !is1C ? 'Текст' : state.prefs.highlightQueries ? 'BSL + Запросы' : 'Только BSL';
  el.statusRight.textContent = `${themeLbl} | ${modeLbl}`;
}

export function syncClearButtons() {
  if (el.btnSideFilterClear && el.sideFilter) {
    el.btnSideFilterClear.classList.toggle('hidden', !el.sideFilter.value);
  }
  if (el.btnSearchInputClear && el.searchInput) {
    el.btnSearchInputClear.classList.toggle('hidden', !el.searchInput.value);
  }
}

export function renderModeBadge() {
  if (!el.modeBadge) return;
  el.modeBadge.classList.remove('mode-chat', 'mode-global', 'mode-panel');
  if (state.fromChat) {
    el.modeBadge.classList.add('mode-chat');
    el.modeBadge.textContent = state.batchTitle ? `Чат: ${state.batchTitle}` : 'Из чата';
    el.modeBadge.title = state.highlightedFiles.size > 0
      ? `Открыто из чата (выделено файлов: ${state.highlightedFiles.size})`
      : 'Открыто из контекста чата';
  } else if (state.surfaceMode === 'global') {
    el.modeBadge.classList.add('mode-global');
    el.modeBadge.textContent = 'Полный экран';
    el.modeBadge.title = 'Глобальный полноэкранный режим просмотрщика';
  } else {
    el.modeBadge.classList.add('mode-panel');
    el.modeBadge.textContent = 'Панель чата';
    el.modeBadge.title = 'Открыто в боковой панели чата';
  }
}

export function applyPrefsToDom() {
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
  if (el.codeScroll) el.codeScroll.classList.toggle('word-wrap', Boolean(state.prefs.wordWrap));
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
  if (typeof state.prefs.sidebarWidth === 'number' && state.prefs.sidebarWidth >= 160 && el.sidebar) {
    el.sidebar.style.width = `${state.prefs.sidebarWidth}px`;
  }
  updateStatusRight();
}
