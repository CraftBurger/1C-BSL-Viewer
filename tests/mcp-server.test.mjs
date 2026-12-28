import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { createBslViewerServer, APP_URI } from '../server.mjs';

describe('server.mjs: McpServer сохраняет _meta и асинхронно обслуживает инструменты', () => {
  it('возвращает полные _meta в tools/list и resources/list и корректно вызывает open_bsl_viewer / stat_path', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsl-mcp-'));
    try {
      const sampleFile = path.join(tmpDir, 'CommonModules', 'Демо', 'Ext', 'Module.bsl');
      const fakeHtml = path.join(tmpDir, 'app.html');
      fs.mkdirSync(path.dirname(sampleFile), { recursive: true });
      fs.writeFileSync(sampleFile, 'Процедура Привет() Экспорт\nКонецПроцедуры\n', 'utf8');
      fs.writeFileSync(fakeHtml, '<!doctype html><html></html>', 'utf8');

      const { mcp } = createBslViewerServer({
        root: tmpDir,
        dataDir: path.join(tmpDir, '.data'),
        htmlPath: fakeHtml,
      });

      const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
      await mcp.connect(sTrans);
      const client = new Client({ name: 'test-client', version: '1.0.0' });
      await client.connect(cTrans);

      const toolsRes = await client.listTools();
      const openTool = toolsRes.tools.find((t) => t.name === 'open_bsl_viewer');
      assert.ok(openTool);
      assert.equal(openTool._meta?.ui?.resourceUri, APP_URI);
      const entrypoints = openTool._meta?.['com.google.antigravity/ui']?.entrypoints || [];
      assert.equal(entrypoints.length, 2);
      const auxEntry = entrypoints.find((e) => e.type === 'aux_pane');
      assert.ok(auxEntry);
      assert.equal(auxEntry.hideFloatingComposer, true);

      const readTool = toolsRes.tools.find((t) => t.name === 'read_bsl_file');
      assert.deepEqual(readTool?._meta?.ui?.visibility, ['app']);

      const resList = await client.listResources();
      const appRes = resList.resources.find((r) => r.uri === APP_URI);
      assert.ok(appRes);
      assert.equal(appRes._meta?.ui?.prefersBorder, false);

      const openCall = await client.callTool({
        name: 'open_bsl_viewer',
        arguments: { files: [sampleFile], title: 'PROJ-1' },
      });
      assert.equal(openCall.isError, undefined);
      assert.equal(openCall.structuredContent?.file?.is1CCode, true);
      assert.equal(openCall.structuredContent?.chatFilterActive, true);

      const statCall = await client.callTool({
        name: 'stat_path',
        arguments: { targetPath: sampleFile },
      });
      assert.equal(statCall.structuredContent?.exists, true);
      assert.equal(statCall.structuredContent?.type, 'file');

      await client.close();
      await mcp.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
