// Работа со структурой метаданных 1С (XML-выгрузка Конфигуратора и 1C:EDT),
// определением корня рабочего пространства и иерархией каталогов.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fsp = fs.promises;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');

export const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.vscode',
  '.idea',
  '__pycache__',
  'dist',
]);

export const VISIBLE_DOT_DIRS = new Set(['.claude', '.agents', '.gemini']);
export const ALLOWED_TEXT_EXTS = new Set(['.bsl', '.os', '.xml', '.md', '.txt', '.json']);
export const CODE_1C_EXTS = new Set(['.bsl', '.os']);

const TECH_PREFIXES = new Set([
  'UTF', 'WIN', 'ISO', 'API', 'HTTP', 'HTTPS', 'SQL', 'XML', 'JSON', 'HTML', 'CSS',
  'XDTO', 'WS', 'BSL', 'EDT', 'GIT', 'MCP', 'SDK', 'CLI', 'TCP', 'UDP', 'TLS', 'SSL',
  'SHA', 'MD', 'CP', 'KOI', 'DOS', 'MAC', 'ARM', 'X86', 'AMD', 'CPU', 'GPU', 'RAM',
  'RFC', 'ANSI', 'ASCII', 'OEM', 'BOM', 'CRLF', 'LF', 'PDF', 'PNG', 'JPG', 'SVG',
]);

export const CONFIG_SUBDIRS = [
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

export const META_DIR_MAP = {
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

export const EXTRA_1C_META_DIRS = new Set([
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

export const ROOT_CONFIG_MODULES = new Set([
  'sessionmodule.bsl',
  'managedapplicationmodule.bsl',
  'ordinaryapplicationmodule.bsl',
  'externalconnectionmodule.bsl',
]);

export const MODULE_NAME_MAP = {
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

export async function pathExists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function safeStat(p) {
  try {
    return await fsp.stat(p);
  } catch {
    return null;
  }
}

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

const CONFIG_CACHE_TTL_MS = 30000;
const insideConfigCache = new Map();
const inferredRootCache = new Map();

// Распознает корень конфигурации 1С (XML-выгрузка или проект 1C:EDT) внутри каталога
export async function detectConfigRoot(dirPath) {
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

  // Проверяем все маркеры параллельно (снижает задержку на сетевых SMB-папках в 5 раз)
  const checks = await Promise.all(candidates.map((c) => pathExists(c.marker)));
  for (let i = 0; i < candidates.length; i++) {
    if (checks[i]) {
      const c = candidates[i];
      return { configRoot: c.configRoot, format: c.format, labelSuffix: c.labelSuffix };
    }
  }
  const srcCf = path.join(resolved, 'src', 'cf');
  const st = await safeStat(srcCf);
  if (st && st.isDirectory()) {
    return { configRoot: srcCf, format: 'xml', labelSuffix: 'src/cf' };
  }
  return null;
}

// Проверяет, находится ли файл внутри любого проекта конфигурации 1С (XML или 1C:EDT) с кешем по каталогу
export async function isInsideConfigOrEdtProject(filePath) {
  if (!filePath) return false;
  let cur = path.resolve(filePath);
  const dirKey = path.dirname(cur).toLowerCase();
  const cached = insideConfigCache.get(dirKey);
  if (cached && Date.now() - cached.ts < CONFIG_CACHE_TTL_MS) {
    return cached.value;
  }

  const st = await safeStat(cur);
  if (st && st.isFile()) {
    cur = path.dirname(cur);
  } else if (!st) {
    cur = path.dirname(cur);
  }
  let result = false;
  while (true) {
    const [hasXml, hasMdo] = await Promise.all([
      pathExists(path.join(cur, 'Configuration.xml')),
      pathExists(path.join(cur, 'Configuration', 'Configuration.mdo')),
    ]);
    if (hasXml || hasMdo) {
      result = true;
      break;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  if (insideConfigCache.size > 500) insideConfigCache.clear();
  insideConfigCache.set(dirKey, { ts: Date.now(), value: result });
  return result;
}

async function isUsableWorkspaceDir(dirPath) {
  if (!dirPath) return false;
  const resolved = path.resolve(dirPath);
  if (!(await pathExists(resolved))) return false;
  const low = resolved.toLowerCase();
  if (low === PLUGIN_ROOT.toLowerCase()) return false;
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

export async function inferWorkspaceRootFromPath(inputPath) {
  if (!inputPath) return '';
  const resolved = path.resolve(inputPath);
  const cacheKey = resolved.toLowerCase();
  const cached = inferredRootCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CONFIG_CACHE_TTL_MS) {
    return cached.value;
  }
  const st = await safeStat(resolved);
  if (!st) return '';
  let cur = st.isFile() ? path.dirname(resolved) : resolved;

  const chain = [];
  let p = cur;
  while (true) {
    chain.unshift(p);
    const parent = path.dirname(p);
    if (parent === p) break;
    p = parent;
  }

  let result = cur;
  let decided = false;

  for (let i = 1; i < chain.length; i++) {
    const base = path.basename(chain[i]);
    if (isTaskFolderName(base)) {
      const wsRoot = chain[i - 1];
      result = (await isUsableWorkspaceDir(wsRoot)) ? wsRoot : chain[i];
      decided = true;
      break;
    }
  }

  if (!decided) {
    for (let i = 1; i < chain.length; i++) {
      const dir = chain[i];
      if (await detectConfigRoot(dir)) {
        const parent = chain[i - 1];
        const grandParent = i >= 2 ? chain[i - 2] : parent;
        result = grandParent !== parent && (await isUsableWorkspaceDir(parent)) ? parent : dir;
        decided = true;
        break;
      }
    }
  }

  if (!decided) {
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
    result = cur;
  }

  if (inferredRootCache.size > 500) inferredRootCache.clear();
  inferredRootCache.set(cacheKey, { ts: Date.now(), value: result });
  return result;
}

export async function resolveRootDir(prefs, hintPath = '', configuredRoot = '') {
  if (configuredRoot && (await pathExists(configuredRoot))) {
    return path.resolve(configuredRoot);
  }
  if (prefs?.rootDir && (await pathExists(prefs.rootDir))) {
    return path.resolve(prefs.rootDir);
  }
  if (hintPath && (await pathExists(hintPath))) {
    const inferredHint = await inferWorkspaceRootFromPath(hintPath);
    if (inferredHint && (await pathExists(inferredHint))) {
      return inferredHint;
    }
  }
  const cwd = process.cwd();
  if (await isUsableWorkspaceDir(cwd)) {
    return path.resolve(cwd);
  }
  const inferredLast = await inferWorkspaceRootFromPath(prefs?.lastDir || prefs?.lastFile || '');
  if (inferredLast && (await pathExists(inferredLast))) {
    return inferredLast;
  }
  return os.homedir();
}

async function appendConfigSubdirs(configItems, baseDir) {
  const checks = await Promise.all(
    CONFIG_SUBDIRS.map(async (sub) => {
      const sp = path.join(baseDir, sub);
      return (await pathExists(sp)) ? { label: sub, path: sp, group: 'config', level: 1 } : null;
    })
  );
  for (const item of checks) {
    if (item) configItems.push(item);
  }
}

const folderHierarchyCache = new Map();
const FOLDER_CACHE_TTL_MS = 30000;

export async function getChildFolders(parentDir) {
  const resolved = path.resolve(parentDir);
  const folders = [];
  try {
    const entries = await fsp.readdir(resolved, { withFileTypes: true });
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

export async function getFolderHierarchy(rootDirInput) {
  const rootDir = path.resolve(rootDirInput);
  const cacheKey = rootDir.toLowerCase();
  const cached = folderHierarchyCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < FOLDER_CACHE_TTL_MS) {
    return cached.items;
  }
  const epics = [];
  const configItems = [];
  const otherDirs = [];

  if (await pathExists(rootDir)) {
    const rootCfg = await detectConfigRoot(rootDir);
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
      await appendConfigSubdirs(configItems, rootCfg.configRoot);
    }

    let entries = [];
    try {
      entries = await fsp.readdir(rootDir, { withFileTypes: true });
    } catch {
      entries = [];
    }

    const epicDirs = [];
    const nonEpicDirs = [];
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('.') || SKIP_DIRS.has(ent.name)) continue;
      const fullPath = path.join(rootDir, ent.name);
      if (isTaskFolderName(ent.name)) {
        epicDirs.push({ name: ent.name, path: fullPath });
      } else {
        nonEpicDirs.push({ name: ent.name, path: fullPath });
      }
    }

    // Параллельно проверяем non-epic папки на маркеры конфигурации (ускоряет SMB в несколько раз)
    const BATCH = 16;
    for (let i = 0; i < nonEpicDirs.length; i += BATCH) {
      const chunk = nonEpicDirs.slice(i, i + BATCH);
      const cfgs = await Promise.all(chunk.map((d) => detectConfigRoot(d.path)));
      for (let j = 0; j < chunk.length; j++) {
        const d = chunk[j];
        const subCfg = cfgs[j];
        if (subCfg) {
          const lbl = subCfg.labelSuffix ? `${d.name} / ${subCfg.labelSuffix}` : d.name;
          configItems.push({ label: lbl, path: subCfg.configRoot, group: 'config', level: 0 });
          await appendConfigSubdirs(configItems, subCfg.configRoot);
        } else {
          otherDirs.push({ label: d.name, path: d.path, group: 'other', level: 0 });
        }
      }
    }

    epicDirs.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    for (let i = 0; i < epicDirs.length; i += BATCH) {
      const chunk = epicDirs.slice(i, i + BATCH);
      const childLists = await Promise.all(chunk.map((ep) => getChildFolders(ep.path)));
      for (let j = 0; j < chunk.length; j++) {
        const ep = chunk[j];
        epics.push({ label: ep.name, path: ep.path, group: 'epics', level: 0 });
        for (const ch of childLists[j]) {
          epics.push({ label: ch.label, path: ch.path, group: 'epics', level: 1 });
        }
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

export function matchSelectedFolder(currentDir, folders) {
  const normCur = path.resolve(currentDir || '').toLowerCase();
  let best = '';
  let bestLen = -1;
  for (const item of folders || []) {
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

export function describe1CModule(filePath) {
  const norm = path.resolve(filePath);
  const parts = norm.split(/[\\/]+/);
  const baseName = parts[parts.length - 1] || '';
  const lowBase = baseName.toLowerCase();

  let objectTitle = '';
  let moduleTitle = '';
  let isCommonModule = false;

  for (let i = 0; i < parts.length - 1; i++) {
    const ruKind = META_DIR_MAP[parts[i]];
    if (ruKind && parts[i + 1] && parts[i + 1] !== 'Ext') {
      objectTitle = `${ruKind}.${parts[i + 1]}`;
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

// Двустороннее сопоставление путей между XML-выгрузкой Конфигуратора (Ext/) и 1C:EDT
export function buildMetaRelVariants(metaRel) {
  if (!metaRel) return [];
  const norm = metaRel.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = norm.split('/');
  const variants = new Set([norm]);

  if (parts.length === 2 && ROOT_CONFIG_MODULES.has(parts[1].toLowerCase())) {
    if (parts[0].toLowerCase() === 'ext') {
      variants.add(`Configuration/${parts[1]}`);
    } else if (parts[0].toLowerCase() === 'configuration') {
      variants.add(`Ext/${parts[1]}`);
    }
    return Array.from(variants).map((v) => v.split('/').join(path.sep));
  }

  if (parts[0] === 'CommonForms' && parts.length >= 3) {
    const formName = parts[1];
    const file = parts[parts.length - 1];
    variants.add(`CommonForms/${formName}/Ext/Form/${file}`);
    variants.add(`CommonForms/${formName}/${file}`);
    return Array.from(variants).map((v) => v.split('/').join(path.sep));
  }

  if (parts[0] === 'CommonCommands' && parts.length >= 3) {
    const cmdName = parts[1];
    const file = parts[parts.length - 1];
    variants.add(`CommonCommands/${cmdName}/Ext/${file}`);
    variants.add(`CommonCommands/${cmdName}/${file}`);
    return Array.from(variants).map((v) => v.split('/').join(path.sep));
  }

  const formsIdx = parts.indexOf('Forms');
  if (formsIdx >= 2 && parts[formsIdx + 1]) {
    const prefix = parts.slice(0, formsIdx + 2).join('/');
    const file = parts[parts.length - 1];
    variants.add(`${prefix}/Ext/Form/${file}`);
    variants.add(`${prefix}/${file}`);
    return Array.from(variants).map((v) => v.split('/').join(path.sep));
  }

  const cmdsIdx = parts.indexOf('Commands');
  if (cmdsIdx >= 2 && parts[cmdsIdx + 1]) {
    const prefix = parts.slice(0, cmdsIdx + 2).join('/');
    const file = parts[parts.length - 1];
    variants.add(`${prefix}/Ext/${file}`);
    variants.add(`${prefix}/${file}`);
    return Array.from(variants).map((v) => v.split('/').join(path.sep));
  }

  if (parts.length >= 3) {
    const prefix = `${parts[0]}/${parts[1]}`;
    const file = parts[parts.length - 1];
    variants.add(`${prefix}/Ext/${file}`);
    variants.add(`${prefix}/${file}`);
  }

  return Array.from(variants).map((v) => v.split('/').join(path.sep));
}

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

export function formatBaseLabel(basePath, baseDirUsed = '') {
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

export async function findCommonDirectory(filePaths, folders) {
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
      if (!(await pathExists(common))) common = dirs[0];
    }
  }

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
