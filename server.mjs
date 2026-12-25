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

function loadPrefs() {
  const defaults = {
    theme: 'configurator',
    highlightQueries: true,
    fontFamily: 'courier',
    fontSize: 13,
    lineHeight: 1.25,
    foldCommentsOnOpen: true,
    showDiff: true,
    diffBaseDir: 'auto',
    compareLayout: 'inline',
    wordWrap: false,
    bslOnly: true,
    sidebarWidth: 260,
    lastDir: '',
    lastFile: '',
  };
  try {
    if (fs.existsSync(PREFS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8'));
      return { ...defaults, ...raw };
    }
  } catch {
    // Используем настройки по умолчанию при ошибке чтения
  }
  return defaults;
}

function savePrefs(patch) {
  const current = loadPrefs();
  const next = { ...current, ...patch };
  try {
    fs.mkdirSync(CONFIG.dataDir, { recursive: true });
    fs.writeFileSync(PREFS_FILE, JSON.stringify(next, null, 2), 'utf8');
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
];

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

function inferWorkspaceRootFromPath(inputPath) {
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
    if (/^[A-ZА-Я]+-\d+/i.test(base)) {
      const wsRoot = chain[i - 1];
      if (isUsableWorkspaceDir(wsRoot)) return wsRoot;
      return chain[i];
    }
  }

  // 2. Если в пути есть выгрузка конфигурации 1С (src/cf или Configuration.xml)
  for (let i = 1; i < chain.length; i++) {
    const dir = chain[i];
    if (
      fs.existsSync(path.join(dir, 'src', 'cf')) ||
      fs.existsSync(path.join(dir, 'Configuration.xml'))
    ) {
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
      META_DIR_MAP[base]
    ) {
      cur = chain[i - 1];
    }
  }
  return cur;
}

function resolveRootDir(prefs, hintPath = '') {
  if (CONFIG.root && fs.existsSync(CONFIG.root)) {
    return path.resolve(CONFIG.root);
  }
  if (prefs?.rootDir && fs.existsSync(prefs.rootDir)) {
    return path.resolve(prefs.rootDir);
  }
  const cwd = process.cwd();
  if (isUsableWorkspaceDir(cwd)) {
    return path.resolve(cwd);
  }
  const inferred = inferWorkspaceRootFromPath(hintPath || prefs?.lastDir || prefs?.lastFile || '');
  if (inferred && fs.existsSync(inferred)) {
    return inferred;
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

// Возвращает единый иерархический список папок (эпики + их подзадачи, выгрузки конфигурации 1С, остальные папки)
function getFolderHierarchy(rootDirInput) {
  const rootDir = path.resolve(rootDirInput || resolveRootDir(loadPrefs()));
  const epics = [];
  const configItems = [];
  const otherDirs = [];

  if (fs.existsSync(rootDir)) {
    // Если сам корень является репозиторием конфигурации 1С
    const rootSrcCf = path.join(rootDir, 'src', 'cf');
    if (fs.existsSync(rootSrcCf)) {
      configItems.push({
        label: `${path.basename(rootDir)} / src/cf`,
        path: rootSrcCf,
        group: 'config',
        level: 0,
      });
      appendConfigSubdirs(configItems, rootSrcCf);
    } else if (fs.existsSync(path.join(rootDir, 'Configuration.xml'))) {
      configItems.push({
        label: path.basename(rootDir),
        path: rootDir,
        group: 'config',
        level: 0,
      });
      appendConfigSubdirs(configItems, rootDir);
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
      if (/^[A-ZА-Я]+-\d+/i.test(ent.name)) {
        epicDirs.push({ name: ent.name, path: fullPath });
      } else if (fs.existsSync(path.join(fullPath, 'src', 'cf'))) {
        const cfPath = path.join(fullPath, 'src', 'cf');
        configItems.push({ label: `${ent.name} / src/cf`, path: cfPath, group: 'config', level: 0 });
        appendConfigSubdirs(configItems, cfPath);
      } else if (fs.existsSync(path.join(fullPath, 'Configuration.xml'))) {
        configItems.push({ label: ent.name, path: fullPath, group: 'config', level: 0 });
        appendConfigSubdirs(configItems, fullPath);
      } else {
        otherDirs.push({ label: ent.name, path: fullPath, group: 'other', level: 0 });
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

  return [
    ...epics,
    ...configItems,
    ...otherDirs,
    { label: `Корень (${path.basename(rootDir) || rootDir})`, path: rootDir, group: 'root', level: 0 },
  ];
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

// Снимки исходного содержимого файлов в рамках сессии (для подсветки правок вне Git)
const sessionSnapshots = new Map();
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
    fs.mkdirSync(CONFIG.dataDir, { recursive: true });
    fs.writeFileSync(DIFF_BASES_FILE, JSON.stringify(data, null, 2), 'utf8');
    diffBasesMtimeMs = fs.statSync(DIFF_BASES_FILE).mtimeMs;
  } catch {
    // Ошибка записи кеша эталонов не должна ломать просмотр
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

// Извлекает относительный путь внутри структуры выгрузки метаданных 1С (начиная с DataProcessors/, CommonModules/ и т. д.)
function extract1CMetaRelPath(resolvedPath) {
  const parts = resolvedPath.split(/[\\/]+/);
  for (let i = 0; i < parts.length - 1; i++) {
    if (META_DIR_MAP[parts[i]] || EXTRA_1C_META_DIRS.has(parts[i])) {
      return parts.slice(i).join(path.sep);
    }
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
function resolveBaseFile(resolvedPath, prefs) {
  syncDiffBasesFromDisk();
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

  const prefBaseDir = typeof prefs?.diffBaseDir === 'string' ? prefs.diffBaseDir.trim() : 'auto';
  if (prefBaseDir === 'none') {
    return {
      basePath: bases[0]?.path || '',
      baseLabel: bases[0]?.label || '',
      bases,
      hadBaseDirs: bases.length > 0,
    };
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

  // 4. Автопоиск выгрузки конфигурации 1С (src/cf / Configuration.xml) в рабочем пространстве (в режиме auto)
  if (prefBaseDir === 'auto' || !prefBaseDir) {
    const rootDir = resolveRootDir(prefs, resolvedPath);
    const folders = getFolderHierarchy(rootDir);
    for (const f of folders) {
      if (f.group === 'config' && f.level === 0) {
        pushBaseDir(f.path);
      }
    }
  }

  const metaRel = extract1CMetaRelPath(resolvedPath);

  for (const cand of candidateDirs) {
    // Не сравниваем каталог с самим собой
    const candLow = cand.dir.toLowerCase();
    if (lowPath.startsWith(candLow + path.sep)) continue;

    const relCandidates = [];
    if (metaRel) {
      relCandidates.push(metaRel);
      relCandidates.push(path.join('code', metaRel));
      relCandidates.push(path.join('src', 'cf', metaRel));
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
    hadBaseDirs: bases.length > 0 || (candidateDirs.length > 0 && Boolean(metaRel)),
  };
}

function parseUnifiedDiffHunks(diffText) {
  const added = [];
  const modified = [];
  const deletedAfter = [];
  const lines = String(diffText || '').split(/\r?\n/);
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
      deletedAfter.push(Math.max(1, newStart));
    }
  }
  return { added, modified, deletedAfter };
}

function computeGitDiff(resolvedPath) {
  try {
    const dir = path.dirname(resolvedPath);
    const base = path.basename(resolvedPath);
    const out = execFileSync(
      'git',
      ['-C', dir, 'diff', '--unified=0', '--no-color', 'HEAD', '--', base],
      { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    if (!out || !out.trim()) return null;
    const parsed = parseUnifiedDiffHunks(out);
    if (
      parsed.added.length === 0 &&
      parsed.modified.length === 0 &&
      parsed.deletedAfter.length === 0
    ) {
      return null;
    }
    return { source: 'git', ...parsed };
  } catch {
    return null;
  }
}

// Читает версию файла из Git HEAD (для режима сравнения Было/Стало в Git-репозиториях)
function readGitHeadContent(resolvedPath) {
  try {
    const dir = path.dirname(resolvedPath);
    const base = path.basename(resolvedPath);
    const prefix = execFileSync('git', ['-C', dir, 'rev-parse', '--show-prefix'], {
      encoding: 'utf8',
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const gitRel = (prefix ? `${prefix}${base}` : base).replace(/\\/g, '/');
    let text = execFileSync('git', ['-C', dir, 'show', `HEAD:${gitRel}`], {
      encoding: 'utf8',
      timeout: 2000,
      maxBuffer: 5 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return text;
  } catch {
    return null;
  }
}

// Строит компактный список выровненных блоков [type, oldStart, oldCount, newStart, newCount] (1-based)
function computeAlignedHunks(oldText, newText) {
  const a = String(oldText || '').replace(/\r\n/g, '\n').split('\n');
  const b = String(newText || '').replace(/\r\n/g, '\n').split('\n');
  const hunks = [];

  if (oldText === newText) {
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
  } else if (aMid.length * bMid.length > 1200000) {
    hunks.push(['mod', prefix + 1, aMid.length, prefix + 1, bMid.length]);
  } else if (aMid.length > 0 && bMid.length > 0) {
    const m = aMid.length;
    const n = bMid.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (aMid[i] === bMid[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    const ops = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        ops.push({ type: 'eq', o: prefix + i + 1, n: prefix + j + 1 });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: 'del', o: prefix + i + 1, n: prefix + j + 1 });
        i++;
      } else {
        ops.push({ type: 'ins', o: prefix + i + 1, n: prefix + j + 1 });
        j++;
      }
    }
    while (i < m) {
      ops.push({ type: 'del', o: prefix + i + 1, n: prefix + j + 1 });
      i++;
    }
    while (j < n) {
      ops.push({ type: 'ins', o: prefix + i + 1, n: prefix + j + 1 });
      j++;
    }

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

  if (suffix > 0) {
    hunks.push(['eq', a.length - suffix + 1, suffix, b.length - suffix + 1, suffix]);
  }
  return hunks;
}

// Вычисляет построчный diff между базовым снимком сессии и текущим содержимым (для файлов вне Git)
function computeSessionDiff(oldText, newText) {
  if (oldText === newText) return null;
  const a = oldText.replace(/\r\n/g, '\n').split('\n');
  const b = newText.replace(/\r\n/g, '\n').split('\n');

  // Срезаем совпадающие начало и конец, чтобы ускорить LCS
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

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);
  const added = [];
  const modified = [];
  const deletedAfter = [];

  if (aMid.length === 0 && bMid.length > 0) {
    for (let i = 0; i < bMid.length; i++) added.push(prefix + i + 1);
    return { source: 'session', added, modified, deletedAfter };
  }
  if (bMid.length === 0 && aMid.length > 0) {
    deletedAfter.push(Math.max(1, prefix));
    return { source: 'session', added, modified, deletedAfter };
  }

  // Защита от квадратичной сложности на очень больших измененных блоках
  if (aMid.length * bMid.length > 1200000) {
    const common = Math.min(aMid.length, bMid.length);
    for (let i = 0; i < common; i++) modified.push(prefix + i + 1);
    for (let i = common; i < bMid.length; i++) added.push(prefix + i + 1);
    return { source: 'session', added, modified, deletedAfter };
  }

  const m = aMid.length;
  const n = bMid.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (aMid[i] === bMid[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aMid[i] === bMid[j]) {
      ops.push({ type: 'eq', line: prefix + j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', line: prefix + j });
      i++;
    } else {
      ops.push({ type: 'ins', line: prefix + j + 1 });
      j++;
    }
  }
  while (i < m) {
    ops.push({ type: 'del', line: prefix + j });
    i++;
  }
  while (j < n) {
    ops.push({ type: 'ins', line: prefix + j + 1 });
    j++;
  }

  // Группируем соседние del + ins в modified, чистые ins в added, чистые del в deletedAfter
  let k = 0;
  while (k < ops.length) {
    if (ops[k].type === 'eq') {
      k++;
      continue;
    }
    const dels = [];
    const ins = [];
    while (k < ops.length && ops[k].type !== 'eq') {
      if (ops[k].type === 'del') dels.push(ops[k].line);
      else ins.push(ops[k].line);
      k++;
    }
    if (dels.length > 0 && ins.length > 0) {
      const common = Math.min(dels.length, ins.length);
      for (let x = 0; x < common; x++) modified.push(ins[x]);
      for (let x = common; x < ins.length; x++) added.push(ins[x]);
    } else if (ins.length > 0) {
      for (const ln of ins) added.push(ln);
    } else if (dels.length > 0) {
      deletedAfter.push(Math.max(1, dels[0]));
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

  if (!sessionSnapshots.has(key)) {
    sessionSnapshots.set(key, content);
  }
  const prevSession = sessionSnapshots.get(key);
  const hasSessionDiff = prevSession !== content;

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
          baseInfo.hadBaseDirs && baseInfo.bases.length === 0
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
        if (baseStat.size <= 400 * 1024) {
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
      if (baseStat.size <= 400 * 1024) {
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
      if (baseInfo.hadBaseDirs) {
        return withMeta({ ...sesDiff, source: 'new_session' }, 'session');
      }
      return withMeta(sesDiff, 'session');
    }
  }
  if (baseInfo.hadBaseDirs) {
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
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error(`Указанный путь не является файлом: ${resolved}`);
  }
  if (stat.size > 400 * 1024) {
    throw new Error('Файл слишком большой для сравнения (лимит 400 КБ)');
  }
  const content = readTextWithoutBom(resolved);
  const key = resolved.toLowerCase();
  const baseInfo = resolveBaseFile(resolved, prefs);

  let effectiveBaseId = baseId || '';
  let baseContent = null;
  let baseLabel = '';
  let basePath = '';

  if (effectiveBaseId === 'git:HEAD') {
    baseContent = readGitHeadContent(resolved);
    baseLabel = 'Git HEAD';
    basePath = 'Git HEAD';
  } else if (effectiveBaseId === 'session') {
    if (sessionSnapshots.has(key)) {
      baseContent = sessionSnapshots.get(key);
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
    const gitText = computeGitDiff(resolved) ? readGitHeadContent(resolved) : null;
    if (gitText !== null) {
      baseContent = gitText;
      baseLabel = 'Git HEAD';
      basePath = 'Git HEAD';
      effectiveBaseId = 'git:HEAD';
    } else if (baseInfo.bases.length > 0) {
      const b = baseInfo.bases[0];
      baseContent = readTextWithoutBom(b.path);
      baseLabel = b.label;
      basePath = b.path;
      effectiveBaseId = b.id;
    } else if (sessionSnapshots.has(key)) {
      baseContent = sessionSnapshots.get(key);
      baseLabel = 'Начало сессии';
      basePath = 'Начало сессии';
      effectiveBaseId = 'session';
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

function readBslFile(filePath, prefsInput = null, preferredBaseId = '') {
  const prefs = prefsInput || loadPrefs();
  const resolved = path.resolve(filePath);
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error(`Указанный путь не является файлом: ${resolved}`);
  }
  if (stat.size > 5 * 1024 * 1024) {
    throw new Error(`Файл слишком большой (${Math.round(stat.size / 1024)} КБ, лимит 5 МБ)`);
  }
  const content = readTextWithoutBom(resolved);
  const lineCount = content.length === 0 ? 0 : content.split(/\r?\n/).length;
  const desc = describe1CModule(resolved);
  const diff = stat.size <= 400 * 1024
    ? getFileDiff(resolved, content, prefs, preferredBaseId)
    : { source: 'none', added: [], modified: [], deletedAfter: [], availableBases: [], activeBaseId: '', hasBase: false };
  return {
    filePath: resolved,
    fileName: path.basename(resolved),
    displayTitle: desc.displayTitle,
    objectTitle: desc.objectTitle,
    moduleTitle: desc.moduleTitle,
    dirPath: path.dirname(resolved),
    ext: path.extname(resolved).toLowerCase(),
    sizeBytes: stat.size,
    lineCount,
    mtime: stat.mtime.toISOString(),
    content,
    diff,
  };
}

function listDirectory(dirPath, bslOnly = true) {
  const resolved = path.resolve(dirPath || resolveRootDir(loadPrefs()));
  const entries = fs.readdirSync(resolved, { withFileTypes: true });
  const dirs = [];
  const files = [];
  const allowedExts = new Set(['.bsl', '.os', '.xml', '.md', '.txt']);

  for (const ent of entries) {
    if (ent.name.startsWith('.') && ent.name !== '.claude') continue;
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      dirs.push({
        name: ent.name,
        path: path.join(resolved, ent.name),
        type: 'dir',
      });
    } else if (ent.isFile()) {
      const ext = path.extname(ent.name).toLowerCase();
      if (bslOnly && ext !== '.bsl' && ext !== '.os') continue;
      if (!bslOnly && !allowedExts.has(ext)) continue;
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

  const parent = path.dirname(resolved);
  return {
    dirPath: resolved,
    parentPath: parent !== resolved ? parent : '',
    entries: [...dirs, ...files],
  };
}

function findBslFiles(startDir, query = '', limit = 150) {
  const resolved = path.resolve(startDir || resolveRootDir(loadPrefs()));
  const q = (query || '').trim().toLowerCase();
  const results = [];
  const maxNodes = 4000;
  let visited = 0;

  function walk(dir, depth) {
    if (results.length >= limit || visited >= maxNodes || depth > 8) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (results.length >= limit || visited >= maxNodes) break;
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

  walk(resolved, 0);
  results.sort((a, b) => a.relPath.localeCompare(b.relPath, 'ru'));
  return {
    rootPath: resolved,
    query,
    truncated: results.length >= limit || visited >= maxNodes,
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
  { name: 'bsl-viewer', version: '1.2.0' },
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

      const dirListing = listDirectory(effectiveDir, prefs.bslOnly);
      const quickFiles = findBslFiles(effectiveDir, '', 120).files;

      // Гарантируем, что все переданные из чата модули есть в списке quickFiles
      const existingSet = new Set(quickFiles.map((q) => q.path.toLowerCase()));
      for (const hf of highlightedFiles) {
        if (!existingSet.has(hf.path.toLowerCase())) {
          quickFiles.unshift({
            name: hf.name,
            relPath: path.relative(effectiveDir, hf.path) || hf.name,
            path: hf.path,
            ext: path.extname(hf.path).toLowerCase(),
            objectTitle: hf.objectTitle,
            moduleTitle: hf.moduleTitle,
            displayTitle: hf.label || hf.displayTitle,
          });
          existingSet.add(hf.path.toLowerCase());
        }
      }

      let fileData = null;
      let deferredLoad = false;

      if (target.filePath) {
        const stat = fs.statSync(target.filePath);
        if (stat.size <= 350 * 1024) {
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
        fromChat,
        highlightedFiles,
        batchTitle: typeof args.title === 'string' ? args.title : '',
        file: fileData,
        deferredLoad,
        targetLine: firstLine,
      };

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
      const listing = listDirectory(args.dirPath, bslOnly);
      const quickFiles = findBslFiles(listing.dirPath, '', 80).files;
      const rootDir = resolveRootDir(prefs, listing.dirPath);
      const folders = getFolderHierarchy(rootDir);
      const selectedFolder = matchSelectedFolder(listing.dirPath, folders);
      savePrefs({ lastDir: listing.dirPath, bslOnly });
      return {
        content: [{ type: 'text', text: `Каталог ${listing.dirPath}: ${listing.entries.length} элементов` }],
        structuredContent: { dirListing: listing, quickFiles, folders, selectedFolder },
      };
    }

    if (name === 'find_bsl_files') {
      const found = findBslFiles(args.dirPath, args.query || '', args.limit || 150);
      return {
        content: [{ type: 'text', text: `Найдено файлов: ${found.files.length}` }],
        structuredContent: found,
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

const transport = new StdioServerTransport();
await server.connect(transport);
