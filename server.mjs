import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Разбор аргументов командной строки
function parseArgs(argv) {
  const res = {
    root: process.env.BSL_VIEWER_ROOT || '',
    dataDir: path.join(__dirname, '.data'),
    htmlPath: path.join(__dirname, 'dist', 'app.html'),
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && argv[i + 1]) res.root = argv[++i];
    else if (argv[i] === '--data-dir' && argv[i + 1]) res.dataDir = argv[++i];
    else if (argv[i] === '--html' && argv[i + 1]) res.htmlPath = argv[++i];
  }
  return res;
}

const CONFIG = parseArgs(process.argv.slice(2));
const APP_URI = 'ui://bsl-viewer/app.html';
const PREFS_FILE = path.join(CONFIG.dataDir, 'prefs.json');
const DIFF_BASES_FILE = path.join(CONFIG.dataDir, 'diff-bases.json');

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.vscode',
  '.idea',
  '__pycache__',
  'dist',
]);

// Скрытые проектные каталоги, которые показываются во вкладке Папка
const VISIBLE_DOT_DIRS = new Set(['.claude', '.agents', '.gemini']);

// Допустимые текстовые расширения для чтения и сравнения (бинарные и системные файлы отклоняются)
const ALLOWED_TEXT_EXTS = new Set(['.bsl', '.os', '.xml', '.md', '.txt', '.json']);
const CODE_1C_EXTS = new Set(['.bsl', '.os']);

// Ограничения серверных кешей в памяти
const MAX_SESSION_SNAPSHOT_FILES = 50;
const MAX_SESSION_SNAPSHOT_BYTES = 30 * 1024 * 1024;
const MAX_GIT_CACHE_ENTRIES = 500;

const ALLOWED_THEMES = new Set(['auto', 'configurator', 'dark']);
const ALLOWED_FONTS = new Set(['consolas', 'courier', 'cascadia', 'jetbrains', 'system']);
const ALLOWED_COMPARE_LAYOUTS = new Set(['inline', 'side', 'orig']);

// Технические префиксы, которые не считаются ключами задач Jira (UTF-8, WIN-64, ISO-8859, API-2 и т. д.)
const TECH_PREFIXES = new Set([
  'UTF', 'WIN', 'ISO', 'API', 'HTTP', 'HTTPS', 'SQL', 'XML', 'JSON', 'HTML', 'CSS',
  'XDTO', 'WS', 'BSL', 'EDT', 'GIT', 'MCP', 'SDK', 'CLI', 'TCP', 'UDP', 'TLS', 'SSL',
  'SHA', 'MD', 'CP', 'KOI', 'DOS', 'MAC', 'ARM', 'X86', 'AMD', 'CPU', 'GPU', 'RAM',
  'RFC', 'ANSI', 'ASCII', 'OEM', 'BOM', 'CRLF', 'LF', 'PDF', 'PNG', 'JPG', 'SVG',
]);

// Проверяет, является ли имя папки кодом задачи/эпика (например, PROJ-123, CRMDK-10901)
export function isTaskFolderName(name) {
  if (typeof name !== 'string' || !name) return false;
  const m = name.match(/^([A-ZА-Я]{2,16})-(\d+)(?:$|[^0-9])/);
  if (!m) return false;
  if (TECH_PREFIXES.has(m[1])) return false;
  return true;
}

export function isAllowedTextFile(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) return false;
  const ext = path.extname(filePath).toLowerCase();
  return Boolean(ext && ALLOWED_TEXT_EXTS.has(ext));
}

export function is1CCodeFile(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  return CODE_1C_EXTS.has(ext);
}

// Единая нормализация переводов строк (\r\n и одиночный \r -> \n) для консистентного diff и статусов
export function normalizeLineEndings(text) {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

// Канонизирует путь с учетом реального регистра файловой системы (критично для Git на Windows)
export function canonicalizePath(inputPath) {
  const resolved = path.resolve(inputPath);
  try {
    return typeof fs.realpathSync.native === 'function'
      ? fs.realpathSync.native(resolved)
      : fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

// Атомарная запись файла через временный файл в том же каталоге + rename
function writeFileAtomicSync(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Игнорируем ошибку удаления временного файла
    }
    throw err;
  }
}

const DEFAULT_PREFS = Object.freeze({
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
    next.sidebarWidth = Math.max(180, Math.min(720, Math.round(Number(src.sidebarWidth))));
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

function loadPrefs() {
  try {
    if (fs.existsSync(PREFS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8'));
      return sanitizePrefs(raw, DEFAULT_PREFS);
    }
  } catch {
    // Используем настройки по умолчанию при ошибке чтения
  }
  return { ...DEFAULT_PREFS };
}

function savePrefs(patch) {
  const current = loadPrefs();
  const next = sanitizePrefs(patch, current);
  if (JSON.stringify(next) === JSON.stringify(current)) {
    return current;
  }
  try {
    writeFileAtomicSync(PREFS_FILE, JSON.stringify(next, null, 2));
  } catch {
    // Ошибка сохранения настроек не должна ломать просмотр
  }
  return next;
}

const CONFIG_SUBDIRS = [
  'DataProcessors',
  'CommonModules',
  'Catalogs',
  'Documents',
  'InformationRegisters',
  'Reports',
  'AccumulationRegisters',
  'ChartsOfCharacteristicTypes',
  'Enums',
  'AccountingRegisters',
  'CalculationRegisters',
  'ChartsOfAccounts',
  'HTTPServices',
  'WebServices',
  'ScheduledJobs',
  'EventSubscriptions',
  'CommonForms',
  'CommonCommands',
  'BusinessProcesses',
  'Tasks',
  'ExchangePlans',
  'Constants',
  'DocumentJournals',
];

// Распознает корень конфигурации 1С (XML-выгрузка или проект 1C:EDT) внутри заданного каталога
export function detectConfigRoot(dirPath) {
  if (!dirPath) return null;
  const resolved = path.resolve(dirPath);
  const candidates = [
    {
      marker: path.join(resolved, 'src', 'cf', 'src', 'Configuration', 'Configuration.mdo'),
      configRoot: path.join(resolved, 'src', 'cf', 'src'),
      format: 'edt',
      labelSuffix: 'src/cf/src',
    },
    {
      marker: path.join(resolved, 'src', 'cf', 'Configuration.xml'),
      configRoot: path.join(resolved, 'src', 'cf'),
      format: 'xml',
      labelSuffix: 'src/cf',
    },
    {
      marker: path.join(resolved, 'src', 'Configuration', 'Configuration.mdo'),
      configRoot: path.join(resolved, 'src'),
      format: 'edt',
      labelSuffix: 'src (EDT)',
    },
    {
      marker: path.join(resolved, 'Configuration', 'Configuration.mdo'),
      configRoot: resolved,
      format: 'edt',
      labelSuffix: '',
    },
    {
      marker: path.join(resolved, 'Configuration.xml'),
      configRoot: resolved,
      format: 'xml',
      labelSuffix: '',
    },
  ];

  for (const c of candidates) {
    if (fs.existsSync(c.marker)) {
      return { configRoot: c.configRoot, format: c.format, labelSuffix: c.labelSuffix };
    }
  }
  // Запасной вариант: каталог src/cf без Configuration.xml, но с каталогами метаданных
  const srcCf = path.join(resolved, 'src', 'cf');
  if (fs.existsSync(srcCf)) {
    try {
      if (fs.statSync(srcCf).isDirectory()) {
        return { configRoot: srcCf, format: 'xml', labelSuffix: 'src/cf' };
      }
    } catch {
      // Игнорируем недоступный каталог
    }
  }
  return null;
}

// Проверяет, находится ли файл внутри любого проекта конфигурации 1С (XML или 1C:EDT)
export function isInsideConfigOrEdtProject(filePath) {
  if (!filePath) return false;
  let cur = path.resolve(filePath);
  try {
    if (fs.existsSync(cur) && fs.statSync(cur).isFile()) cur = path.dirname(cur);
  } catch {
    cur = path.dirname(cur);
  }
  while (true) {
    if (
      fs.existsSync(path.join(cur, 'Configuration.xml')) ||
      fs.existsSync(path.join(cur, 'Configuration', 'Configuration.mdo'))
    ) {
      return true;
    }
    const parent = path.dirname(cur);
    if (parent === cur) return false;
    cur = parent;
  }
}

function isUsableWorkspaceDir(dirPath) {
  if (!dirPath) return false;
  const resolved = path.resolve(dirPath);
  if (!fs.existsSync(resolved)) return false;
  const low = resolved.toLowerCase();
  if (low === __dirname.toLowerCase()) return false;
  if (low === os.homedir().toLowerCase()) return false;
  if (
    low.includes('\\windows\\') ||
    low.endsWith('\\windows') ||
    low.includes('\\program files') ||
    low.includes('\\appdata\\local\\programs') ||
    low === '/usr' ||
    low === '/bin' ||
    low === '/'
  ) {
    return false;
  }
  return true;
}

export function inferWorkspaceRootFromPath(inputPath) {
  if (!inputPath || !fs.existsSync(inputPath)) return '';
  let cur = path.resolve(inputPath);
  try {
    if (fs.statSync(cur).isFile()) cur = path.dirname(cur);
  } catch {
    return '';
  }

  // Строим цепочку предков от корня диска вниз до текущего каталога
  const chain = [];
  let p = cur;
  while (true) {
    chain.unshift(p);
    const parent = path.dirname(p);
    if (parent === p) break;
    p = parent;
  }

  // 1. Самая верхняя папка формата эпика/задачи (KEY-1234) -> ее родитель является корнем рабочего пространства
  for (let i = 1; i < chain.length; i++) {
    const base = path.basename(chain[i]);
    if (isTaskFolderName(base)) {
      const wsRoot = chain[i - 1];
      if (isUsableWorkspaceDir(wsRoot)) return wsRoot;
      return chain[i];
    }
  }

  // 2. Если в пути есть выгрузка конфигурации 1С (XML или 1C:EDT)
  for (let i = 1; i < chain.length; i++) {
    const dir = chain[i];
    if (detectConfigRoot(dir)) {
      const parent = chain[i - 1];
      const grandParent = i >= 2 ? chain[i - 2] : parent;
      if (grandParent !== parent && isUsableWorkspaceDir(parent)) {
        return parent;
      }
      return dir;
    }
  }

  // 3. Иначе поднимаемся выше служебных подпапок метаданных 1С
  for (let i = chain.length - 1; i >= 1; i--) {
    const base = path.basename(chain[i]);
    const baseLow = base.toLowerCase();
    if (
      baseLow === 'ext' ||
      baseLow === 'form' ||
      baseLow === 'forms' ||
      baseLow === 'commands' ||
      baseLow === 'code' ||
      baseLow === 'inserts' ||
      baseLow === 'configuration' ||
      META_DIR_MAP[base]
    ) {
      cur = chain[i - 1];
    }
  }
  return cur;
}

export function resolveRootDir(prefs, hintPath = '') {
  if (CONFIG.root && fs.existsSync(CONFIG.root)) {
    return path.resolve(CONFIG.root);
  }
  if (prefs?.rootDir && fs.existsSync(prefs.rootDir)) {
    return path.resolve(prefs.rootDir);
  }
  // При передаче существующего hintPath вычисляем корень от него с приоритетом над process.cwd()
  if (hintPath && fs.existsSync(hintPath)) {
    const inferredHint = inferWorkspaceRootFromPath(hintPath);
    if (inferredHint && fs.existsSync(inferredHint)) {
      return inferredHint;
    }
  }
  const cwd = process.cwd();
  if (isUsableWorkspaceDir(cwd)) {
    return path.resolve(cwd);
  }
  const inferredLast = inferWorkspaceRootFromPath(prefs?.lastDir || prefs?.lastFile || '');
  if (inferredLast && fs.existsSync(inferredLast)) {
    return inferredLast;
  }
  return os.homedir();
}

function appendConfigSubdirs(configItems, baseDir) {
  for (const sub of CONFIG_SUBDIRS) {
    const sp = path.join(baseDir, sub);
    if (fs.existsSync(sp)) {
      configItems.push({ label: sub, path: sp, group: 'config', level: 1 });
    }
  }
}

// Кеш иерархии папок (5 сек), чтобы не пересканировать корень рабочего пространства при каждом клике по модулю
const folderHierarchyCache = new Map();
const FOLDER_CACHE_TTL_MS = 5000;

// Возвращает единый иерархический список папок (эпики + их подзадачи, выгрузки конфигурации 1С/EDT, остальные папки)
function getFolderHierarchy(rootDirInput) {
  const rootDir = path.resolve(rootDirInput || resolveRootDir(loadPrefs()));
  const cacheKey = rootDir.toLowerCase();
  const cached = folderHierarchyCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < FOLDER_CACHE_TTL_MS) {
    return cached.items;
  }
  const epics = [];
  const configItems = [];
  const otherDirs = [];

  if (fs.existsSync(rootDir)) {
    // Если сам корень является репозиторием конфигурации 1С или проектом 1C:EDT
    const rootCfg = detectConfigRoot(rootDir);
    if (rootCfg) {
      const lbl = rootCfg.labelSuffix
        ? `${path.basename(rootDir)} / ${rootCfg.labelSuffix}`
        : path.basename(rootDir);
      configItems.push({
        label: lbl,
        path: rootCfg.configRoot,
        group: 'config',
        level: 0,
      });
      appendConfigSubdirs(configItems, rootCfg.configRoot);
    }

    let entries = [];
    try {
      entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
      entries = [];
    }

    const epicDirs = [];
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('.') || SKIP_DIRS.has(ent.name)) continue;
      const fullPath = path.join(rootDir, ent.name);
      if (isTaskFolderName(ent.name)) {
        epicDirs.push({ name: ent.name, path: fullPath });
      } else {
        const subCfg = detectConfigRoot(fullPath);
        if (subCfg) {
          const lbl = subCfg.labelSuffix ? `${ent.name} / ${subCfg.labelSuffix}` : ent.name;
          configItems.push({ label: lbl, path: subCfg.configRoot, group: 'config', level: 0 });
          appendConfigSubdirs(configItems, subCfg.configRoot);
        } else {
          otherDirs.push({ label: ent.name, path: fullPath, group: 'other', level: 0 });
        }
      }
    }

    epicDirs.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    for (const ep of epicDirs) {
      epics.push({ label: ep.name, path: ep.path, group: 'epics', level: 0 });
      const children = getChildFolders(ep.path);
      for (const ch of children) {
        epics.push({ label: ch.label, path: ch.path, group: 'epics', level: 1 });
      }
    }
  }

  otherDirs.sort((a, b) => a.label.localeCompare(b.label, 'ru'));

  const items = [
    ...epics,
    ...configItems,
    ...otherDirs,
    { label: `Корень (${path.basename(rootDir) || rootDir})`, path: rootDir, group: 'root', level: 0 },
  ];
  folderHierarchyCache.set(cacheKey, { ts: Date.now(), items });
  return items;
}

// Возвращает список дочерних папок первого уровня для выбранного корня/эпика
function getChildFolders(parentDir) {
  const resolved = path.resolve(parentDir || resolveRootDir(loadPrefs()));
  const folders = [];
  try {
    const entries = fs.readdirSync(resolved, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('.') || SKIP_DIRS.has(ent.name)) continue;
      folders.push({
        label: ent.name,
        path: path.join(resolved, ent.name),
      });
    }
  } catch {
    return [];
  }
  folders.sort((a, b) => a.label.localeCompare(b.label, 'ru'));
  return folders;
}

// Определяет наиболее точный пункт в иерархическом списке папок для текущего пути
function matchSelectedFolder(currentDir, folders) {
  const normCur = path.resolve(currentDir || resolveRootDir(loadPrefs())).toLowerCase();
  let best = '';
  let bestLen = -1;
  for (const item of folders) {
    const normP = path.resolve(item.path).toLowerCase();
    if (normCur === normP || normCur.startsWith(normP + path.sep)) {
      if (normP.length > bestLen) {
        best = item.path;
        bestLen = normP.length;
      }
    }
  }
  return best;
}

const META_DIR_MAP = {
  DataProcessors: 'Обработка',
  Catalogs: 'Справочник',
  Documents: 'Документ',
  CommonModules: 'ОбщийМодуль',
  InformationRegisters: 'РегистрСведений',
  AccumulationRegisters: 'РегистрНакопления',
  AccountingRegisters: 'РегистрБухгалтерии',
  CalculationRegisters: 'РегистрРасчета',
  Reports: 'Отчет',
  ChartsOfCharacteristicTypes: 'ПланВидовХарактеристик',
  ChartsOfAccounts: 'ПланСчетов',
  BusinessProcesses: 'БизнесПроцесс',
  Tasks: 'Задача',
  ExchangePlans: 'ПланОбмена',
  Constants: 'Константа',
  HTTPServices: 'HTTPСервис',
  WebServices: 'WebСервис',
  CommonForms: 'ОбщаяФорма',
  CommonCommands: 'ОбщаяКоманда',
  ExternalDataProcessors: 'ВнешняяОбработка',
  ExternalReports: 'ВнешнийОтчет',
};

const MODULE_NAME_MAP = {
  'objectmodule.bsl': 'Модуль объекта',
  'managermodule.bsl': 'Модуль менеджера',
  'recordsetmodule.bsl': 'Модуль набора записей',
  'valuemanagermodule.bsl': 'Модуль менеджера значения',
  'commandmodule.bsl': 'Модуль команды',
  'managedapplicationmodule.bsl': 'Модуль управляемого приложения',
  'ordinaryapplicationmodule.bsl': 'Модуль обычного приложения',
  'externalconnectionmodule.bsl': 'Модуль внешнего соединения',
  'sessionmodule.bsl': 'Модуль сеанса',
};

// Преобразует путь выгрузки 1С в привычное представление Конфигуратора (Модуль объекта, Модуль формы и т. д.)
function describe1CModule(filePath) {
  const norm = path.resolve(filePath);
  const parts = norm.split(/[\\/]+/);
  const baseName = parts[parts.length - 1] || '';
  const lowBase = baseName.toLowerCase();

  let objectTitle = '';
  let moduleTitle = '';
  let isCommonModule = false;

  // Ищем стандартный каталог метаданных в пути
  for (let i = 0; i < parts.length - 1; i++) {
    const ruKind = META_DIR_MAP[parts[i]];
    if (ruKind && parts[i + 1] && parts[i + 1] !== 'Ext') {
      objectTitle = `${ruKind}.${parts[i + 1]}`;
      // Проверяем, не форма ли это: .../<Obj>/Forms/<FormName>/Ext/Form/Module.bsl
      const formsIdx = parts.indexOf('Forms', i + 2);
      const cmdsIdx = parts.indexOf('Commands', i + 2);
      if (formsIdx !== -1 && parts[formsIdx + 1] && lowBase === 'module.bsl') {
        moduleTitle = `Модуль формы (${parts[formsIdx + 1]})`;
      } else if (cmdsIdx !== -1 && parts[cmdsIdx + 1] && lowBase === 'commandmodule.bsl') {
        moduleTitle = `Модуль команды (${parts[cmdsIdx + 1]})`;
      } else if (parts[i] === 'CommonModules' && lowBase === 'module.bsl') {
        isCommonModule = true;
        moduleTitle = 'Общий модуль';
      } else if (parts[i] === 'CommonForms' && lowBase === 'module.bsl') {
        moduleTitle = 'Модуль формы';
      } else if (parts[i] === 'CommonCommands') {
        moduleTitle = 'Модуль команды';
      } else if (MODULE_NAME_MAP[lowBase]) {
        moduleTitle = MODULE_NAME_MAP[lowBase];
      } else if (lowBase === 'module.bsl') {
        moduleTitle = 'Модуль';
      }
      break;
    }
  }

  if (!moduleTitle) {
    if (MODULE_NAME_MAP[lowBase]) {
      moduleTitle = MODULE_NAME_MAP[lowBase];
      if (!objectTitle && ROOT_CONFIG_MODULES.has(lowBase)) {
        objectTitle = 'Конфигурация';
      }
    } else if (
      lowBase === 'module.bsl' &&
      parts.length >= 4 &&
      parts[parts.length - 2].toLowerCase() === 'form' &&
      parts[parts.length - 3].toLowerCase() === 'ext'
    ) {
      moduleTitle = `Модуль формы (${parts[parts.length - 4]})`;
    } else {
      moduleTitle = baseName;
    }
  }

  const displayTitle = objectTitle
    ? isCommonModule || !moduleTitle
      ? objectTitle
      : `${objectTitle} - ${moduleTitle}`
    : moduleTitle;
  return {
    objectTitle,
    moduleTitle,
    displayTitle,
  };
}

// Ограниченный LRU-кеш снимков содержимого файлов в рамках сессии (лимит по числу и общему объему)
const sessionSnapshots = new Map();
let sessionSnapshotsTotalBytes = 0;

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

function setBoundedMap(map, key, value, maxSize = MAX_GIT_CACHE_ENTRIES) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, value);
}

// Зарегистрированные из чата базовые каталоги (dir -> string[]) и явные эталоны файлов (file -> basePath)
const dirBaseDirsMap = new Map();
const fileBasePathMap = new Map();
let diffBasesMtimeMs = -1;

// Синхронизирует сохраненные базовые каталоги diff с диска (переживает перезапуск MCP-сервера и другие окна чата)
function syncDiffBasesFromDisk() {
  try {
    if (!fs.existsSync(DIFF_BASES_FILE)) return;
    const stat = fs.statSync(DIFF_BASES_FILE);
    if (stat.mtimeMs === diffBasesMtimeMs) return;
    const raw = JSON.parse(fs.readFileSync(DIFF_BASES_FILE, 'utf8'));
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
    // Игнорируем ошибку чтения кеша эталонов
  }
}

function saveDiffBasesToDisk() {
  try {
    // Ограничиваем размер истории (последние 100 каталогов и 300 файлов)
    const dirEntries = Array.from(dirBaseDirsMap.entries()).slice(-100);
    const fileEntries = Array.from(fileBasePathMap.entries()).slice(-300);
    const data = {
      dirs: Object.fromEntries(dirEntries),
      files: Object.fromEntries(fileEntries),
    };
    writeFileAtomicSync(DIFF_BASES_FILE, JSON.stringify(data, null, 2));
    diffBasesMtimeMs = fs.statSync(DIFF_BASES_FILE).mtimeMs;
  } catch {
    // Ошибка записи кеша эталонов не должна ломать просмотр
  }
}

function clearDiffBases() {
  dirBaseDirsMap.clear();
  fileBasePathMap.clear();
  try {
    writeFileAtomicSync(DIFF_BASES_FILE, JSON.stringify({ dirs: {}, files: {} }, null, 2));
    diffBasesMtimeMs = fs.statSync(DIFF_BASES_FILE).mtimeMs;
  } catch {
    // Игнорируем ошибку сброса кеша эталонов
  }
}

syncDiffBasesFromDisk();

const EXTRA_1C_META_DIRS = new Set([
  'Subsystems',
  'DefinedTypes',
  'SessionParameters',
  'ScheduledJobs',
  'EventSubscriptions',
  'FunctionalOptions',
  'Roles',
  'FilterCriteria',
  'Enums',
  'DocumentJournals',
  'CommonAttributes',
  'SettingsStorages',
  'CommandGroups',
  'XDTOPackages',
  'WSReferences',
  'IntegrationServices',
]);

const ROOT_CONFIG_MODULES = new Set([
  'sessionmodule.bsl',
  'managedapplicationmodule.bsl',
  'ordinaryapplicationmodule.bsl',
  'externalconnectionmodule.bsl',
]);

// Преобразует относительный путь модуля 1С между форматами XML-выгрузки Конфигуратора (Ext/) и 1C:EDT
export function buildMetaRelVariants(metaRel) {
  if (!metaRel) return [];
  const norm = metaRel.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = norm.split('/');
  const variants = new Set([norm]);

  // Корневые модули конфигурации: Ext/SessionModule.bsl <-> Configuration/SessionModule.bsl
  if (parts.length === 2 && ROOT_CONFIG_MODULES.has(parts[1].toLowerCase())) {
    if (parts[0].toLowerCase() === 'ext') {
      variants.add(`Configuration/${parts[1]}`);
    } else if (parts[0].toLowerCase() === 'configuration') {
      variants.add(`Ext/${parts[1]}`);
    }
    return Array.from(variants).map((v) => v.split('/').join(path.sep));
  }

  // Общие формы: CommonForms/<Форма>/Ext/Form/Module.bsl <-> CommonForms/<Форма>/Module.bsl
  if (parts[0] === 'CommonForms' && parts.length >= 3) {
    const formName = parts[1];
    const file = parts[parts.length - 1];
    variants.add(`CommonForms/${formName}/Ext/Form/${file}`);
    variants.add(`CommonForms/${formName}/${file}`);
    return Array.from(variants).map((v) => v.split('/').join(path.sep));
  }

  // Общие команды: CommonCommands/<Команда>/Ext/CommandModule.bsl <-> CommonCommands/<Команда>/CommandModule.bsl
  if (parts[0] === 'CommonCommands' && parts.length >= 3) {
    const cmdName = parts[1];
    const file = parts[parts.length - 1];
    variants.add(`CommonCommands/${cmdName}/Ext/${file}`);
    variants.add(`CommonCommands/${cmdName}/${file}`);
    return Array.from(variants).map((v) => v.split('/').join(path.sep));
  }

  // Формы объектов: <Тип>/<Объект>/Forms/<Форма>/Ext/Form/Module.bsl <-> <Тип>/<Объект>/Forms/<Форма>/Module.bsl
  const formsIdx = parts.indexOf('Forms');
  if (formsIdx >= 2 && parts[formsIdx + 1]) {
    const prefix = parts.slice(0, formsIdx + 2).join('/');
    const file = parts[parts.length - 1];
    variants.add(`${prefix}/Ext/Form/${file}`);
    variants.add(`${prefix}/${file}`);
    return Array.from(variants).map((v) => v.split('/').join(path.sep));
  }

  // Команды объектов: <Тип>/<Объект>/Commands/<Команда>/Ext/CommandModule.bsl <-> .../CommandModule.bsl
  const cmdsIdx = parts.indexOf('Commands');
  if (cmdsIdx >= 2 && parts[cmdsIdx + 1]) {
    const prefix = parts.slice(0, cmdsIdx + 2).join('/');
    const file = parts[parts.length - 1];
    variants.add(`${prefix}/Ext/${file}`);
    variants.add(`${prefix}/${file}`);
    return Array.from(variants).map((v) => v.split('/').join(path.sep));
  }

  // Обычные модули объектов и общие модули: <Тип>/<Объект>/Ext/<Модуль>.bsl <-> <Тип>/<Объект>/<Модуль>.bsl
  if (parts.length >= 3) {
    const prefix = `${parts[0]}/${parts[1]}`;
    const file = parts[parts.length - 1];
    variants.add(`${prefix}/Ext/${file}`);
    variants.add(`${prefix}/${file}`);
  }

  return Array.from(variants).map((v) => v.split('/').join(path.sep));
}

// Извлекает относительный путь внутри структуры метаданных 1С (включая корневые модули конфигурации)
export function extract1CMetaRelPath(resolvedPath) {
  const parts = resolvedPath.split(/[\\/]+/);
  for (let i = 0; i < parts.length - 1; i++) {
    if (META_DIR_MAP[parts[i]] || EXTRA_1C_META_DIRS.has(parts[i])) {
      return parts.slice(i).join(path.sep);
    }
  }
  const baseName = parts[parts.length - 1] || '';
  const parentName = parts.length >= 2 ? parts[parts.length - 2] : '';
  if (
    ROOT_CONFIG_MODULES.has(baseName.toLowerCase()) &&
    (parentName.toLowerCase() === 'ext' || parentName.toLowerCase() === 'configuration')
  ) {
    return path.join(parentName, baseName);
  }
  return '';
}

function formatBaseLabel(basePath, baseDirUsed = '') {
  if (baseDirUsed) {
    const clean = path.resolve(baseDirUsed);
    const base = path.basename(clean);
    const parent = path.basename(path.dirname(clean));
    if (base.toLowerCase() === 'cf' && parent.toLowerCase() === 'src') {
      const repo = path.basename(path.dirname(path.dirname(clean)));
      return `${repo}/src/cf`;
    }
    if (base.toLowerCase() === 'src' && parent.toLowerCase() === 'cf') {
      const repo = path.basename(path.dirname(path.dirname(path.dirname(clean))));
      return `${repo}/src/cf/src`;
    }
    if (base.toLowerCase() === 'code' && parent) {
      return parent;
    }
    return base || clean;
  }
  const dir = path.dirname(path.resolve(basePath));
  return path.basename(dir) || path.basename(basePath);
}

// Возвращает список базовых эталонных файлов для сравнения в порядке приоритета
// (явный basePath -> ручной diffBaseDir -> baseDirs из чата -> автопоиск конфигурации)
export function resolveBaseFile(resolvedPath, prefs) {
  syncDiffBasesFromDisk();
  const prefBaseDir = typeof prefs?.diffBaseDir === 'string' ? prefs.diffBaseDir.trim() : 'auto';
  // В режиме "none" (Отключено) не возвращаем никакие внешние файловые эталоны, включая explicitBase
  if (prefBaseDir === 'none') {
    return {
      basePath: '',
      baseLabel: '',
      bases: [],
      hadBaseDirs: false,
    };
  }

  const lowPath = resolvedPath.toLowerCase();
  const bases = [];
  const seenBasePaths = new Set();
  const pushFoundBase = (fullCand, baseDirUsed = '') => {
    if (!fullCand) return;
    const norm = path.resolve(fullCand);
    const low = norm.toLowerCase();
    if (low === lowPath || seenBasePaths.has(low)) return;
    try {
      if (fs.existsSync(norm) && fs.statSync(norm).isFile()) {
        seenBasePaths.add(low);
        bases.push({
          id: `base:${norm}`,
          path: norm,
          label: formatBaseLabel(norm, baseDirUsed),
        });
      }
    } catch {
      // Игнорируем недоступные пути
    }
  };

  // 1. Явно заданный basePath для конкретного файла
  const explicitBase = fileBasePathMap.get(lowPath);
  if (explicitBase) {
    pushFoundBase(explicitBase);
  }

  const candidateDirs = [];
  const seenDirs = new Set();
  const pushBaseDir = (d, relRoot = '') => {
    if (!d) return;
    const norm = path.resolve(d);
    const low = norm.toLowerCase();
    if (seenDirs.has(low) || !fs.existsSync(norm)) return;
    seenDirs.add(low);
    candidateDirs.push({ dir: norm, relRoot });
  };

  // 2. Вручную выбранная пользователем базовая папка в Настройках
  if (prefBaseDir && prefBaseDir !== 'auto') {
    pushBaseDir(prefBaseDir);
  }

  // 3. Базовые каталоги, переданные из чата (baseDirs) для папки задачи (самая глубокая совпадающая папка первой)
  const matchedEntries = [];
  for (const [dirKey, baseList] of dirBaseDirsMap.entries()) {
    if (lowPath === dirKey || lowPath.startsWith(dirKey + path.sep)) {
      matchedEntries.push({ dirKey, baseList });
    }
  }
  matchedEntries.sort((a, b) => b.dirKey.length - a.dirKey.length);
  for (const entry of matchedEntries) {
    for (const bd of entry.baseList) {
      pushBaseDir(bd, entry.dirKey);
    }
  }

  // 4. Автопоиск выгрузки конфигурации 1С (XML / EDT) в рабочем пространстве (в режиме auto).
  // Если файл уже лежит внутри какого-либо проекта конфигурации или EDT (в том числе вне rootDir),
  // не подставляем чужие конфигурации и не выставляем ложный статус "Новый модуль".
  if (prefBaseDir === 'auto' || !prefBaseDir) {
    if (!isInsideConfigOrEdtProject(resolvedPath)) {
      const rootDir = resolveRootDir(prefs, resolvedPath);
      const folders = getFolderHierarchy(rootDir);
      const configFolders = folders.filter((f) => f.group === 'config' && f.level === 0);
      const isInsideAnyConfig = configFolders.some((f) => {
        const cfgLow = path.resolve(f.path).toLowerCase();
        return lowPath === cfgLow || lowPath.startsWith(cfgLow + path.sep);
      });
      if (!isInsideAnyConfig) {
        for (const f of configFolders) {
          pushBaseDir(f.path);
        }
      }
    }
  }

  const metaRel = extract1CMetaRelPath(resolvedPath);
  const metaVariants = buildMetaRelVariants(metaRel);
  let checkedExternalBaseDirs = 0;

  for (const cand of candidateDirs) {
    const candLow = cand.dir.toLowerCase();
    if (lowPath.startsWith(candLow + path.sep)) continue;
    checkedExternalBaseDirs++;

    const relCandidates = [];
    for (const mv of metaVariants) {
      relCandidates.push(mv);
      relCandidates.push(path.join('code', mv));
      relCandidates.push(path.join('src', mv));
      relCandidates.push(path.join('src', 'cf', mv));
      relCandidates.push(path.join('src', 'cf', 'src', mv));
    }
    if (cand.relRoot) {
      const fromDir = path.relative(cand.relRoot, resolvedPath);
      if (fromDir && !fromDir.startsWith('..')) {
        relCandidates.push(fromDir);
        const stripped = fromDir.replace(/^code[\\/]/i, '');
        if (stripped !== fromDir) relCandidates.push(stripped);
      }
    }

    for (const rel of relCandidates) {
      const fullCand = path.resolve(cand.dir, rel);
      const beforeCount = bases.length;
      pushFoundBase(fullCand, cand.dir);
      if (bases.length > beforeCount) break;
    }
  }

  return {
    basePath: bases[0]?.path || '',
    baseLabel: bases[0]?.label || '',
    bases,
    hadBaseDirs: bases.length > 0 || (checkedExternalBaseDirs > 0 && Boolean(metaRel)),
  };
}

function parseUnifiedDiffHunks(diffText) {
  const added = [];
  const modified = [];
  const deletedAfter = [];
  const lines = normalizeLineEndings(diffText).split('\n');
  const hunkRe = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

  for (const ln of lines) {
    const m = ln.match(hunkRe);
    if (!m) continue;
    const oldCount = m[2] === undefined ? 1 : Number(m[2]);
    const newStart = Number(m[3]);
    const newCount = m[4] === undefined ? 1 : Number(m[4]);

    if (oldCount === 0 && newCount > 0) {
      for (let i = 0; i < newCount; i++) added.push(newStart + i);
    } else if (oldCount > 0 && newCount > 0) {
      const common = Math.min(oldCount, newCount);
      for (let i = 0; i < common; i++) modified.push(newStart + i);
      for (let i = common; i < newCount; i++) added.push(newStart + i);
    } else if (oldCount > 0 && newCount === 0) {
      // newStart === 0 означает удаление строк перед 1-й строкой файла
      deletedAfter.push(Math.max(0, newStart));
    }
  }
  return { added, modified, deletedAfter };
}

// Максимальный размер файла для расчета diff и режима Сравнить (2 МБ)
const MAX_DIFF_SIZE_BYTES = 2 * 1024 * 1024;

// Кеш поиска корня Git-репозитория и результатов git diff / untracked по (mtime, size, HEAD/index/ref)
const gitRootCache = new Map();
const gitDiffCache = new Map();
const gitUntrackedCache = new Map();

function findGitRoot(filePath) {
  let cur = path.dirname(canonicalizePath(filePath));
  const visited = [];
  while (true) {
    const low = cur.toLowerCase();
    if (gitRootCache.has(low)) {
      const found = gitRootCache.get(low);
      for (const v of visited) setBoundedMap(gitRootCache, v, found);
      return found;
    }
    visited.push(low);
    if (fs.existsSync(path.join(cur, '.git'))) {
      const canonRoot = canonicalizePath(cur);
      for (const v of visited) setBoundedMap(gitRootCache, v, canonRoot);
      return canonRoot;
    }
    const parent = path.dirname(cur);
    if (parent === cur) {
      for (const v of visited) setBoundedMap(gitRootCache, v, '');
      return '';
    }
    cur = parent;
  }
}

// Разрешает реальный gitDir и commonDir (включая Git worktree и submodule, где .git - текстовый файл)
export function resolveGitDirs(gitRoot) {
  const dotGit = path.join(gitRoot, '.git');
  try {
    const st = fs.statSync(dotGit);
    if (st.isDirectory()) {
      return { gitDir: dotGit, commonDir: dotGit };
    }
    if (st.isFile()) {
      const content = fs.readFileSync(dotGit, 'utf8').trim();
      const m = content.match(/^gitdir:\s*(.+)$/im);
      if (m) {
        const gitDir = path.resolve(gitRoot, m[1].trim());
        let commonDir = gitDir;
        const commonFile = path.join(gitDir, 'commondir');
        if (fs.existsSync(commonFile)) {
          const relCommon = fs.readFileSync(commonFile, 'utf8').trim();
          if (relCommon) commonDir = path.resolve(gitDir, relCommon);
        }
        return { gitDir, commonDir };
      }
    }
  } catch {
    // Игнорируем ошибку разбора .git
  }
  return { gitDir: dotGit, commonDir: dotGit };
}

function safeMtimeMs(filePath) {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

// Штамп состояния репозитория: HEAD + index + текущая ветка (refs/heads/...) + packed-refs
export function getGitRepoStamp(gitRoot) {
  try {
    const { gitDir, commonDir } = resolveGitDirs(gitRoot);
    const headPath = path.join(gitDir, 'HEAD');
    const headMtime = safeMtimeMs(headPath);
    const idxMtime = safeMtimeMs(path.join(gitDir, 'index'));
    let refMtime = 0;
    try {
      const headText = fs.readFileSync(headPath, 'utf8').trim();
      const m = headText.match(/^ref:\s*(.+)$/i);
      if (m) {
        const refRel = m[1].trim();
        refMtime = safeMtimeMs(path.join(gitDir, refRel)) || safeMtimeMs(path.join(commonDir, refRel));
      }
    } catch {
      // Игнорируем ошибку чтения HEAD
    }
    const packedMtime =
      safeMtimeMs(path.join(commonDir, 'packed-refs')) || safeMtimeMs(path.join(gitDir, 'packed-refs'));
    return `${headMtime}:${idxMtime}:${refMtime}:${packedMtime}`;
  } catch {
    return '';
  }
}

function computeGitDiff(resolvedPath) {
  const canonPath = canonicalizePath(resolvedPath);
  const gitRoot = findGitRoot(canonPath);
  if (!gitRoot) return null;

  const key = canonPath.toLowerCase();
  let fileStat;
  try {
    fileStat = fs.statSync(canonPath);
  } catch {
    return null;
  }
  const repoStamp = getGitRepoStamp(gitRoot);
  const cached = gitDiffCache.get(key);
  if (
    cached &&
    cached.mtimeMs === fileStat.mtimeMs &&
    cached.size === fileStat.size &&
    cached.repoStamp === repoStamp
  ) {
    return cached.diff;
  }

  let result = null;
  try {
    const rel = path.relative(gitRoot, canonPath).replace(/\\/g, '/');
    const out = execFileSync(
      'git',
      ['-C', gitRoot, '-c', 'core.quotepath=false', 'diff', '--unified=0', '--no-color', 'HEAD', '--', rel],
      { encoding: 'utf8', timeout: 2500, maxBuffer: 5 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    if (out && out.trim()) {
      const parsed = parseUnifiedDiffHunks(out);
      if (
        parsed.added.length > 0 ||
        parsed.modified.length > 0 ||
        parsed.deletedAfter.length > 0
      ) {
        result = { source: 'git', ...parsed };
      }
    }
  } catch {
    result = null;
  }

  setBoundedMap(gitDiffCache, key, {
    mtimeMs: fileStat.mtimeMs,
    size: fileStat.size,
    repoStamp,
    diff: result,
  });
  return result;
}

// Проверяет, является ли файл новым неотслеживаемым (untracked) в Git-репозитории
function isGitUntracked(resolvedPath) {
  const canonPath = canonicalizePath(resolvedPath);
  const gitRoot = findGitRoot(canonPath);
  if (!gitRoot) return false;

  const key = canonPath.toLowerCase();
  let fileStat;
  try {
    fileStat = fs.statSync(canonPath);
  } catch {
    return false;
  }
  const repoStamp = getGitRepoStamp(gitRoot);
  const cached = gitUntrackedCache.get(key);
  if (
    cached &&
    cached.mtimeMs === fileStat.mtimeMs &&
    cached.size === fileStat.size &&
    cached.repoStamp === repoStamp
  ) {
    return cached.untracked;
  }

  let untracked = false;
  try {
    const rel = path.relative(gitRoot, canonPath).replace(/\\/g, '/');
    const out = execFileSync(
      'git',
      ['-C', gitRoot, '-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '--', rel],
      { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    untracked = Boolean(out && out.trim());
  } catch {
    untracked = false;
  }

  setBoundedMap(gitUntrackedCache, key, {
    mtimeMs: fileStat.mtimeMs,
    size: fileStat.size,
    repoStamp,
    untracked,
  });
  return untracked;
}

// Проверяет, существует ли файл в коммите HEAD (отличает новый staged-файл от ошибки чтения HEAD)
function isFileInGitHead(resolvedPath) {
  const canonPath = canonicalizePath(resolvedPath);
  const gitRoot = findGitRoot(canonPath);
  if (!gitRoot) return false;
  try {
    const rel = path.relative(gitRoot, canonPath).replace(/\\/g, '/');
    execFileSync(
      'git',
      ['-C', gitRoot, '-c', 'core.quotepath=false', 'cat-file', '-e', `HEAD:${rel}`],
      { timeout: 1500, stdio: ['ignore', 'ignore', 'ignore'] }
    );
    return true;
  } catch {
    return false;
  }
}

// Читает версию файла из Git HEAD (для режима сравнения Было/Стало в Git-репозиториях)
function readGitHeadContent(resolvedPath) {
  const canonPath = canonicalizePath(resolvedPath);
  const gitRoot = findGitRoot(canonPath);
  if (!gitRoot) return null;
  try {
    const rel = path.relative(gitRoot, canonPath).replace(/\\/g, '/');
    let text = execFileSync(
      'git',
      ['-C', gitRoot, '-c', 'core.quotepath=false', 'show', `HEAD:${rel}`],
      {
        encoding: 'utf8',
        timeout: 2500,
        maxBuffer: 5 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      }
    );
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return text;
  } catch {
    return null;
  }
}

// Алгоритм Myers O((N+M)*D) для точного построчного diff на файлах любого размера
// без квадратичного лимита N*M (откат к блочному сравнению только при D > 2500 измененных строк)
function computeMyersOps(aMid, bMid, prefix) {
  const n = aMid.length;
  const m = bMid.length;
  const maxD = Math.min(n + m, 2500);
  const offset = maxD;
  const v = new Int32Array(2 * maxD + 1);
  const trace = [];

  let foundD = -1;
  for (let d = 0; d <= maxD; d++) {
    const snap = new Int32Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;
      while (x < n && y < m && aMid[x] === bMid[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      snap[k + d] = x;
      if (x >= n && y >= m) {
        foundD = d;
        break;
      }
    }
    trace.push(snap);
    if (foundD >= 0) break;
  }

  if (foundD < 0) return null;

  const revOps = [];
  let x = n;
  let y = m;
  for (let d = foundD; d > 0; d--) {
    const prev = trace[d - 1];
    const k = x - y;
    const prevK =
      k === -d || (k !== d && prev[k - 1 + (d - 1)] < prev[k + 1 + (d - 1)])
        ? k + 1
        : k - 1;
    const prevX = prev[prevK + (d - 1)];
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      x--;
      y--;
      revOps.push({ type: 'eq', o: prefix + x + 1, n: prefix + y + 1 });
    }
    if (x === prevX) {
      y--;
      revOps.push({ type: 'ins', o: prefix + x + 1, n: prefix + y + 1 });
    } else {
      x--;
      revOps.push({ type: 'del', o: prefix + x + 1, n: prefix + y + 1 });
    }
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    revOps.push({ type: 'eq', o: prefix + x + 1, n: prefix + y + 1 });
  }
  revOps.reverse();
  return revOps;
}

// Строит компактный список выровненных блоков [type, oldStart, oldCount, newStart, newCount] (1-based)
export function computeAlignedHunks(oldText, newText) {
  const normOld = normalizeLineEndings(oldText);
  const normNew = normalizeLineEndings(newText);
  const a = normOld.split('\n');
  const b = normNew.split('\n');
  const hunks = [];

  if (normOld === normNew) {
    if (a.length > 0) hunks.push(['eq', 1, a.length, 1, b.length]);
    return hunks;
  }

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  if (prefix > 0) {
    hunks.push(['eq', 1, prefix, 1, prefix]);
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);

  if (aMid.length === 0 && bMid.length > 0) {
    hunks.push(['ins', prefix + 1, 0, prefix + 1, bMid.length]);
  } else if (bMid.length === 0 && aMid.length > 0) {
    hunks.push(['del', prefix + 1, aMid.length, prefix + 1, 0]);
  } else if (aMid.length > 0 && bMid.length > 0) {
    const ops = computeMyersOps(aMid, bMid, prefix);
    if (!ops) {
      hunks.push(['mod', prefix + 1, aMid.length, prefix + 1, bMid.length]);
    } else {
      let k = 0;
      while (k < ops.length) {
        if (ops[k].type === 'eq') {
          const oStart = ops[k].o;
          const nStart = ops[k].n;
          let cnt = 0;
          while (k < ops.length && ops[k].type === 'eq') {
            cnt++;
            k++;
          }
          hunks.push(['eq', oStart, cnt, nStart, cnt]);
        } else {
          let oStart = null;
          let nStart = null;
          let delCnt = 0;
          let insCnt = 0;
          const fallbackO = ops[k].o;
          const fallbackN = ops[k].n;
          while (k < ops.length && ops[k].type !== 'eq') {
            if (ops[k].type === 'del') {
              if (oStart === null) oStart = ops[k].o;
              delCnt++;
            } else {
              if (nStart === null) nStart = ops[k].n;
              insCnt++;
            }
            k++;
          }
          if (delCnt > 0 && insCnt > 0) {
            hunks.push(['mod', oStart, delCnt, nStart, insCnt]);
          } else if (delCnt > 0) {
            hunks.push(['del', oStart, delCnt, fallbackN, 0]);
          } else if (insCnt > 0) {
            hunks.push(['ins', fallbackO, 0, nStart, insCnt]);
          }
        }
      }
    }
  }

  if (suffix > 0) {
    hunks.push(['eq', a.length - suffix + 1, suffix, b.length - suffix + 1, suffix]);
  }
  return hunks;
}

// Вычисляет построчный diff на базе общего движка Myers (для файлов вне Git и эталонов)
export function computeSessionDiff(oldText, newText) {
  const normOld = normalizeLineEndings(oldText);
  const normNew = normalizeLineEndings(newText);
  if (normOld === normNew) return null;
  const hunks = computeAlignedHunks(normOld, normNew);
  const added = [];
  const modified = [];
  const deletedAfter = [];

  for (const [type, _oStart, oCnt, nStart, nCnt] of hunks) {
    if (type === 'eq') continue;
    if (type === 'mod') {
      const common = Math.min(oCnt, nCnt);
      for (let i = 0; i < common; i++) modified.push(nStart + i);
      for (let i = common; i < nCnt; i++) added.push(nStart + i);
    } else if (type === 'ins') {
      for (let i = 0; i < nCnt; i++) added.push(nStart + i);
    } else if (type === 'del') {
      // 0 означает удаление строк перед 1-й строкой файла
      deletedAfter.push(Math.max(0, nStart - 1));
    }
  }

  if (added.length === 0 && modified.length === 0 && deletedAfter.length === 0) {
    return null;
  }
  return { source: 'session', added, modified, deletedAfter };
}

function readTextWithoutBom(filePath) {
  let text = fs.readFileSync(filePath, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  return text;
}

function getFileDiff(resolvedPath, content, prefs, preferredBaseId = '') {
  const key = resolvedPath.toLowerCase();
  const baseInfo = resolveBaseFile(resolvedPath, prefs);
  const gitDiff = computeGitDiff(resolvedPath);
  const gitNew = !gitDiff && isGitUntracked(resolvedPath);
  const isNewFile = gitNew || (baseInfo.hadBaseDirs && baseInfo.bases.length === 0);

  let prevSession = getSessionSnapshot(key);
  if (prevSession === undefined) {
    setSessionSnapshot(key, content);
    prevSession = content;
  }
  const hasSessionDiff = normalizeLineEndings(prevSession) !== normalizeLineEndings(content);

  // Собираем список доступных эталонов (цепочка сравнения)
  const availableBases = [];
  if (gitDiff) {
    availableBases.push({ id: 'git:HEAD', label: 'Git HEAD', path: 'git:HEAD' });
  }
  for (const b of baseInfo.bases) {
    availableBases.push(b);
  }
  if (hasSessionDiff) {
    availableBases.push({ id: 'session', label: 'Начало сессии', path: 'session' });
  }

  const withMeta = (diffObj, activeBaseId = '') => ({
    ...diffObj,
    activeBaseId,
    availableBases,
    hasBase: Boolean(activeBaseId) || availableBases.length > 0,
  });

  // Если пользователь явно выбрал этап из цепочки availableBases
  if (preferredBaseId) {
    if (preferredBaseId === 'git:HEAD' && gitDiff) {
      return withMeta(gitDiff, 'git:HEAD');
    }
    if (preferredBaseId === 'session' && hasSessionDiff) {
      const sesDiff = computeSessionDiff(prevSession, content);
      if (sesDiff) {
        return withMeta(
          isNewFile
            ? { ...sesDiff, source: 'new_session' }
            : sesDiff,
          'session'
        );
      }
    }
    const chosen = baseInfo.bases.find((b) => b.id === preferredBaseId || b.path === preferredBaseId);
    if (chosen) {
      try {
        const baseStat = fs.statSync(chosen.path);
        if (baseStat.size <= MAX_DIFF_SIZE_BYTES) {
          const baseContent = readTextWithoutBom(chosen.path);
          const baseDiff = computeSessionDiff(baseContent, content);
          if (baseDiff) {
            return withMeta(
              {
                source: 'base',
                basePath: chosen.path,
                baseLabel: chosen.label,
                added: baseDiff.added,
                modified: baseDiff.modified,
                deletedAfter: baseDiff.deletedAfter,
              },
              chosen.id
            );
          }
          return withMeta(
            {
              source: 'base',
              basePath: chosen.path,
              baseLabel: chosen.label,
              unchanged: true,
              added: [],
              modified: [],
              deletedAfter: [],
            },
            chosen.id
          );
        }
      } catch {
        // Ошибка чтения выбранного эталона -> идем по стандартному приоритету
      }
    }
  }

  // 1. Git diff (если файл находится в Git-репозитории и изменен относительно HEAD)
  if (gitDiff) {
    return withMeta(gitDiff, 'git:HEAD');
  }

  // 2. Сравнение с первым базовым эталоном (basePath / ручной diffBaseDir / baseDirs из чата / выгрузка конфигурации)
  if (baseInfo.bases.length > 0) {
    const firstBase = baseInfo.bases[0];
    try {
      const baseStat = fs.statSync(firstBase.path);
      if (baseStat.size <= MAX_DIFF_SIZE_BYTES) {
        const baseContent = readTextWithoutBom(firstBase.path);
        const baseDiff = computeSessionDiff(baseContent, content);
        if (baseDiff) {
          return withMeta(
            {
              source: 'base',
              basePath: firstBase.path,
              baseLabel: firstBase.label,
              added: baseDiff.added,
              modified: baseDiff.modified,
              deletedAfter: baseDiff.deletedAfter,
            },
            firstBase.id
          );
        }
        return withMeta(
          {
            source: 'base',
            basePath: firstBase.path,
            baseLabel: firstBase.label,
            unchanged: true,
            added: [],
            modified: [],
            deletedAfter: [],
          },
          firstBase.id
        );
      }
    } catch {
      // При ошибке чтения эталона переходим к сравнению внутри сессии
    }
  }

  // 3. Сравнение с базовым снимком внутри текущей сессии (удобно после правок и нажатия "Обновить")
  if (hasSessionDiff) {
    const sesDiff = computeSessionDiff(prevSession, content);
    if (sesDiff) {
      if (isNewFile) {
        return withMeta({ ...sesDiff, source: 'new_session' }, 'session');
      }
      return withMeta(sesDiff, 'session');
    }
  }
  if (isNewFile) {
    return withMeta(
      { source: 'new', basePath: '', baseLabel: '', added: [], modified: [], deletedAfter: [] },
      ''
    );
  }
  return withMeta({ source: 'none', added: [], modified: [], deletedAfter: [] }, '');
}

function getFileCompare(filePath, baseId = '', prefsInput = null) {
  const prefs = prefsInput || loadPrefs();
  const resolved = path.resolve(filePath);
  if (!isAllowedTextFile(resolved)) {
    throw new Error(`Неподдерживаемый тип файла для сравнения: ${path.basename(resolved)}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error(`Указанный путь не является файлом: ${resolved}`);
  }
  if (stat.size > MAX_DIFF_SIZE_BYTES) {
    throw new Error('Файл слишком большой для сравнения (лимит 2 МБ)');
  }
  const content = readTextWithoutBom(resolved);
  const key = resolved.toLowerCase();
  const baseInfo = resolveBaseFile(resolved, prefs);

  let effectiveBaseId = baseId || '';
  let baseContent = null;
  let baseLabel = '';
  let basePath = '';

  const loadGitHeadOrThrow = () => {
    const headText = readGitHeadContent(resolved);
    if (headText !== null) return headText;
    // Если файла действительно нет в HEAD (новый staged-файл), сравниваем с пустой строкой;
    // если он есть в HEAD, но не прочитался - сообщаем явную ошибку.
    if (isFileInGitHead(resolved)) {
      throw new Error('Не удалось прочитать исходную версию файла из Git HEAD');
    }
    return '';
  };

  if (effectiveBaseId === 'git:HEAD') {
    baseContent = loadGitHeadOrThrow();
    baseLabel = 'Git HEAD';
    basePath = 'Git HEAD';
  } else if (effectiveBaseId === 'session') {
    const snap = getSessionSnapshot(key);
    if (snap !== undefined) {
      baseContent = snap;
      baseLabel = 'Начало сессии';
      basePath = 'Начало сессии';
    }
  } else if (effectiveBaseId) {
    const matched = baseInfo.bases.find((b) => b.id === effectiveBaseId || b.path === effectiveBaseId);
    const targetPath = matched ? matched.path : effectiveBaseId.replace(/^base:/, '');
    if (targetPath && fs.existsSync(targetPath) && fs.statSync(targetPath).isFile()) {
      baseContent = readTextWithoutBom(targetPath);
      baseLabel = matched ? matched.label : formatBaseLabel(targetPath);
      basePath = targetPath;
      effectiveBaseId = `base:${path.resolve(targetPath)}`;
    }
  }

  // Если явный baseId не задан или не сработал - берем приоритетный доступный эталон
  if (baseContent === null) {
    const hasGitDiff = Boolean(computeGitDiff(resolved));
    if (hasGitDiff) {
      baseContent = loadGitHeadOrThrow();
      baseLabel = 'Git HEAD';
      basePath = 'Git HEAD';
      effectiveBaseId = 'git:HEAD';
    } else if (baseInfo.bases.length > 0) {
      const b = baseInfo.bases[0];
      baseContent = readTextWithoutBom(b.path);
      baseLabel = b.label;
      basePath = b.path;
      effectiveBaseId = b.id;
    } else {
      const snap = getSessionSnapshot(key);
      if (snap !== undefined) {
        baseContent = snap;
        baseLabel = 'Начало сессии';
        basePath = 'Начало сессии';
        effectiveBaseId = 'session';
      }
    }
  }

  if (baseContent === null) {
    throw new Error('Для этого модуля не найден эталон для сравнения');
  }

  const hunks = computeAlignedHunks(baseContent, content);
  return {
    filePath: resolved,
    baseId: effectiveBaseId,
    baseLabel,
    basePath,
    baseContent,
    hunks,
  };
}

// Быстро определяет реальный статус файла для бейджа в списке модулей ('changed' | 'new' | 'new_session' | 'none')
export function getFileChangeStatus(
  resolvedPath,
  prefs,
  gitDirtyRelSet = null,
  gitRootForBatch = '',
  gitUntrackedRelSet = null
) {
  try {
    const stat = fs.statSync(resolvedPath);
    if (!stat.isFile() || stat.size > MAX_DIFF_SIZE_BYTES) return 'none';
    const key = resolvedPath.toLowerCase();
    let isGitNew = false;

    if (gitDirtyRelSet && gitRootForBatch) {
      const canonFile = canonicalizePath(resolvedPath);
      const rel = path.relative(gitRootForBatch, canonFile).replace(/\\/g, '/').toLowerCase();
      if (gitDirtyRelSet.has(rel)) return 'changed';
      if (gitUntrackedRelSet && gitUntrackedRelSet.has(rel)) isGitNew = true;
    } else {
      if (computeGitDiff(resolvedPath)) return 'changed';
      if (isGitUntracked(resolvedPath)) isGitNew = true;
    }

    if (isGitNew) {
      const snap = getSessionSnapshot(key);
      if (snap !== undefined) {
        const content = readTextWithoutBom(resolvedPath);
        if (normalizeLineEndings(snap) !== normalizeLineEndings(content)) return 'new_session';
      }
      return 'new';
    }

    const baseInfo = resolveBaseFile(resolvedPath, prefs);
    const contentNorm = normalizeLineEndings(readTextWithoutBom(resolvedPath));

    if (baseInfo.bases.length > 0) {
      const firstBase = baseInfo.bases[0];
      const baseStat = fs.statSync(firstBase.path);
      if (baseStat.size <= MAX_DIFF_SIZE_BYTES) {
        const baseContentNorm = normalizeLineEndings(readTextWithoutBom(firstBase.path));
        return baseContentNorm !== contentNorm ? 'changed' : 'none';
      }
    }

    const snap = getSessionSnapshot(key);
    if (snap !== undefined && normalizeLineEndings(snap) !== contentNorm) {
      return baseInfo.hadBaseDirs ? 'new_session' : 'changed';
    }
    if (baseInfo.hadBaseDirs) return 'new';
    return 'none';
  } catch {
    return 'none';
  }
}

// Разбирает NUL-разделенный вывод `git status --porcelain=v1 -z -uall` в наборы dirty и untracked
export function parseGitPorcelainZ(rawOutput) {
  const dirtySet = new Set();
  const untrackedSet = new Set();
  const parts = String(rawOutput || '').split('\0');
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry || entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    const rel = entry.slice(3).replace(/\\/g, '/').toLowerCase();
    // При переименовании/копировании (R/C) следующий NUL-элемент - старый путь, пропускаем его
    if (xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C') {
      i++;
    }
    if (!rel || xy === '!!') continue;
    if (xy === '??') {
      untrackedSet.add(rel);
    } else {
      dirtySet.add(rel);
    }
  }
  return { dirtySet, untrackedSet };
}

function attachChangeStatuses(fileList, prefs, maxCount = 200) {
  if (!Array.isArray(fileList) || fileList.length === 0 || fileList.length > maxCount) return;

  // Группируем файлы по Git-репозиториям для пакетного `git status --porcelain=v1 -z -uall`
  const byGitRoot = new Map();
  for (const item of fileList) {
    if (!item || !item.path || (item.type && item.type !== 'file')) continue;
    const canonFile = canonicalizePath(item.path);
    const gr = findGitRoot(canonFile);
    if (gr) {
      const key = gr.toLowerCase();
      if (!byGitRoot.has(key)) byGitRoot.set(key, { root: gr, rels: [] });
      byGitRoot.get(key).rels.push(path.relative(gr, canonFile).replace(/\\/g, '/'));
    }
  }
  const dirtyByRoot = new Map();
  const untrackedByRoot = new Map();
  const CHUNK_SIZE = 60;

  for (const [key, info] of byGitRoot.entries()) {
    const dirtySet = new Set();
    const untrackedSet = new Set();
    const uniqueRels = Array.from(new Set(info.rels));
    for (let offset = 0; offset < uniqueRels.length; offset += CHUNK_SIZE) {
      const chunk = uniqueRels.slice(offset, offset + CHUNK_SIZE);
      try {
        const out = execFileSync(
          'git',
          [
            '-C',
            info.root,
            '-c',
            'core.quotepath=false',
            'status',
            '--porcelain=v1',
            '-z',
            '-uall',
            '--',
            ...chunk,
          ],
          { encoding: 'utf8', timeout: 2500, maxBuffer: 5 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }
        );
        const parsed = parseGitPorcelainZ(out);
        for (const d of parsed.dirtySet) dirtySet.add(d);
        for (const u of parsed.untrackedSet) untrackedSet.add(u);
      } catch {
        // Игнорируем ошибку пакетного git status
      }
    }
    dirtyByRoot.set(key, dirtySet);
    untrackedByRoot.set(key, untrackedSet);
  }

  for (const item of fileList) {
    if (item && item.path && (!item.type || item.type === 'file')) {
      const gr = findGitRoot(item.path);
      const dirtySet = gr ? dirtyByRoot.get(gr.toLowerCase()) || null : null;
      const untrackedSet = gr ? untrackedByRoot.get(gr.toLowerCase()) || null : null;
      item.changeStatus = getFileChangeStatus(item.path, prefs, dirtySet, gr, untrackedSet);
    }
  }
}

function readBslFile(filePath, prefsInput = null, preferredBaseId = '') {
  const prefs = prefsInput || loadPrefs();
  const resolved = path.resolve(filePath);
  if (!isAllowedTextFile(resolved)) {
    throw new Error(`Неподдерживаемый тип файла: ${path.basename(resolved)} (допустимы .bsl, .os, .xml, .md, .txt, .json)`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error(`Указанный путь не является файлом: ${resolved}`);
  }
  if (stat.size > 5 * 1024 * 1024) {
    throw new Error(`Файл слишком большой (${Math.round(stat.size / 1024)} КБ, лимит 5 МБ)`);
  }
  const content = readTextWithoutBom(resolved);
  const lineCount = content.length === 0 ? 0 : normalizeLineEndings(content).split('\n').length;
  const desc = describe1CModule(resolved);
  const ext = path.extname(resolved).toLowerCase();
  const diff = stat.size <= MAX_DIFF_SIZE_BYTES
    ? getFileDiff(resolved, content, prefs, preferredBaseId)
    : { source: 'none', added: [], modified: [], deletedAfter: [], availableBases: [], activeBaseId: '', hasBase: false };
  return {
    filePath: resolved,
    fileName: path.basename(resolved),
    displayTitle: desc.displayTitle,
    objectTitle: desc.objectTitle,
    moduleTitle: desc.moduleTitle,
    dirPath: path.dirname(resolved),
    ext,
    is1CCode: is1CCodeFile(resolved),
    sizeBytes: stat.size,
    lineCount,
    mtime: stat.mtime.toISOString(),
    content,
    diff,
  };
}

function listDirectory(dirPath, bslOnly = true, maxEntries = 200, query = '') {
  const resolved = path.resolve(dirPath || resolveRootDir(loadPrefs()));
  const entries = fs.readdirSync(resolved, { withFileTypes: true });
  const q = (query || '').trim().toLowerCase();
  const dirs = [];
  const files = [];

  for (const ent of entries) {
    if (ent.name.startsWith('.') && !VISIBLE_DOT_DIRS.has(ent.name)) continue;
    if (q && !ent.name.toLowerCase().includes(q)) continue;
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      dirs.push({
        name: ent.name,
        path: path.join(resolved, ent.name),
        type: 'dir',
      });
    } else if (ent.isFile()) {
      const ext = path.extname(ent.name).toLowerCase();
      if (bslOnly && !CODE_1C_EXTS.has(ext)) continue;
      if (!bslOnly && !ALLOWED_TEXT_EXTS.has(ext)) continue;
      let size = 0;
      try {
        size = fs.statSync(path.join(resolved, ent.name)).size;
      } catch {
        // Игнорируем недоступный файл
      }
      files.push({
        name: ent.name,
        path: path.join(resolved, ent.name),
        type: 'file',
        ext,
        size,
      });
    }
  }

  dirs.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  files.sort((a, b) => a.name.localeCompare(b.name, 'ru'));

  const allEntries = [...dirs, ...files];
  const unlimited = maxEntries === 0;
  const limit = unlimited ? allEntries.length : Math.max(50, Number(maxEntries) || 200);
  const truncated = !unlimited && allEntries.length > limit;
  const parent = path.dirname(resolved);
  return {
    dirPath: resolved,
    parentPath: parent !== resolved ? parent : '',
    entries: truncated ? allEntries.slice(0, limit) : allEntries,
    totalEntries: allEntries.length,
    truncated,
    query: q,
  };
}

function findBslFiles(startDir, query = '', limit = 200) {
  const resolved = path.resolve(startDir || resolveRootDir(loadPrefs()));
  const q = (query || '').trim().toLowerCase();
  const unlimited = limit === 0;
  const effectiveLimit = unlimited ? 15000 : Math.max(20, Number(limit) || 200);
  const maxNodes = unlimited || q ? 25000 : 12000;
  const results = [];
  let visited = 0;
  let totalFound = 0;

  function walk(dir, depth) {
    if (visited >= maxNodes || depth > 8) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (visited >= maxNodes) break;
      visited++;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name) || ent.name.startsWith('.')) continue;
        walk(path.join(dir, ent.name), depth + 1);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (ext !== '.bsl' && ext !== '.os') continue;
        const full = path.join(dir, ent.name);
        const rel = path.relative(resolved, full);
        const desc = describe1CModule(full);
        if (
          !q ||
          rel.toLowerCase().includes(q) ||
          desc.displayTitle.toLowerCase().includes(q)
        ) {
          totalFound++;
          if (results.length < effectiveLimit) {
            results.push({
              name: ent.name,
              relPath: rel,
              path: full,
              ext,
              objectTitle: desc.objectTitle,
              moduleTitle: desc.moduleTitle,
              displayTitle: desc.displayTitle,
            });
          }
        }
      }
    }
  }

  walk(resolved, 0);
  results.sort((a, b) => a.relPath.localeCompare(b.relPath, 'ru'));
  return {
    rootPath: resolved,
    query: q,
    totalFound,
    truncated: totalFound > results.length || visited >= maxNodes,
    files: results,
  };
}

// Находит корень папки задачи (эпика) или общую папку для набора файлов из чата
function findCommonDirectory(filePaths, folders) {
  if (!Array.isArray(filePaths) || filePaths.length === 0) return '';
  const dirs = filePaths.map((p) => path.dirname(path.resolve(p)));

  let common = dirs[0];
  if (dirs.length > 1) {
    const splitParts = dirs.map((d) => d.split(path.sep));
    const minLen = Math.min(...splitParts.map((a) => a.length));
    const commonParts = [];
    for (let i = 0; i < minLen; i++) {
      const ref = splitParts[0][i];
      const refLow = ref.toLowerCase();
      if (splitParts.every((a) => a[i].toLowerCase() === refLow)) {
        commonParts.push(ref);
      } else {
        break;
      }
    }
    if (commonParts.length > 0) {
      common = commonParts.join(path.sep);
      if (/^[a-zA-Z]:$/.test(common)) common += path.sep;
      if (!fs.existsSync(common)) common = dirs[0];
    }
  }

  // Если общая папка (для 1 или нескольких файлов) лежит внутри папки задачи/эпика, поднимаемся к корню задачи
  const low = common.toLowerCase();
  let bestTask = '';
  for (const f of folders || []) {
    if (f.group !== 'epics') continue;
    const fp = f.path.toLowerCase();
    if ((low === fp || low.startsWith(fp + path.sep)) && f.path.length > bestTask.length) {
      bestTask = f.path;
    }
  }
  if (bestTask) return bestTask;

  // Иначе поднимаемся выше служебных подпапок Ext / Form к корню объекта/папки
  let cur = common;
  for (let step = 0; step < 3; step++) {
    const base = path.basename(cur).toLowerCase();
    if (base === 'ext' || base === 'form') {
      const parent = path.dirname(cur);
      if (parent !== cur) cur = parent;
    } else {
      break;
    }
  }
  return cur;
}

function resolveInitialTarget(inputPath, prefs, rootDir) {
  if (inputPath && fs.existsSync(inputPath)) {
    const resolved = path.resolve(inputPath);
    const stat = fs.statSync(resolved);
    if (stat.isFile()) {
      return { filePath: resolved, dirPath: path.dirname(resolved) };
    }
    if (stat.isDirectory()) {
      const found = findBslFiles(resolved, '', 50);
      return {
        filePath: found.files.length > 0 ? found.files[0].path : '',
        dirPath: resolved,
        quickFiles: found.files,
      };
    }
  }

  if (prefs.lastFile && fs.existsSync(prefs.lastFile)) {
    const dir = prefs.lastDir && fs.existsSync(prefs.lastDir)
      ? prefs.lastDir
      : path.dirname(prefs.lastFile);
    return { filePath: prefs.lastFile, dirPath: dir };
  }

  const effectiveRoot = rootDir || resolveRootDir(prefs);
  const folders = getFolderHierarchy(effectiveRoot);
  const startDir = folders.length > 0 ? folders[0].path : effectiveRoot;
  if (fs.existsSync(startDir)) {
    const found = findBslFiles(startDir, '', 50);
    return {
      filePath: found.files.length > 0 ? found.files[0].path : '',
      dirPath: startDir,
      quickFiles: found.files,
    };
  }
  return { filePath: '', dirPath: effectiveRoot, quickFiles: [] };
}

const server = new Server(
  { name: 'bsl-viewer', version: '1.2.2' },
  { capabilities: { tools: {}, resources: {} } }
);

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: '1C BSL Viewer',
      description: 'Интерактивный просмотрщик .bsl/.os файлов 1С с подсветкой Конфигуратора',
      mimeType: 'text/html;profile=mcp-app',
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Неизвестный ресурс: ${request.params.uri}`);
  }
  const html = fs.readFileSync(CONFIG.htmlPath, 'utf8');
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: 'text/html;profile=mcp-app',
        text: html,
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'open_bsl_viewer',
      description:
        'Открывает боковую панель 1C BSL Viewer с подсветкой синтаксиса как в Конфигураторе 1С. ' +
        'Можно передать путь к конкретному .bsl/.os файлу или папке.',
      inputSchema: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Необязательный путь к .bsl/.os файлу (активный модуль) или папке с модулями',
          },
          dir: {
            type: 'string',
            description: 'Необязательный путь к корневой папке задачи/проекта для отображения во вкладке Модули',
          },
          baseDirs: {
            type: 'array',
            description: 'Эталонные каталоги для подсветки изменений (diff) в порядке приоритета (например, папка базовой задачи и/или выгрузка src/cf)',
            items: { type: 'string' },
          },
          baseDir: {
            type: 'string',
            description: 'Один эталонный каталог для подсветки изменений (сокращение для baseDirs)',
          },
          files: {
            type: 'array',
            description: 'Список путей к измененным/релевантным .bsl/.os файлам (достаточно строк-путей; при необходимости можно передать {path, label, line, basePath})',
            items: {
              anyOf: [
                { type: 'string' },
                {
                  type: 'object',
                  properties: {
                    path: { type: 'string' },
                    label: { type: 'string' },
                    line: { type: 'number' },
                    basePath: { type: 'string' },
                  },
                  required: ['path'],
                },
              ],
            },
          },
          title: {
            type: 'string',
            description: 'Заголовок набора файлов (например, номер задачи PROJ-101)',
          },
          line: {
            type: 'number',
            description: 'Необязательный номер строки для прокрутки и выделения',
          },
        },
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            {
              type: 'aux_pane',
              title: '1C BSL Viewer',
              hideFloatingComposer: true,
            },
            {
              type: 'global',
              title: '1C BSL Viewer',
            },
          ],
        },
      },
    },
    {
      name: 'read_bsl_file',
      description: 'Читает содержимое .bsl/.os файла с диска (внутренний инструмент UI)',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          baseId: { type: 'string' },
        },
        required: ['filePath'],
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    {
      name: 'get_file_compare',
      description: 'Возвращает исходную версию модуля и выровненные блоки diff для режима Было/Стало (внутренний инструмент UI)',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          baseId: { type: 'string' },
        },
        required: ['filePath'],
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    {
      name: 'list_directory',
      description: 'Возвращает список папок и файлов каталога (внутренний инструмент UI)',
      inputSchema: {
        type: 'object',
        properties: {
          dirPath: { type: 'string' },
          bslOnly: { type: 'boolean' },
          maxEntries: { type: 'number' },
          query: { type: 'string' },
          quickLimit: { type: 'number' },
          skipQuick: { type: 'boolean' },
        },
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    {
      name: 'find_bsl_files',
      description: 'Ищет .bsl/.os файлы в дереве каталогов (внутренний инструмент UI)',
      inputSchema: {
        type: 'object',
        properties: {
          dirPath: { type: 'string' },
          query: { type: 'string' },
          limit: { type: 'number' },
        },
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    {
      name: 'get_file_statuses',
      description: 'Возвращает актуальные статусы изменений для списка файлов (внутренний инструмент UI)',
      inputSchema: {
        type: 'object',
        properties: {
          paths: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: ['paths'],
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    {
      name: 'get_preferences',
      description: 'Возвращает актуальные настройки BSL Viewer с диска (внутренний инструмент UI)',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    {
      name: 'clear_diff_bases',
      description: 'Очищает сохраненные привязки эталонов diff-bases.json (внутренний инструмент UI)',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    {
      name: 'stat_path',
      description: 'Проверяет существование, тип и mtime пути на диске (внутренний инструмент UI)',
      inputSchema: {
        type: 'object',
        properties: {
          targetPath: { type: 'string' },
        },
        required: ['targetPath'],
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    {
      name: 'save_preferences',
      description: 'Сохраняет настройки темы и просмотра BSL Viewer (внутренний инструмент UI)',
      inputSchema: {
        type: 'object',
        properties: {
          theme: { type: 'string' },
          highlightQueries: { type: 'boolean' },
          fontFamily: { type: 'string' },
          fontSize: { type: 'number' },
          lineHeight: { type: 'number' },
          foldCommentsOnOpen: { type: 'boolean' },
          showDiff: { type: 'boolean' },
          diffBaseDir: { type: 'string' },
          compareLayout: { type: 'string' },
          wordWrap: { type: 'boolean' },
          bslOnly: { type: 'boolean' },
          sidebarWidth: { type: 'number' },
          rootDir: { type: 'string' },
          lastDir: { type: 'string' },
          lastFile: { type: 'string' },
        },
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    if (name === 'open_bsl_viewer') {
      syncDiffBasesFromDisk();
      let diffBasesChanged = false;
      const prefs = loadPrefs();
      const highlightedFiles = [];
      if (Array.isArray(args.files)) {
        for (const item of args.files) {
          const rawPath = typeof item === 'string' ? item : item?.path;
          if (!rawPath || !fs.existsSync(rawPath)) continue;
          const resolved = path.resolve(rawPath);
          const stat = fs.statSync(resolved);
          if (!stat.isFile()) continue;
          const desc = describe1CModule(resolved);
          const label =
            typeof item === 'object' && item?.label
              ? item.label
              : desc.displayTitle;
          if (typeof item === 'object' && typeof item?.basePath === 'string' && item.basePath.trim()) {
            fileBasePathMap.set(resolved.toLowerCase(), path.resolve(item.basePath.trim()));
            diffBasesChanged = true;
          }
          highlightedFiles.push({
            path: resolved,
            name: path.basename(resolved),
            label,
            objectTitle: desc.objectTitle,
            moduleTitle: desc.moduleTitle,
            displayTitle: desc.displayTitle,
            line: typeof item === 'object' && typeof item?.line === 'number' ? item.line : null,
          });
        }
      }

      const fromChat = Boolean(
        highlightedFiles.length > 0 ||
          (typeof args.path === 'string' && args.path.trim()) ||
          (typeof args.title === 'string' && args.title.trim())
      );

      const initialPath = args.path || (highlightedFiles.length > 0 ? highlightedFiles[0].path : '');
      const rootDir = resolveRootDir(prefs, (typeof args.dir === 'string' && args.dir.trim()) || initialPath);
      const folders = getFolderHierarchy(rootDir);
      const target = resolveInitialTarget(initialPath, prefs, rootDir);

      if (fromChat && highlightedFiles.length === 0 && target.filePath) {
        const desc = describe1CModule(target.filePath);
        highlightedFiles.push({
          path: target.filePath,
          name: path.basename(target.filePath),
          label: desc.displayTitle,
          objectTitle: desc.objectTitle,
          moduleTitle: desc.moduleTitle,
          displayTitle: desc.displayTitle,
          line: typeof args.line === 'number' ? args.line : null,
        });
      }

      // При открытии из чата открываем явно переданную dir, либо корень папки задачи / общую папку переданных модулей
      let effectiveDir = target.dirPath;
      if (typeof args.dir === 'string' && args.dir.trim() && fs.existsSync(args.dir.trim())) {
        const d = path.resolve(args.dir.trim());
        if (fs.statSync(d).isDirectory()) effectiveDir = d;
      } else if (highlightedFiles.length > 0) {
        effectiveDir =
          findCommonDirectory(
            highlightedFiles.map((f) => f.path),
            folders
          ) || target.dirPath;
      }

      // Сохраняем переданные базовые каталоги для дальнейшего сравнения при переключении модулей в UI
      const rawBaseDirs = [];
      if (Array.isArray(args.baseDirs)) {
        for (const bd of args.baseDirs) {
          if (typeof bd === 'string' && bd.trim()) rawBaseDirs.push(path.resolve(bd.trim()));
        }
      }
      if (typeof args.baseDir === 'string' && args.baseDir.trim()) {
        rawBaseDirs.push(path.resolve(args.baseDir.trim()));
      }
      if (rawBaseDirs.length > 0 && effectiveDir) {
        dirBaseDirsMap.set(path.resolve(effectiveDir).toLowerCase(), rawBaseDirs);
        diffBasesChanged = true;
      }
      if (diffBasesChanged) {
        saveDiffBasesToDisk();
      }

      // При передаче конкретных файлов из чата включаем отбор по переданным модулям (не сканируем огромную папку заранее)
      const chatFilterActive = highlightedFiles.length > 0;
      let dirListing;
      let quickFiles;
      let quickTotal = 0;
      let quickTruncated = false;

      if (chatFilterActive) {
        const resolvedDir = path.resolve(effectiveDir);
        const parentDir = path.dirname(resolvedDir);
        dirListing = {
          dirPath: resolvedDir,
          parentPath: parentDir !== resolvedDir ? parentDir : '',
          entries: [],
          totalEntries: 0,
          truncated: false,
          deferred: true,
        };
        quickFiles = highlightedFiles.map((hf) => ({
          name: hf.name,
          relPath: path.relative(resolvedDir, hf.path) || hf.name,
          path: hf.path,
          ext: path.extname(hf.path).toLowerCase(),
          objectTitle: hf.objectTitle,
          moduleTitle: hf.moduleTitle,
          displayTitle: hf.label || hf.displayTitle,
        }));
        quickTotal = quickFiles.length;
        quickTruncated = false;
      } else {
        dirListing = listDirectory(effectiveDir, prefs.bslOnly, 200);
        const quickFound = findBslFiles(effectiveDir, '', 200);
        quickFiles = quickFound.files;
        quickTotal = quickFound.totalFound;
        quickTruncated = quickFound.truncated;
      }

      // Вычисляем реальный статус изменений для файлов из чата и папок задач (до 200 файлов)
      attachChangeStatuses(highlightedFiles, prefs, 200);
      if (chatFilterActive) {
        const stMap = new Map(highlightedFiles.map((h) => [h.path.toLowerCase(), h.changeStatus || 'none']));
        for (const q of quickFiles) {
          q.changeStatus = stMap.get(q.path.toLowerCase()) || 'none';
        }
      } else {
        attachChangeStatuses(quickFiles, prefs, 200);
        attachChangeStatuses(dirListing.entries, prefs, 200);
      }

      let fileData = null;
      let deferredLoad = false;

      if (target.filePath) {
        const stat = fs.statSync(target.filePath);
        if (stat.size <= 150 * 1024) {
          fileData = readBslFile(target.filePath, prefs);
        } else {
          deferredLoad = true;
          fileData = {
            filePath: target.filePath,
            fileName: path.basename(target.filePath),
            dirPath: path.dirname(target.filePath),
            sizeBytes: stat.size,
            content: '',
          };
        }
        savePrefs({ lastFile: target.filePath, lastDir: effectiveDir });
      } else {
        savePrefs({ lastDir: effectiveDir });
      }

      const selectedFolder = matchSelectedFolder(effectiveDir, folders);
      const firstLine =
        typeof args.line === 'number'
          ? args.line
          : highlightedFiles.length > 0 && typeof highlightedFiles[0].line === 'number'
            ? highlightedFiles[0].line
            : null;

      const payload = {
        prefs,
        folders,
        selectedFolder,
        dirListing,
        quickFiles,
        quickTotal,
        quickTruncated,
        chatFilterActive,
        fromChat,
        highlightedFiles,
        batchTitle: typeof args.title === 'string' ? args.title : '',
        file: fileData,
        deferredLoad,
        targetLine: firstLine,
      };

      // Гарантируем, что CallToolResult не превысит лимит Antigravity (1 MiB)
      const MAX_TOOL_PAYLOAD_BYTES = 450 * 1024;
      if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > MAX_TOOL_PAYLOAD_BYTES) {
        if (payload.file && payload.file.content) {
          payload.deferredLoad = true;
          payload.file = {
            filePath: payload.file.filePath,
            fileName: payload.file.fileName,
            dirPath: payload.file.dirPath,
            sizeBytes: payload.file.sizeBytes,
            content: '',
          };
        }
        if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > MAX_TOOL_PAYLOAD_BYTES) {
          if (payload.dirListing && Array.isArray(payload.dirListing.entries)) {
            payload.dirListing.entries = payload.dirListing.entries.slice(0, 80);
            payload.dirListing.truncated = true;
          }
          if (Array.isArray(payload.quickFiles) && payload.quickFiles.length > 60) {
            payload.quickFiles = payload.quickFiles.slice(0, 60);
          }
        }
      }

      const summary =
        highlightedFiles.length > 0
          ? `Открыт набор из ${highlightedFiles.length} файлов в 1C BSL Viewer` +
            (fileData ? ` (активный: ${fileData.fileName})` : '')
          : fileData
            ? `Открыт файл в 1C BSL Viewer: ${fileData.filePath}`
            : `Открыта папка в 1C BSL Viewer: ${effectiveDir}`;

      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: payload,
      };
    }

    if (name === 'read_bsl_file') {
      const fileData = readBslFile(args.filePath, loadPrefs(), typeof args.baseId === 'string' ? args.baseId : '');
      savePrefs({ lastFile: fileData.filePath });
      return {
        content: [{ type: 'text', text: `Прочитан файл ${fileData.fileName}` }],
        structuredContent: fileData,
      };
    }

    if (name === 'get_file_compare') {
      const cmp = getFileCompare(args.filePath, typeof args.baseId === 'string' ? args.baseId : '', loadPrefs());
      return {
        content: [{ type: 'text', text: `Сравнение с ${cmp.baseLabel}` }],
        structuredContent: cmp,
      };
    }

    if (name === 'list_directory') {
      const prefs = loadPrefs();
      const bslOnly = args.bslOnly !== undefined ? Boolean(args.bslOnly) : true;
      const maxEntries = args.maxEntries !== undefined ? Number(args.maxEntries) : 200;
      const query = typeof args.query === 'string' ? args.query : '';
      const listing = listDirectory(args.dirPath, bslOnly, maxEntries, query);
      let quickFiles = null;
      let quickTotal = 0;
      let quickTruncated = false;
      if (!args.skipQuick) {
        const qLimit = args.quickLimit !== undefined ? Number(args.quickLimit) : 200;
        const quickFound = findBslFiles(listing.dirPath, '', qLimit);
        quickFiles = quickFound.files;
        quickTotal = quickFound.totalFound;
        quickTruncated = quickFound.truncated;
        attachChangeStatuses(quickFiles, prefs, 200);
      }
      attachChangeStatuses(listing.entries, prefs, 200);
      const rootDir = resolveRootDir(prefs, listing.dirPath);
      const folders = getFolderHierarchy(rootDir);
      const selectedFolder = matchSelectedFolder(listing.dirPath, folders);
      if (!query) {
        savePrefs({ lastDir: listing.dirPath, bslOnly });
      }
      return {
        content: [{ type: 'text', text: `Каталог ${listing.dirPath}: ${listing.entries.length} из ${listing.totalEntries}` }],
        structuredContent: {
          dirListing: listing,
          quickFiles,
          quickTotal,
          quickTruncated,
          folders,
          selectedFolder,
        },
      };
    }

    if (name === 'find_bsl_files') {
      const lim = args.limit !== undefined ? Number(args.limit) : 200;
      const found = findBslFiles(args.dirPath, args.query || '', lim);
      return {
        content: [{ type: 'text', text: `Найдено файлов: ${found.files.length} из ${found.totalFound}` }],
        structuredContent: found,
      };
    }

    if (name === 'get_file_statuses') {
      const prefs = loadPrefs();
      const rawPaths = Array.isArray(args.paths) ? args.paths.slice(0, 200) : [];
      const items = [];
      for (const p of rawPaths) {
        if (typeof p !== 'string' || !p.trim()) continue;
        const resolved = path.resolve(p.trim());
        if (fs.existsSync(resolved)) {
          items.push({ path: resolved, type: 'file' });
        }
      }
      attachChangeStatuses(items, prefs, 200);
      const statuses = {};
      for (const it of items) {
        statuses[it.path.toLowerCase()] = it.changeStatus || 'none';
      }
      return {
        content: [{ type: 'text', text: `Обновлены статусы для ${items.length} файлов` }],
        structuredContent: { statuses },
      };
    }

    if (name === 'get_preferences') {
      const prefs = loadPrefs();
      return {
        content: [{ type: 'text', text: 'Актуальные настройки загружены' }],
        structuredContent: { prefs },
      };
    }

    if (name === 'clear_diff_bases') {
      clearDiffBases();
      return {
        content: [{ type: 'text', text: 'Сохраненные привязки эталонов очищены' }],
        structuredContent: { cleared: true },
      };
    }

    if (name === 'stat_path') {
      const raw = typeof args.targetPath === 'string' ? args.targetPath.trim() : '';
      if (!raw) {
        return {
          content: [{ type: 'text', text: 'Пустой путь' }],
          structuredContent: { exists: false, type: 'none' },
        };
      }
      const resolved = path.resolve(raw);
      if (!fs.existsSync(resolved)) {
        return {
          content: [{ type: 'text', text: `Путь не найден: ${resolved}` }],
          structuredContent: { exists: false, type: 'none', path: resolved },
        };
      }
      const st = fs.statSync(resolved);
      return {
        content: [{ type: 'text', text: st.isDirectory() ? `Каталог: ${resolved}` : `Файл: ${resolved}` }],
        structuredContent: {
          exists: true,
          type: st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other',
          path: resolved,
          sizeBytes: st.size,
          mtime: st.mtime.toISOString(),
        },
      };
    }

    if (name === 'save_preferences') {
      const next = savePrefs(args);
      return {
        content: [{ type: 'text', text: 'Настройки сохранены' }],
        structuredContent: { prefs: next },
      };
    }

    throw new Error(`Неизвестный инструмент: ${name}`);
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Ошибка BSL Viewer: ${err.message}` }],
    };
  }
});

// Экспорт вспомогательной функции для тестов
export function registerFileBasePathForTest(filePath, basePath) {
  if (!basePath) {
    fileBasePathMap.delete(path.resolve(filePath).toLowerCase());
  } else {
    fileBasePathMap.set(path.resolve(filePath).toLowerCase(), path.resolve(basePath));
  }
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMainModule) {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
