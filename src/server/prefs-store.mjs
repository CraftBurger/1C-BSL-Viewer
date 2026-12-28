// Хранилище настроек prefs.json, привязок эталонов diff-bases.json и LRU-кеш снимков сессии.

import fs from 'node:fs';
import path from 'node:path';

const fsp = fs.promises;

const MAX_SESSION_SNAPSHOT_FILES = 50;
const MAX_SESSION_SNAPSHOT_BYTES = 30 * 1024 * 1024;

const ALLOWED_THEMES = new Set(['auto', 'configurator', 'dark']);
const ALLOWED_FONTS = new Set(['consolas', 'courier', 'cascadia', 'jetbrains', 'system']);
const ALLOWED_COMPARE_LAYOUTS = new Set(['inline', 'side', 'orig']);

export const DEFAULT_PREFS = Object.freeze({
  theme: 'configurator',
  highlightQueries: true,
  fontFamily: 'consolas',
  fontSize: 13,
  lineHeight: 1.25,
  foldCommentsOnOpen: true,
  showDiff: true,
  diffBaseDir: 'auto',
  compareLayout: 'inline',
  wordWrap: false,
  bslOnly: true,
  sidebarWidth: 260,
  rootDir: '',
  lastDir: '',
  lastFile: '',
});

// Валидирует и приводит объект настроек к допустимым типам и диапазонам
export function sanitizePrefs(raw, base = DEFAULT_PREFS) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const next = { ...DEFAULT_PREFS, ...base };

  if (typeof src.theme === 'string' && ALLOWED_THEMES.has(src.theme)) {
    next.theme = src.theme;
  }
  if (typeof src.fontFamily === 'string' && ALLOWED_FONTS.has(src.fontFamily)) {
    next.fontFamily = src.fontFamily;
  }
  if (src.fontSize !== undefined && Number.isFinite(Number(src.fontSize))) {
    next.fontSize = Math.max(10, Math.min(22, Math.round(Number(src.fontSize))));
  }
  if (src.lineHeight !== undefined && Number.isFinite(Number(src.lineHeight))) {
    const lh = Number(src.lineHeight);
    if (lh >= 1.0 && lh <= 2.2) {
      next.lineHeight = Math.round(lh * 100) / 100;
    }
  }
  if (src.sidebarWidth !== undefined && Number.isFinite(Number(src.sidebarWidth))) {
    next.sidebarWidth = Math.max(160, Math.min(720, Math.round(Number(src.sidebarWidth))));
  }
  if (typeof src.compareLayout === 'string' && ALLOWED_COMPARE_LAYOUTS.has(src.compareLayout)) {
    next.compareLayout = src.compareLayout;
  }
  if (typeof src.diffBaseDir === 'string') {
    const trimmed = src.diffBaseDir.trim();
    next.diffBaseDir = trimmed || 'auto';
  }
  for (const flag of ['highlightQueries', 'foldCommentsOnOpen', 'showDiff', 'wordWrap', 'bslOnly']) {
    if (typeof src[flag] === 'boolean') {
      next[flag] = src[flag];
    }
  }
  for (const pathField of ['rootDir', 'lastDir', 'lastFile']) {
    if (typeof src[pathField] === 'string') {
      next[pathField] = src[pathField].trim();
    }
  }
  return next;
}

// Атомарная асинхронная запись файла через временный файл в том же каталоге + rename
export async function writeFileAtomic(targetPath, content) {
  const dir = path.dirname(targetPath);
  await fsp.mkdir(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    await fsp.writeFile(tmpPath, content, 'utf8');
    await fsp.rename(tmpPath, targetPath);
  } catch (err) {
    try {
      await fsp.unlink(tmpPath);
    } catch {
      // Игнорируем ошибку удаления временного файла
    }
    throw err;
  }
}

export function createPrefsStore(dataDir) {
  const prefsFile = path.join(dataDir, 'prefs.json');
  const diffBasesFile = path.join(dataDir, 'diff-bases.json');

  // LRU-кеш снимков содержимого файлов в рамках сессии
  const sessionSnapshots = new Map();
  let sessionSnapshotsTotalBytes = 0;

  // Привязки эталонных каталогов и явных файлов (синхронизируются с diff-bases.json)
  const dirBaseDirsMap = new Map();
  const fileBasePathMap = new Map();
  let diffBasesMtimeMs = -1;

  function getSessionSnapshot(key) {
    if (!sessionSnapshots.has(key)) return undefined;
    const entry = sessionSnapshots.get(key);
    sessionSnapshots.delete(key);
    sessionSnapshots.set(key, entry);
    return entry.text;
  }

  function setSessionSnapshot(key, text) {
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > MAX_SESSION_SNAPSHOT_BYTES) return;
    if (sessionSnapshots.has(key)) {
      const prev = sessionSnapshots.get(key);
      sessionSnapshotsTotalBytes -= prev.bytes;
      sessionSnapshots.delete(key);
    }
    while (
      sessionSnapshots.size >= MAX_SESSION_SNAPSHOT_FILES ||
      sessionSnapshotsTotalBytes + bytes > MAX_SESSION_SNAPSHOT_BYTES
    ) {
      const oldestKey = sessionSnapshots.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = sessionSnapshots.get(oldestKey);
      sessionSnapshotsTotalBytes -= oldest.bytes;
      sessionSnapshots.delete(oldestKey);
    }
    sessionSnapshots.set(key, { text, bytes });
    sessionSnapshotsTotalBytes += bytes;
  }

  async function loadPrefs() {
    try {
      const text = await fsp.readFile(prefsFile, 'utf8');
      const raw = JSON.parse(text);
      return sanitizePrefs(raw, DEFAULT_PREFS);
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  async function savePrefs(patch) {
    const current = await loadPrefs();
    const next = sanitizePrefs(patch, current);
    if (JSON.stringify(next) === JSON.stringify(current)) {
      return current;
    }
    try {
      await writeFileAtomic(prefsFile, JSON.stringify(next, null, 2));
    } catch {
      // Ошибка сохранения настроек не должна ломать просмотр
    }
    return next;
  }

  async function syncDiffBasesFromDisk() {
    try {
      const stat = await fsp.stat(diffBasesFile);
      if (stat.mtimeMs === diffBasesMtimeMs) return;
      const raw = JSON.parse(await fsp.readFile(diffBasesFile, 'utf8'));
      dirBaseDirsMap.clear();
      fileBasePathMap.clear();
      if (raw && typeof raw.dirs === 'object' && raw.dirs) {
        for (const [k, list] of Object.entries(raw.dirs)) {
          if (Array.isArray(list) && list.length > 0) {
            dirBaseDirsMap.set(k.toLowerCase(), list.filter((x) => typeof x === 'string' && x.trim()));
          }
        }
      }
      if (raw && typeof raw.files === 'object' && raw.files) {
        for (const [k, v] of Object.entries(raw.files)) {
          if (typeof v === 'string' && v.trim()) {
            fileBasePathMap.set(k.toLowerCase(), v);
          }
        }
      }
      diffBasesMtimeMs = stat.mtimeMs;
    } catch {
      // Файл еще не создан или недоступен - оставляем текущие привязки в памяти
    }
  }

  async function saveDiffBasesToDisk() {
    try {
      const dirEntries = Array.from(dirBaseDirsMap.entries()).slice(-100);
      const fileEntries = Array.from(fileBasePathMap.entries()).slice(-300);
      const data = {
        dirs: Object.fromEntries(dirEntries),
        files: Object.fromEntries(fileEntries),
      };
      await writeFileAtomic(diffBasesFile, JSON.stringify(data, null, 2));
      const st = await fsp.stat(diffBasesFile);
      diffBasesMtimeMs = st.mtimeMs;
    } catch {
      // Ошибка записи кеша эталонов не должна ломать просмотр
    }
  }

  async function clearDiffBases() {
    dirBaseDirsMap.clear();
    fileBasePathMap.clear();
    try {
      await writeFileAtomic(diffBasesFile, JSON.stringify({ dirs: {}, files: {} }, null, 2));
      const st = await fsp.stat(diffBasesFile);
      diffBasesMtimeMs = st.mtimeMs;
    } catch {
      // Игнорируем ошибку сброса кеша эталонов
    }
  }

  function setDirBaseDirs(dirPath, baseDirs) {
    dirBaseDirsMap.set(path.resolve(dirPath).toLowerCase(), baseDirs.map((d) => path.resolve(d)));
  }

  function setFileBasePath(filePath, basePath) {
    const key = path.resolve(filePath).toLowerCase();
    if (!basePath) {
      fileBasePathMap.delete(key);
    } else {
      fileBasePathMap.set(key, path.resolve(basePath));
    }
  }

  function getFileBasePath(lowPath) {
    return fileBasePathMap.get(lowPath) || '';
  }

  function getDirBaseDirsEntries() {
    return Array.from(dirBaseDirsMap.entries());
  }

  return {
    prefsFile,
    diffBasesFile,
    loadPrefs,
    savePrefs,
    syncDiffBasesFromDisk,
    saveDiffBasesToDisk,
    clearDiffBases,
    setDirBaseDirs,
    setFileBasePath,
    getFileBasePath,
    getDirBaseDirsEntries,
    getSessionSnapshot,
    setSessionSnapshot,
  };
}
