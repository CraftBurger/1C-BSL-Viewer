// Асинхронные файловые операции, поиск эталонов, расчет diff/сравнения и сканирование каталогов.

import fs from 'node:fs';
import path from 'node:path';
import {
  computeAlignedHunks,
  computeSessionDiff,
  normalizeLineEndings,
} from './myers-diff.mjs';
import {
  batchGitStatuses,
  canonicalizePath,
  computeGitDiff,
  findGitRoot,
  isFileInGitHead,
  isGitUntracked,
  readGitHeadContent,
} from './git-service.mjs';
import {
  ALLOWED_TEXT_EXTS,
  CODE_1C_EXTS,
  SKIP_DIRS,
  VISIBLE_DOT_DIRS,
  buildMetaRelVariants,
  describe1CModule,
  extract1CMetaRelPath,
  formatBaseLabel,
  getFolderHierarchy,
  is1CCodeFile,
  isAllowedTextFile,
  isInsideConfigOrEdtProject,
  pathExists,
  resolveRootDir,
  safeStat,
} from './workspace-1c.mjs';

const fsp = fs.promises;

// Максимальный размер файла для расчета diff и режима Сравнить (2 МБ)
export const MAX_DIFF_SIZE_BYTES = 2 * 1024 * 1024;
const MAX_READ_FILE_BYTES = 5 * 1024 * 1024;

export async function readTextWithoutBom(filePath) {
  let text = await fsp.readFile(filePath, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  return text;
}

export function createFileService({ store, configuredRoot = '' }) {
  async function resolveBaseFile(resolvedPath, prefs) {
    await store.syncDiffBasesFromDisk();
    const prefBaseDir = typeof prefs?.diffBaseDir === 'string' ? prefs.diffBaseDir.trim() : 'auto';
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

    const pushFoundBase = async (fullCand, baseDirUsed = '') => {
      if (!fullCand) return;
      const norm = path.resolve(fullCand);
      const low = norm.toLowerCase();
      if (low === lowPath || seenBasePaths.has(low)) return;
      const st = await safeStat(norm);
      if (st && st.isFile()) {
        seenBasePaths.add(low);
        bases.push({
          id: `base:${norm}`,
          path: norm,
          label: formatBaseLabel(norm, baseDirUsed),
        });
      }
    };

    // 1. Явно заданный basePath для конкретного файла
    const explicitBase = store.getFileBasePath(lowPath);
    if (explicitBase) {
      await pushFoundBase(explicitBase);
    }

    const candidateDirs = [];
    const seenDirs = new Set();
    const pushBaseDir = async (d, relRoot = '') => {
      if (!d) return;
      const norm = path.resolve(d);
      const low = norm.toLowerCase();
      if (seenDirs.has(low) || !(await pathExists(norm))) return;
      seenDirs.add(low);
      candidateDirs.push({ dir: norm, relRoot });
    };

    // 2. Вручную выбранная пользователем базовая папка в Настройках
    if (prefBaseDir && prefBaseDir !== 'auto') {
      await pushBaseDir(prefBaseDir);
    }

    // 3. Базовые каталоги, переданные из чата (baseDirs) для папки задачи
    const matchedEntries = [];
    for (const [dirKey, baseList] of store.getDirBaseDirsEntries()) {
      if (lowPath === dirKey || lowPath.startsWith(dirKey + path.sep)) {
        matchedEntries.push({ dirKey, baseList });
      }
    }
    matchedEntries.sort((a, b) => b.dirKey.length - a.dirKey.length);
    for (const entry of matchedEntries) {
      for (const bd of entry.baseList) {
        await pushBaseDir(bd, entry.dirKey);
      }
    }

    // 4. Автопоиск выгрузки конфигурации 1С / EDT в рабочем пространстве (в режиме auto).
    // Если для задачи уже переданы явные эталоны (basePath / baseDirs), не тратим время на сканирование рабочего корня (критично для SMB).
    if ((prefBaseDir === 'auto' || !prefBaseDir) && candidateDirs.length === 0 && bases.length === 0) {
      if (!(await isInsideConfigOrEdtProject(resolvedPath))) {
        const rootDir = await resolveRootDir(prefs, resolvedPath, configuredRoot);
        const folders = await getFolderHierarchy(rootDir);
        const configFolders = folders.filter((f) => f.group === 'config' && f.level === 0);
        const isInsideAnyConfig = configFolders.some((f) => {
          const cfgLow = path.resolve(f.path).toLowerCase();
          return lowPath === cfgLow || lowPath.startsWith(cfgLow + path.sep);
        });
        if (!isInsideAnyConfig) {
          for (const f of configFolders) {
            await pushBaseDir(f.path);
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
        await pushFoundBase(fullCand, cand.dir);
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

  async function getFileDiff(resolvedPath, content, prefs, preferredBaseId = '') {
    const key = resolvedPath.toLowerCase();
    const gitRoot = await findGitRoot(resolvedPath);
    const [baseInfo, gitDiff, gitUntracked] = await Promise.all([
      resolveBaseFile(resolvedPath, prefs),
      gitRoot ? computeGitDiff(resolvedPath) : Promise.resolve(null),
      gitRoot ? isGitUntracked(resolvedPath) : Promise.resolve(false),
    ]);
    const gitNew = !gitDiff && Boolean(gitUntracked);
    const isNewFile = gitNew || (baseInfo.hadBaseDirs && baseInfo.bases.length === 0);

    let prevSession = store.getSessionSnapshot(key);
    if (prevSession === undefined) {
      store.setSessionSnapshot(key, content);
      prevSession = content;
    }
    const hasSessionDiff = normalizeLineEndings(prevSession) !== normalizeLineEndings(content);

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

    if (preferredBaseId) {
      if (preferredBaseId === 'git:HEAD' && gitDiff) {
        return withMeta(gitDiff, 'git:HEAD');
      }
      if (preferredBaseId === 'session' && hasSessionDiff) {
        const sesDiff = computeSessionDiff(prevSession, content);
        if (sesDiff) {
          return withMeta(
            isNewFile ? { ...sesDiff, source: 'new_session' } : sesDiff,
            'session'
          );
        }
      }
      const chosen = baseInfo.bases.find((b) => b.id === preferredBaseId || b.path === preferredBaseId);
      if (chosen) {
        try {
          const baseStat = await fsp.stat(chosen.path);
          if (baseStat.size <= MAX_DIFF_SIZE_BYTES) {
            const baseContent = await readTextWithoutBom(chosen.path);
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
          // Ошибка чтения выбранного эталона -> переходим к стандартному приоритету
        }
      }
    }

    if (gitDiff) {
      return withMeta(gitDiff, 'git:HEAD');
    }

    if (baseInfo.bases.length > 0) {
      const firstBase = baseInfo.bases[0];
      try {
        const baseStat = await fsp.stat(firstBase.path);
        if (baseStat.size <= MAX_DIFF_SIZE_BYTES) {
          const baseContent = await readTextWithoutBom(firstBase.path);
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

  async function getFileCompare(filePath, baseId = '', prefsInput = null) {
    const prefs = prefsInput || (await store.loadPrefs());
    const resolved = path.resolve(filePath);
    if (!isAllowedTextFile(resolved)) {
      throw new Error(`Неподдерживаемый тип файла для сравнения: ${path.basename(resolved)}`);
    }
    const stat = await fsp.stat(resolved);
    if (!stat.isFile()) {
      throw new Error(`Указанный путь не является файлом: ${resolved}`);
    }
    if (stat.size > MAX_DIFF_SIZE_BYTES) {
      throw new Error('Файл слишком большой для сравнения (лимит 2 МБ)');
    }
    const content = await readTextWithoutBom(resolved);
    const key = resolved.toLowerCase();
    const baseInfo = await resolveBaseFile(resolved, prefs);

    let effectiveBaseId = baseId || '';
    let baseContent = null;
    let baseLabel = '';
    let basePath = '';

    const loadGitHeadOrThrow = async () => {
      const headText = await readGitHeadContent(resolved);
      if (headText !== null) return headText;
      if (await isFileInGitHead(resolved)) {
        throw new Error('Не удалось прочитать исходную версию файла из Git HEAD');
      }
      return '';
    };

    if (effectiveBaseId === 'git:HEAD') {
      baseContent = await loadGitHeadOrThrow();
      baseLabel = 'Git HEAD';
      basePath = 'Git HEAD';
    } else if (effectiveBaseId === 'session') {
      const snap = store.getSessionSnapshot(key);
      if (snap !== undefined) {
        baseContent = snap;
        baseLabel = 'Начало сессии';
        basePath = 'Начало сессии';
      }
    } else if (effectiveBaseId) {
      const matched = baseInfo.bases.find((b) => b.id === effectiveBaseId || b.path === effectiveBaseId);
      const targetPath = matched ? matched.path : effectiveBaseId.replace(/^base:/, '');
      const st = targetPath ? await safeStat(targetPath) : null;
      if (st && st.isFile()) {
        baseContent = await readTextWithoutBom(targetPath);
        baseLabel = matched ? matched.label : formatBaseLabel(targetPath);
        basePath = targetPath;
        effectiveBaseId = `base:${path.resolve(targetPath)}`;
      }
    }

    if (baseContent === null) {
      const hasGitDiff = Boolean(await computeGitDiff(resolved));
      if (hasGitDiff) {
        baseContent = await loadGitHeadOrThrow();
        baseLabel = 'Git HEAD';
        basePath = 'Git HEAD';
        effectiveBaseId = 'git:HEAD';
      } else if (baseInfo.bases.length > 0) {
        const b = baseInfo.bases[0];
        baseContent = await readTextWithoutBom(b.path);
        baseLabel = b.label;
        basePath = b.path;
        effectiveBaseId = b.id;
      } else {
        const snap = store.getSessionSnapshot(key);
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

  async function getFileChangeStatus(
    resolvedPath,
    prefs,
    gitDirtyRelSet = null,
    gitRootForBatch = '',
    gitUntrackedRelSet = null
  ) {
    try {
      const stat = await fsp.stat(resolvedPath);
      if (!stat.isFile() || stat.size > MAX_DIFF_SIZE_BYTES) return 'none';
      const key = resolvedPath.toLowerCase();
      let isGitNew = false;

      if (gitDirtyRelSet && gitRootForBatch) {
        const canonFile = await canonicalizePath(resolvedPath);
        const rel = path.relative(gitRootForBatch, canonFile).replace(/\\/g, '/').toLowerCase();
        if (gitDirtyRelSet.has(rel)) return 'changed';
        if (gitUntrackedRelSet && gitUntrackedRelSet.has(rel)) isGitNew = true;
      } else {
        if (await computeGitDiff(resolvedPath)) return 'changed';
        if (await isGitUntracked(resolvedPath)) isGitNew = true;
      }

      if (isGitNew) {
        const snap = store.getSessionSnapshot(key);
        if (snap !== undefined) {
          const content = await readTextWithoutBom(resolvedPath);
          if (normalizeLineEndings(snap) !== normalizeLineEndings(content)) return 'new_session';
        }
        return 'new';
      }

      const baseInfo = await resolveBaseFile(resolvedPath, prefs);
      const snap = store.getSessionSnapshot(key);
      let contentNorm = null;
      const getContentNorm = async () => {
        if (contentNorm === null) {
          contentNorm = normalizeLineEndings(await readTextWithoutBom(resolvedPath));
        }
        return contentNorm;
      };

      if (baseInfo.bases.length > 0) {
        const firstBase = baseInfo.bases[0];
        const baseStat = await fsp.stat(firstBase.path);
        if (baseStat.size <= MAX_DIFF_SIZE_BYTES) {
          const [curNorm, baseContentNorm] = await Promise.all([
            getContentNorm(),
            readTextWithoutBom(firstBase.path).then(normalizeLineEndings),
          ]);
          return baseContentNorm !== curNorm ? 'changed' : 'none';
        }
      }

      if (snap !== undefined) {
        const curNorm = await getContentNorm();
        if (normalizeLineEndings(snap) !== curNorm) {
          return baseInfo.hadBaseDirs ? 'new_session' : 'changed';
        }
      }
      if (baseInfo.hadBaseDirs) return 'new';
      return 'none';
    } catch {
      return 'none';
    }
  }

  async function attachChangeStatuses(fileList, prefs, maxCount = 200) {
    if (!Array.isArray(fileList) || fileList.length === 0 || fileList.length > maxCount) return;
    const { dirtyByRoot, untrackedByRoot } = await batchGitStatuses(fileList);

    await Promise.all(
      fileList.map(async (item) => {
        if (!item || !item.path || (item.type && item.type !== 'file')) return;
        const gr = await findGitRoot(item.path);
        const dirtySet = gr ? dirtyByRoot.get(gr.toLowerCase()) || null : null;
        const untrackedSet = gr ? untrackedByRoot.get(gr.toLowerCase()) || null : null;
        item.changeStatus = await getFileChangeStatus(item.path, prefs, dirtySet, gr, untrackedSet);
      })
    );
  }

  async function readBslFile(filePath, prefsInput = null, preferredBaseId = '') {
    const prefs = prefsInput || (await store.loadPrefs());
    const resolved = path.resolve(filePath);
    if (!isAllowedTextFile(resolved)) {
      throw new Error(
        `Неподдерживаемый тип файла: ${path.basename(resolved)} (допустимы .bsl, .os, .xml, .md, .txt, .json)`
      );
    }
    const stat = await fsp.stat(resolved);
    if (!stat.isFile()) {
      throw new Error(`Указанный путь не является файлом: ${resolved}`);
    }
    if (stat.size > MAX_READ_FILE_BYTES) {
      throw new Error(`Файл слишком большой (${Math.round(stat.size / 1024)} КБ, лимит 5 МБ)`);
    }
    const content = await readTextWithoutBom(resolved);
    const lineCount = content.length === 0 ? 0 : normalizeLineEndings(content).split('\n').length;
    const desc = describe1CModule(resolved);
    const ext = path.extname(resolved).toLowerCase();
    const diff =
      stat.size <= MAX_DIFF_SIZE_BYTES
        ? await getFileDiff(resolved, content, prefs, preferredBaseId)
        : {
            source: 'none',
            added: [],
            modified: [],
            deletedAfter: [],
            availableBases: [],
            activeBaseId: '',
            hasBase: false,
          };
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

  async function listDirectory(dirPath, bslOnly = true, maxEntries = 200, query = '') {
    const fallbackRoot = await resolveRootDir(await store.loadPrefs(), '', configuredRoot);
    const resolved = path.resolve(dirPath || fallbackRoot);
    const entries = await fsp.readdir(resolved, { withFileTypes: true });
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
        const st = await safeStat(path.join(resolved, ent.name));
        files.push({
          name: ent.name,
          path: path.join(resolved, ent.name),
          type: 'file',
          ext,
          size: st ? st.size : 0,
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

  async function findBslFiles(startDir, query = '', limit = 200) {
    const fallbackRoot = await resolveRootDir(await store.loadPrefs(), '', configuredRoot);
    const resolved = path.resolve(startDir || fallbackRoot);
    const q = (query || '').trim().toLowerCase();
    const unlimited = limit === 0;
    const effectiveLimit = unlimited ? 15000 : Math.max(20, Number(limit) || 200);
    const maxNodes = unlimited || q ? 25000 : 12000;
    const results = [];
    let visited = 0;
    let totalFound = 0;

    async function walk(dir, depth) {
      if (visited >= maxNodes || depth > 8) return;
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (visited >= maxNodes) break;
        visited++;
        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(ent.name) || ent.name.startsWith('.')) continue;
          await walk(path.join(dir, ent.name), depth + 1);
        } else if (ent.isFile()) {
          const ext = path.extname(ent.name).toLowerCase();
          if (!CODE_1C_EXTS.has(ext)) continue;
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

    await walk(resolved, 0);
    results.sort((a, b) => a.relPath.localeCompare(b.relPath, 'ru'));
    return {
      rootPath: resolved,
      query: q,
      totalFound,
      truncated: totalFound > results.length || visited >= maxNodes,
      files: results,
    };
  }

  async function resolveInitialTarget(inputPath, prefs, rootDir) {
    if (inputPath && (await pathExists(inputPath))) {
      const resolved = path.resolve(inputPath);
      const stat = await fsp.stat(resolved);
      if (stat.isFile()) {
        return { filePath: resolved, dirPath: path.dirname(resolved) };
      }
      if (stat.isDirectory()) {
        const found = await findBslFiles(resolved, '', 50);
        return {
          filePath: found.files.length > 0 ? found.files[0].path : '',
          dirPath: resolved,
          quickFiles: found.files,
        };
      }
    }

    if (prefs.lastFile && (await pathExists(prefs.lastFile))) {
      const dir =
        prefs.lastDir && (await pathExists(prefs.lastDir))
          ? prefs.lastDir
          : path.dirname(prefs.lastFile);
      return { filePath: prefs.lastFile, dirPath: dir };
    }

    const effectiveRoot = rootDir || (await resolveRootDir(prefs, '', configuredRoot));
    const folders = await getFolderHierarchy(effectiveRoot);
    const startDir = folders.length > 0 ? folders[0].path : effectiveRoot;
    if (await pathExists(startDir)) {
      const found = await findBslFiles(startDir, '', 50);
      return {
        filePath: found.files.length > 0 ? found.files[0].path : '',
        dirPath: startDir,
        quickFiles: found.files,
      };
    }
    return { filePath: '', dirPath: effectiveRoot, quickFiles: [] };
  }

  async function statPath(rawTarget) {
    const raw = typeof rawTarget === 'string' ? rawTarget.trim() : '';
    if (!raw) {
      return { exists: false, type: 'none' };
    }
    const resolved = path.resolve(raw);
    const st = await safeStat(resolved);
    if (!st) {
      return { exists: false, type: 'none', path: resolved };
    }
    return {
      exists: true,
      type: st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other',
      path: resolved,
      sizeBytes: st.size,
      mtime: st.mtime.toISOString(),
    };
  }

  return {
    resolveBaseFile,
    getFileDiff,
    getFileCompare,
    getFileChangeStatus,
    attachChangeStatuses,
    readBslFile,
    listDirectory,
    findBslFiles,
    resolveInitialTarget,
    statPath,
  };
}
