// Общее состояние клиента 1C BSL Viewer и чистые вспомогательные функции.

export const FONT_FAMILY_MAP = {
  consolas: "Consolas, 'Cascadia Mono', 'Courier New', monospace",
  courier: "'Courier New', Courier, monospace",
  cascadia: "'Cascadia Mono', Consolas, 'Courier New', monospace",
  jetbrains: "'JetBrains Mono', Consolas, 'Courier New', monospace",
  system: "Consolas, 'Courier New', monospace",
};

export const state = {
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
  outlineLockedByClick: false,
  allCodeSelectedMode: '',
  ignoreNextSelectionChange: false,
  reqSeq: {
    openFile: 0,
    compare: 0,
    openDir: 0,
    loadAllQuick: 0,
    sideFilter: 0,
  },
};

export function escapeText(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function isFile1CCode(fileObj) {
  if (!fileObj) return true;
  if (typeof fileObj.is1CCode === 'boolean') return fileObj.is1CCode;
  return /\.(bsl|os)$/i.test(fileObj.fileName || fileObj.filePath || '');
}

export function formatRangeDiffText(stat) {
  if (!stat) return '';
  const parts = [];
  if (stat.add > 0) parts.push(`+${stat.add}`);
  if (stat.mod > 0) parts.push(`~${stat.mod}`);
  if (stat.del > 0) parts.push(`-${stat.del}`);
  return parts.join(' ');
}

export function resolveEffectiveTheme() {
  if (state.prefs.theme === 'auto') {
    return state.hostTheme === 'dark' ? 'dark' : 'configurator';
  }
  return state.prefs.theme === 'dark' ? 'dark' : 'configurator';
}

export function recordFileStatuses(list) {
  if (!Array.isArray(list)) return;
  for (const item of list) {
    if (item && item.path && item.changeStatus) {
      state.fileStatuses.set(item.path.toLowerCase(), item.changeStatus);
    }
  }
}

// Стабильная сортировка списка Модули: вызывается только при загрузке папки, смене фильтра или ручном обновлении
export function sortQuickFiles() {
  if (!Array.isArray(state.quickFiles) || state.quickFiles.length <= 1) return;
  state.quickFiles.sort((a, b) => {
    const la = a.path.toLowerCase();
    const lb = b.path.toLowerCase();
    const sa = state.highlightedFiles.has(la)
      ? 0
      : state.fileStatuses.get(la) && state.fileStatuses.get(la) !== 'none'
        ? 1
        : 2;
    const sb = state.highlightedFiles.has(lb)
      ? 0
      : state.fileStatuses.get(lb) && state.fileStatuses.get(lb) !== 'none'
        ? 1
        : 2;
    if (sa !== sb) return sa - sb;
    return (a.relPath || a.name || '').localeCompare(b.relPath || b.name || '', 'ru');
  });
}

export function releaseOutlineLock() {
  state.outlineLockedByClick = false;
}
