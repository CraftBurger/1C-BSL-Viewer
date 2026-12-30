// Асинхронный сервис работы с Git: канонизация путей, поддержка worktree/submodule,
// кеширование по (mtime, size, HEAD/index/ref/packed-refs) и пакетный git status.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseUnifiedDiffHunks } from './myers-diff.mjs';
import { pathExists, safeStat } from './workspace-1c.mjs';

const fsp = fs.promises;
const execFileAsync = promisify(execFile);

const MAX_GIT_CACHE_ENTRIES = 500;
const REALPATH_CACHE_TTL_MS = 30000;
const realpathCache = new Map();
const gitRootCache = new Map();
const gitDiffCache = new Map();
const gitUntrackedCache = new Map();

function setBoundedMap(map, key, value, maxSize = MAX_GIT_CACHE_ENTRIES) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, value);
}

// Канонизирует путь с учетом реального регистра файловой системы (с кешированием на 30 сек)
export async function canonicalizePath(inputPath) {
  const resolved = path.resolve(inputPath);
  const key = resolved.toLowerCase();
  const cached = realpathCache.get(key);
  if (cached && Date.now() - cached.ts < REALPATH_CACHE_TTL_MS) {
    return cached.value;
  }
  let value = resolved;
  try {
    if (typeof fsp.realpath === 'function') {
      value = await fsp.realpath(resolved);
    }
  } catch {
    value = resolved;
  }
  setBoundedMap(realpathCache, key, { ts: Date.now(), value }, 1000);
  return value;
}

export async function findGitRoot(filePath) {
  const rawDir = path.dirname(path.resolve(filePath));
  const rawLow = rawDir.toLowerCase();
  if (gitRootCache.has(rawLow)) {
    return gitRootCache.get(rawLow);
  }
  const canon = await canonicalizePath(filePath);
  let cur = path.dirname(canon);
  const visited = [rawLow];
  while (true) {
    const low = cur.toLowerCase();
    if (gitRootCache.has(low)) {
      const found = gitRootCache.get(low);
      for (const v of visited) setBoundedMap(gitRootCache, v, found);
      return found;
    }
    visited.push(low);
    if (await pathExists(path.join(cur, '.git'))) {
      const canonRoot = await canonicalizePath(cur);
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

// Разрешает реальный gitDir и commonDir (включая worktree и submodule, где .git - текстовый файл)
export async function resolveGitDirs(gitRoot) {
  const dotGit = path.join(gitRoot, '.git');
  const st = await safeStat(dotGit);
  if (st && st.isDirectory()) {
    return { gitDir: dotGit, commonDir: dotGit };
  }
  if (st && st.isFile()) {
    try {
      const content = (await fsp.readFile(dotGit, 'utf8')).trim();
      const m = content.match(/^gitdir:\s*(.+)$/im);
      if (m) {
        const gitDir = path.resolve(gitRoot, m[1].trim());
        let commonDir = gitDir;
        const commonFile = path.join(gitDir, 'commondir');
        if (await pathExists(commonFile)) {
          const relCommon = (await fsp.readFile(commonFile, 'utf8')).trim();
          if (relCommon) commonDir = path.resolve(gitDir, relCommon);
        }
        return { gitDir, commonDir };
      }
    } catch {
      // Игнорируем ошибку разбора файла .git
    }
  }
  return { gitDir: dotGit, commonDir: dotGit };
}

async function safeMtimeMs(filePath) {
  const st = await safeStat(filePath);
  return st ? st.mtimeMs : 0;
}

// Штамп репозитория: HEAD + index + текущая ветка (refs/heads/...) + packed-refs
export async function getGitRepoStamp(gitRoot) {
  try {
    const { gitDir, commonDir } = await resolveGitDirs(gitRoot);
    const headPath = path.join(gitDir, 'HEAD');
    const [headMtime, idxMtime, packedCommon, packedLocal] = await Promise.all([
      safeMtimeMs(headPath),
      safeMtimeMs(path.join(gitDir, 'index')),
      safeMtimeMs(path.join(commonDir, 'packed-refs')),
      safeMtimeMs(path.join(gitDir, 'packed-refs')),
    ]);
    let refMtime = 0;
    try {
      const headText = (await fsp.readFile(headPath, 'utf8')).trim();
      const m = headText.match(/^ref:\s*(.+)$/i);
      if (m) {
        const refRel = m[1].trim();
        refMtime =
          (await safeMtimeMs(path.join(gitDir, refRel))) ||
          (await safeMtimeMs(path.join(commonDir, refRel)));
      }
    } catch {
      // Игнорируем ошибку чтения HEAD
    }
    return `${headMtime}:${idxMtime}:${refMtime}:${packedCommon || packedLocal}`;
  } catch {
    return '';
  }
}

export async function computeGitDiff(resolvedPath) {
  const canonPath = await canonicalizePath(resolvedPath);
  const gitRoot = await findGitRoot(canonPath);
  if (!gitRoot) return null;

  const key = canonPath.toLowerCase();
  const fileStat = await safeStat(canonPath);
  if (!fileStat) return null;

  const repoStamp = await getGitRepoStamp(gitRoot);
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
    const { stdout } = await execFileAsync(
      'git',
      ['-C', gitRoot, '-c', 'core.quotepath=false', 'diff', '--unified=0', '--no-color', 'HEAD', '--', rel],
      { encoding: 'utf8', timeout: 2500, maxBuffer: 5 * 1024 * 1024 }
    );
    if (stdout && stdout.trim()) {
      const parsed = parseUnifiedDiffHunks(stdout);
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

export async function isGitUntracked(resolvedPath) {
  const canonPath = await canonicalizePath(resolvedPath);
  const gitRoot = await findGitRoot(canonPath);
  if (!gitRoot) return false;

  const key = canonPath.toLowerCase();
  const fileStat = await safeStat(canonPath);
  if (!fileStat) return false;

  const repoStamp = await getGitRepoStamp(gitRoot);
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
    const { stdout } = await execFileAsync(
      'git',
      ['-C', gitRoot, '-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '--', rel],
      { encoding: 'utf8', timeout: 1500 }
    );
    untracked = Boolean(stdout && stdout.trim());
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

export async function isFileInGitHead(resolvedPath) {
  const canonPath = await canonicalizePath(resolvedPath);
  const gitRoot = await findGitRoot(canonPath);
  if (!gitRoot) return false;
  try {
    const rel = path.relative(gitRoot, canonPath).replace(/\\/g, '/');
    await execFileAsync(
      'git',
      ['-C', gitRoot, '-c', 'core.quotepath=false', 'cat-file', '-e', `HEAD:${rel}`],
      { timeout: 1500 }
    );
    return true;
  } catch {
    return false;
  }
}

export async function readGitHeadContent(resolvedPath) {
  const canonPath = await canonicalizePath(resolvedPath);
  const gitRoot = await findGitRoot(canonPath);
  if (!gitRoot) return null;
  try {
    const rel = path.relative(gitRoot, canonPath).replace(/\\/g, '/');
    const { stdout } = await execFileAsync(
      'git',
      ['-C', gitRoot, '-c', 'core.quotepath=false', 'show', `HEAD:${rel}`],
      { encoding: 'utf8', timeout: 2500, maxBuffer: 5 * 1024 * 1024 }
    );
    let text = stdout;
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return text;
  } catch {
    return null;
  }
}

// Разбирает NUL-разделенный вывод `git status --porcelain=v1 -z -uall`
export function parseGitPorcelainZ(rawOutput) {
  const dirtySet = new Set();
  const untrackedSet = new Set();
  const parts = String(rawOutput || '').split('\0');
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry || entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    const rel = entry.slice(3).replace(/\\/g, '/').toLowerCase();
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

// Пакетно вычисляет dirtySet и untrackedSet для списка файлов, сгруппированных по Git-репозиториям
export async function batchGitStatuses(fileList) {
  const byGitRoot = new Map();
  for (const item of fileList) {
    if (!item || !item.path || (item.type && item.type !== 'file')) continue;
    const canonFile = await canonicalizePath(item.path);
    const gr = await findGitRoot(canonFile);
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
        const { stdout } = await execFileAsync(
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
          { encoding: 'utf8', timeout: 2500, maxBuffer: 5 * 1024 * 1024 }
        );
        const parsed = parseGitPorcelainZ(stdout);
        for (const d of parsed.dirtySet) dirtySet.add(d);
        for (const u of parsed.untrackedSet) untrackedSet.add(u);
      } catch {
        // Игнорируем ошибку пакетного git status
      }
    }
    dirtyByRoot.set(key, dirtySet);
    untrackedByRoot.set(key, untrackedSet);
  }

  return { dirtyByRoot, untrackedByRoot };
}
