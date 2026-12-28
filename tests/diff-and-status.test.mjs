import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  normalizeLineEndings,
  computeAlignedHunks,
  computeSessionDiff,
} from '../src/server/myers-diff.mjs';
import { createPrefsStore, sanitizePrefs } from '../src/server/prefs-store.mjs';
import { createFileService } from '../src/server/file-service.mjs';
import { parseGitPorcelainZ } from '../src/server/git-service.mjs';
import { isAllowedTextFile } from '../src/server/workspace-1c.mjs';

describe('diff, нормализация переводов строк, валидация и статусы', () => {
  it('нормализует CRLF и CR в LF без ложного diff и статуса changed', async () => {
    const lfText = 'Процедура Тест()\n\tВозврат;\nКонецПроцедуры\n';
    const crlfText = 'Процедура Тест()\r\n\tВозврат;\r\nКонецПроцедуры\r\n';
    const crText = 'Процедура Тест()\r\tВозврат;\rКонецПроцедуры\r';

    assert.equal(normalizeLineEndings(crlfText), lfText);
    assert.equal(normalizeLineEndings(crText), lfText);
    assert.equal(computeSessionDiff(lfText, crlfText), null);

    const hunks = computeAlignedHunks(lfText, crlfText);
    assert.equal(hunks.length, 1);
    assert.equal(hunks[0][0], 'eq');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsl-crlf-'));
    try {
      const store = createPrefsStore(path.join(tmpDir, '.data'));
      const fileService = createFileService({ store });
      const baseFile = path.join(tmpDir, 'base.bsl');
      const curFile = path.join(tmpDir, 'cur.bsl');
      fs.writeFileSync(baseFile, lfText, 'utf8');
      fs.writeFileSync(curFile, crlfText, 'utf8');
      store.setFileBasePath(curFile, baseFile);
      const status = await fileService.getFileChangeStatus(curFile, { diffBaseDir: 'auto' });
      assert.equal(status, 'none');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('корректно отмечает удаление строк перед 1-й строкой (0) и в конце файла', () => {
    const oldTop = 'Удаленная1\nУдаленная2\nСтрока1\nСтрока2';
    const newTop = 'Строка1\nСтрока2';
    const diffTop = computeSessionDiff(oldTop, newTop);
    assert.ok(diffTop);
    assert.deepEqual(diffTop.deletedAfter, [0]);

    const oldEnd = 'Строка1\nСтрока2\nУдаленнаяВКонце';
    const newEnd = 'Строка1\nСтрока2';
    const diffEnd = computeSessionDiff(oldEnd, newEnd);
    assert.ok(diffEnd);
    assert.deepEqual(diffEnd.deletedAfter, [2]);
  });

  it('корректно разбирает NUL-вывод git status --porcelain=v1 -z -uall с кириллицей и переименованиями', () => {
    const raw =
      ' M src/CommonModules/см_Тест/Module.bsl\0' +
      '?? src/DataProcessors/см_Новый/ObjectModule.bsl\0' +
      'R  src/Catalogs/НовоеИмя/ManagerModule.bsl\0src/Catalogs/СтароеИмя/ManagerModule.bsl\0';
    const { dirtySet, untrackedSet } = parseGitPorcelainZ(raw);
    assert.equal(dirtySet.has('src/commonmodules/см_тест/module.bsl'), true);
    assert.equal(dirtySet.has('src/catalogs/новоеимя/managermodule.bsl'), true);
    assert.equal(dirtySet.has('src/catalogs/староеимя/managermodule.bsl'), false);
    assert.equal(untrackedSet.has('src/dataprocessors/см_новый/objectmodule.bsl'), true);
  });

  it('валидирует настройки sanitizePrefs (sidebarWidth >= 160) и допустимые текстовые расширения', () => {
    const p = sanitizePrefs({
      theme: 'auto',
      fontSize: 99,
      sidebarWidth: 50,
      fontFamily: 'unknown-font',
      bslOnly: false,
    });
    assert.equal(p.theme, 'auto');
    assert.equal(p.fontSize, 22);
    assert.equal(p.sidebarWidth, 160);
    assert.equal(p.fontFamily, 'consolas');
    assert.equal(p.bslOnly, false);

    const pExact = sanitizePrefs({ sidebarWidth: 160 });
    assert.equal(pExact.sidebarWidth, 160);

    assert.equal(isAllowedTextFile('C:/work/Module.bsl'), true);
    assert.equal(isAllowedTextFile('C:/work/note.bsl.txt'), true);
    assert.equal(isAllowedTextFile('C:/work/config.json'), true);
    assert.equal(isAllowedTextFile('C:/work/image.png'), false);
    assert.equal(isAllowedTextFile('C:/work/README'), false);
  });

  it('не читает файл с диска в getFileChangeStatus, если нет ни эталона, ни снимка сессии', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsl-lazy-'));
    const origReadFile = fs.promises.readFile;
    let readsOfTarget = 0;
    try {
      const store = createPrefsStore(path.join(tmpDir, '.data'));
      const fileService = createFileService({ store });
      const target = path.join(tmpDir, 'PlainModule.bsl');
      fs.writeFileSync(target, 'Процедура А() КонецПроцедуры\n', 'utf8');

      fs.promises.readFile = async function patchedReadFile(p, ...rest) {
        if (typeof p === 'string' && path.resolve(p).toLowerCase() === path.resolve(target).toLowerCase()) {
          readsOfTarget++;
        }
        return origReadFile.call(this, p, ...rest);
      };

      const st = await fileService.getFileChangeStatus(target, { diffBaseDir: 'none' });
      assert.equal(st, 'none');
      assert.equal(readsOfTarget, 0);
    } finally {
      fs.promises.readFile = origReadFile;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
