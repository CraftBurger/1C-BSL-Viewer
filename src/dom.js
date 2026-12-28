// Ссылки на DOM-элементы и базовые функции обновления UI (тема, статусы, режим работы).

import { FONT_FAMILY_MAP, isFile1CCode, resolveEffectiveTheme, state } from './state.js';

const byId = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
const qAll = (sel) => (typeof document !== 'undefined' ? Array.from(document.querySelectorAll(sel)) : []);

export const el = {
  modeBadge: byId('modeBadge'),
  btnSidebar: byId('btnSidebar'),
  themeSelect: byId('themeSelect'),
  chkQueries: byId('chkQueries'),
  chkWrap: byId('chkWrap'),
  btnFontMinus: byId('btnFontMinus'),
  btnFontPlus: byId('btnFontPlus'),
  btnSearch: byId('btnSearch'),
  btnDiff: byId('btnDiff'),
  btnFoldAll: byId('btnFoldAll'),
  btnUnfoldAll: byId('btnUnfoldAll'),
  btnReload: byId('btnReload'),
  btnSendCtx: byId('btnSendCtx'),
  btnSettings: byId('btnSettings'),
  settingsPopover: byId('settingsPopover'),
  fontFamilySelect: byId('fontFamilySelect'),
  fontSizeVal: byId('fontSizeVal'),
  lineHeightSelect: byId('lineHeightSelect'),
  diffBaseDirSelect: byId('diffBaseDirSelect'),
  chkFoldComments: byId('chkFoldComments'),
  chkBslOnly: byId('chkBslOnly'),
  btnClearDiffBases: byId('btnClearDiffBases'),
  btnResetSettings: byId('btnResetSettings'),
  btnUpDir: byId('btnUpDir'),
  pathInput: byId('pathInput'),
  btnOpenPath: byId('btnOpenPath'),
  folderSelect: byId('folderSelect'),
  sidebar: byId('sidebar'),
  sidebarResizer: byId('sidebarResizer'),
  sideTabs: qAll('.side-tab'),
  sideFilter: byId('sideFilter'),
  btnSideFilterClear: byId('btnSideFilterClear'),
  chatFilterBar: byId('chatFilterBar'),
  chatFilterText: byId('chatFilterText'),
  btnClearChatFilter: byId('btnClearChatFilter'),
  sideList: byId('sideList'),
  fileTitle: byId('fileTitle'),
  fileMeta: byId('fileMeta'),
  diffBaseSelect: byId('diffBaseSelect'),
  diffSourceBadge: byId('diffSourceBadge'),
  diffNav: byId('diffNav'),
  btnDiffPrev: byId('btnDiffPrev'),
  btnDiffNext: byId('btnDiffNext'),
  btnCompare: byId('btnCompare'),
  compareSeg: byId('compareSeg'),
  compareSegBtns: qAll('.compare-seg-btn'),
  btnCompareOnlyChanges: byId('btnCompareOnlyChanges'),
  searchBar: byId('searchBar'),
  searchInput: byId('searchInput'),
  btnSearchInputClear: byId('btnSearchInputClear'),
  btnSearchPrev: byId('btnSearchPrev'),
  btnSearchNext: byId('btnSearchNext'),
  btnSearchClose: byId('btnSearchClose'),
  searchCount: byId('searchCount'),
  gotoBar: byId('gotoBar'),
  gotoInput: byId('gotoInput'),
  btnGotoGo: byId('btnGotoGo'),
  gotoHint: byId('gotoHint'),
  btnGotoClose: byId('btnGotoClose'),
  codeScroll: byId('codeScroll'),
  emptyState: byId('emptyState'),
  codeTable: byId('codeTable'),
  codeBody: byId('codeBody'),
  compareView: byId('compareView'),
  statusLeft: byId('statusLeft'),
  statusRight: byId('statusRight'),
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
