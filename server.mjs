// Компактная точка входа MCP-сервера 1C BSL Viewer (McpServer + асинхронные сервисы src/server/*).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createPrefsStore } from './src/server/prefs-store.mjs';
import { createFileService } from './src/server/file-service.mjs';
import {
  describe1CModule,
  findCommonDirectory,
  getFolderHierarchy,
  matchSelectedFolder,
  resolveRootDir,
  safeStat,
} from './src/server/workspace-1c.mjs';

const fsp = fs.promises;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const APP_URI = 'ui://bsl-viewer/app.html';
const MAX_TOOL_PAYLOAD_BYTES = 450 * 1024;

export function parseArgs(argv) {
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

function wrapToolHandler(fn) {
  return async (args = {}) => {
    try {
      return await fn(args);
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Ошибка BSL Viewer: ${err.message}` }],
      };
    }
  };
}

export function createBslViewerServer(configInput = null) {
  const config = configInput || parseArgs(process.argv.slice(2));
  const store = createPrefsStore(config.dataDir);
  const files = createFileService({ store, configuredRoot: config.root });

  const mcp = new McpServer({ name: 'bsl-viewer', version: '1.3.1' });

  mcp.registerResource(
    '1C BSL Viewer',
    APP_URI,
    {
      description: 'Интерактивный просмотрщик .bsl/.os файлов 1С с подсветкой Конфигуратора',
      mimeType: 'text/html;profile=mcp-app',
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async (uri) => {
      const html = await fsp.readFile(config.htmlPath, 'utf8');
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/html;profile=mcp-app',
            text: html,
          },
        ],
      };
    }
  );

  const fileItemSchema = z.union([
    z.string(),
    z.object({
      path: z.string(),
      label: z.string().optional(),
      line: z.number().optional(),
      basePath: z.string().optional(),
    }),
  ]);

  mcp.registerTool(
    'open_bsl_viewer',
    {
      description:
        'Открывает боковую панель 1C BSL Viewer с подсветкой синтаксиса как в Конфигураторе 1С. ' +
        'Можно передать путь к конкретному .bsl/.os файлу или папке.',
      inputSchema: {
        path: z.string().optional().describe('Необязательный путь к .bsl/.os файлу (активный модуль) или папке'),
        dir: z.string().optional().describe('Необязательный путь к папке задачи для открытия во вкладке Модули'),
        files: z.array(fileItemSchema).optional().describe('Необязательный список измененных или релевантных .bsl файлов'),
        baseDirs: z.array(z.string()).optional().describe('Необязательный список базовых каталогов-эталонов для diff'),
        baseDir: z.string().optional().describe('Необязательный одиночный базовый каталог-эталон для diff'),
        title: z.string().optional().describe('Необязательный заголовок набора (например, номер задачи)'),
        line: z.number().optional().describe('Необязательный номер строки для перехода'),
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: '1C BSL Viewer', hideFloatingComposer: true },
            { type: 'global', title: '1C BSL Viewer' },
          ],
        },
      },
    },
    wrapToolHandler(async (args) => {
      await store.syncDiffBasesFromDisk();
      let diffBasesChanged = false;
      const prefs = await store.loadPrefs();
      const highlightedFiles = [];

      if (Array.isArray(args.files)) {
        for (const item of args.files) {
          const rawPath = typeof item === 'string' ? item : item?.path;
          if (!rawPath) continue;
          const resolved = path.resolve(rawPath);
          const st = await safeStat(resolved);
          if (!st || !st.isFile()) continue;
          const desc = describe1CModule(resolved);
          const label = typeof item === 'object' && item?.label ? item.label : desc.displayTitle;
          if (typeof item === 'object' && typeof item?.basePath === 'string' && item.basePath.trim()) {
            store.setFileBasePath(resolved, item.basePath.trim());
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
      const hintForRoot = (typeof args.dir === 'string' && args.dir.trim()) || initialPath;
      const rootDir = await resolveRootDir(prefs, hintForRoot, config.root);
      const folders = await getFolderHierarchy(rootDir);
      const target = await files.resolveInitialTarget(initialPath, prefs, rootDir);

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

      let effectiveDir = target.dirPath;
      if (typeof args.dir === 'string' && args.dir.trim()) {
        const d = path.resolve(args.dir.trim());
        const st = await safeStat(d);
        if (st && st.isDirectory()) effectiveDir = d;
      } else if (highlightedFiles.length > 0) {
        effectiveDir =
          (await findCommonDirectory(
            highlightedFiles.map((f) => f.path),
            folders
          )) || target.dirPath;
      }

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
        store.setDirBaseDirs(effectiveDir, rawBaseDirs);
        diffBasesChanged = true;
      }
      if (diffBasesChanged) {
        await store.saveDiffBasesToDisk();
      }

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
        const [dl, qf] = await Promise.all([
          files.listDirectory(effectiveDir, prefs.bslOnly, 200),
          files.findBslFiles(effectiveDir, '', 200),
        ]);
        dirListing = dl;
        quickFiles = qf.files;
        quickTotal = qf.totalFound;
        quickTruncated = qf.truncated;
      }

      await files.attachChangeStatuses(highlightedFiles, prefs, 200);
      if (chatFilterActive) {
        const stMap = new Map(highlightedFiles.map((h) => [h.path.toLowerCase(), h.changeStatus || 'none']));
        for (const q of quickFiles) {
          q.changeStatus = stMap.get(q.path.toLowerCase()) || 'none';
        }
      } else {
        await Promise.all([
          files.attachChangeStatuses(quickFiles, prefs, 200),
          files.attachChangeStatuses(dirListing.entries, prefs, 200),
        ]);
      }

      let fileData = null;
      let deferredLoad = false;

      if (target.filePath) {
        const stat = await fsp.stat(target.filePath);
        if (stat.size <= 150 * 1024) {
          fileData = await files.readBslFile(target.filePath, prefs);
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
        await store.savePrefs({ lastFile: target.filePath, lastDir: effectiveDir });
      } else {
        await store.savePrefs({ lastDir: effectiveDir });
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
    })
  );

  const appOnlyMeta = { ui: { visibility: ['app'] } };

  mcp.registerTool(
    'read_bsl_file',
    {
      description: 'Читает содержимое .bsl/.os файла (внутренний инструмент UI)',
      inputSchema: {
        filePath: z.string(),
        baseId: z.string().optional(),
      },
      _meta: appOnlyMeta,
    },
    wrapToolHandler(async (args) => {
      const fileData = await files.readBslFile(
        args.filePath,
        await store.loadPrefs(),
        typeof args.baseId === 'string' ? args.baseId : ''
      );
      // Сохраняем lastFile в фоне, чтобы не задерживать отклик клика по модулю
      store.savePrefs({ lastFile: fileData.filePath }).catch(() => {});
      return {
        content: [{ type: 'text', text: `Прочитан файл ${fileData.fileName}` }],
        structuredContent: fileData,
      };
    })
  );

  mcp.registerTool(
    'get_file_compare',
    {
      description: 'Возвращает исходную версию и выровненный diff для режима Сравнить (внутренний инструмент UI)',
      inputSchema: {
        filePath: z.string(),
        baseId: z.string().optional(),
      },
      _meta: appOnlyMeta,
    },
    wrapToolHandler(async (args) => {
      const cmp = await files.getFileCompare(
        args.filePath,
        typeof args.baseId === 'string' ? args.baseId : '',
        await store.loadPrefs()
      );
      return {
        content: [{ type: 'text', text: `Сравнение с ${cmp.baseLabel}` }],
        structuredContent: cmp,
      };
    })
  );

  mcp.registerTool(
    'list_directory',
    {
      description: 'Возвращает список папок и файлов в каталоге (внутренний инструмент UI)',
      inputSchema: {
        dirPath: z.string().optional(),
        bslOnly: z.boolean().optional(),
        maxEntries: z.number().optional(),
        query: z.string().optional(),
        skipQuick: z.boolean().optional(),
        quickLimit: z.number().optional(),
      },
      _meta: appOnlyMeta,
    },
    wrapToolHandler(async (args) => {
      const prefs = await store.loadPrefs();
      const bslOnly = args.bslOnly !== undefined ? Boolean(args.bslOnly) : true;
      const maxEntries = args.maxEntries !== undefined ? Number(args.maxEntries) : 200;
      const query = typeof args.query === 'string' ? args.query : '';
      const listing = await files.listDirectory(args.dirPath, bslOnly, maxEntries, query);
      let quickFiles = null;
      let quickTotal = 0;
      let quickTruncated = false;
      if (!args.skipQuick) {
        const qLimit = args.quickLimit !== undefined ? Number(args.quickLimit) : 200;
        const quickFound = await files.findBslFiles(listing.dirPath, '', qLimit);
        quickFiles = quickFound.files;
        quickTotal = quickFound.totalFound;
        quickTruncated = quickFound.truncated;
        await files.attachChangeStatuses(quickFiles, prefs, 200);
      }
      await files.attachChangeStatuses(listing.entries, prefs, 200);
      const rootDir = await resolveRootDir(prefs, listing.dirPath, config.root);
      const folders = await getFolderHierarchy(rootDir);
      const selectedFolder = matchSelectedFolder(listing.dirPath, folders);
      if (!query) {
        await store.savePrefs({ lastDir: listing.dirPath, bslOnly });
      }
      return {
        content: [
          { type: 'text', text: `Каталог ${listing.dirPath}: ${listing.entries.length} из ${listing.totalEntries}` },
        ],
        structuredContent: {
          dirListing: listing,
          quickFiles,
          quickTotal,
          quickTruncated,
          folders,
          selectedFolder,
        },
      };
    })
  );

  mcp.registerTool(
    'find_bsl_files',
    {
      description: 'Ищет .bsl/.os файлы в дереве каталогов (внутренний инструмент UI)',
      inputSchema: {
        dirPath: z.string().optional(),
        query: z.string().optional(),
        limit: z.number().optional(),
      },
      _meta: appOnlyMeta,
    },
    wrapToolHandler(async (args) => {
      const lim = args.limit !== undefined ? Number(args.limit) : 200;
      const found = await files.findBslFiles(args.dirPath, args.query || '', lim);
      return {
        content: [{ type: 'text', text: `Найдено файлов: ${found.files.length} из ${found.totalFound}` }],
        structuredContent: found,
      };
    })
  );

  mcp.registerTool(
    'get_file_statuses',
    {
      description: 'Возвращает актуальные статусы изменений для списка файлов (внутренний инструмент UI)',
      inputSchema: {
        paths: z.array(z.string()),
      },
      _meta: appOnlyMeta,
    },
    wrapToolHandler(async (args) => {
      const prefs = await store.loadPrefs();
      const rawPaths = Array.isArray(args.paths) ? args.paths.slice(0, 200) : [];
      const items = [];
      for (const p of rawPaths) {
        if (typeof p !== 'string' || !p.trim()) continue;
        const resolved = path.resolve(p.trim());
        const st = await safeStat(resolved);
        if (st && st.isFile()) {
          items.push({ path: resolved, type: 'file' });
        }
      }
      await files.attachChangeStatuses(items, prefs, 200);
      const statuses = {};
      for (const it of items) {
        statuses[it.path.toLowerCase()] = it.changeStatus || 'none';
      }
      return {
        content: [{ type: 'text', text: `Обновлены статусы для ${items.length} файлов` }],
        structuredContent: { statuses },
      };
    })
  );

  mcp.registerTool(
    'get_preferences',
    {
      description: 'Возвращает актуальные настройки BSL Viewer с диска (внутренний инструмент UI)',
      inputSchema: {},
      _meta: appOnlyMeta,
    },
    wrapToolHandler(async () => {
      const prefs = await store.loadPrefs();
      return {
        content: [{ type: 'text', text: 'Актуальные настройки загружены' }],
        structuredContent: { prefs },
      };
    })
  );

  mcp.registerTool(
    'clear_diff_bases',
    {
      description: 'Очищает сохраненные привязки эталонов diff-bases.json (внутренний инструмент UI)',
      inputSchema: {},
      _meta: appOnlyMeta,
    },
    wrapToolHandler(async () => {
      await store.clearDiffBases();
      return {
        content: [{ type: 'text', text: 'Сохраненные привязки эталонов очищены' }],
        structuredContent: { cleared: true },
      };
    })
  );

  mcp.registerTool(
    'stat_path',
    {
      description: 'Проверяет существование, тип и mtime пути на диске (внутренний инструмент UI)',
      inputSchema: {
        targetPath: z.string(),
      },
      _meta: appOnlyMeta,
    },
    wrapToolHandler(async (args) => {
      const st = await files.statPath(args.targetPath);
      const msg = !st.exists
        ? `Путь не найден: ${st.path || ''}`
        : st.type === 'dir'
          ? `Каталог: ${st.path}`
          : `Файл: ${st.path}`;
      return {
        content: [{ type: 'text', text: msg }],
        structuredContent: st,
      };
    })
  );

  mcp.registerTool(
    'save_preferences',
    {
      description: 'Сохраняет настройки темы и просмотра BSL Viewer (внутренний инструмент UI)',
      inputSchema: {
        theme: z.string().optional(),
        highlightQueries: z.boolean().optional(),
        fontFamily: z.string().optional(),
        fontSize: z.number().optional(),
        lineHeight: z.number().optional(),
        foldCommentsOnOpen: z.boolean().optional(),
        showDiff: z.boolean().optional(),
        diffBaseDir: z.string().optional(),
        compareLayout: z.string().optional(),
        wordWrap: z.boolean().optional(),
        bslOnly: z.boolean().optional(),
        sidebarWidth: z.number().optional(),
        rootDir: z.string().optional(),
        lastDir: z.string().optional(),
        lastFile: z.string().optional(),
      },
      _meta: appOnlyMeta,
    },
    wrapToolHandler(async (args) => {
      const next = await store.savePrefs(args);
      return {
        content: [{ type: 'text', text: 'Настройки сохранены' }],
        structuredContent: { prefs: next },
      };
    })
  );

  return { mcp, store, files, config };
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMainModule) {
  const { mcp } = createBslViewerServer();
  const transport = new StdioServerTransport();
  await mcp.connect(transport);
}
