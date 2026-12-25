import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildMetaRelVariants,
  extract1CMetaRelPath,
  resolveRootDir,
  isTaskFolderName,
  detectConfigRoot,
} from '../src/server/workspace-1c.mjs';
import { createPrefsStore } from '../src/server/prefs-store.mjs';
import { createFileService } from '../src/server/file-service.mjs';

describe('workspace-1c: сопоставление Конфигуратор <-> EDT, корень и эталоны', () => {
  it('строит двусторонние варианты путей между Конфигуратором (Ext/) и 1C:EDT', () => {
    const xmlObj = extract1CMetaRelPath('C:/repo/src/cf/DataProcessors/Тест/Ext/ObjectModule.bsl');
    const objVars = buildMetaRelVariants(xmlObj).map((v) => v.replace(/\\/g, '/'));
    assert.ok(objVars.includes('DataProcessors/Тест/Ext/ObjectModule.bsl'));
    assert.ok(objVars.includes('DataProcessors/Тест/ObjectModule.bsl'));

    const edtForm = extract1CMetaRelPath('E:/bp_edt/src/DataProcessors/Тест/Forms/Форма/Module.bsl');
    const formVars = buildMetaRelVariants(edtForm).map((v) => v.replace(/\\/g, '/'));
    assert.ok(formVars.includes('DataProcessors/Тест/Forms/Форма/Module.bsl'));
    assert.ok(formVars.includes('DataProcessors/Тест/Forms/Форма/Ext/Form/Module.bsl'));

    const edtRoot = extract1CMetaRelPath('E:/bp_edt/src/Configuration/SessionModule.bsl');
    const rootVars = buildMetaRelVariants(edtRoot).map((v) => v.replace(/\\/g, '/'));
    assert.ok(rootVars.includes('Configuration/SessionModule.bsl'));
    assert.ok(rootVars.includes('Ext/SessionModule.bsl'));
  });

  it('отдает приоритет hintPath над process.cwd() в resolveRootDir и распознает EDT-проект', async () => {
    const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'bsl-ws-'));
    try {
      const store = createPrefsStore(path.join(tmpWs, '.data'));
      const fileService = createFileService({ store });
      const edtProject = path.join(tmpWs, 'bp_edt');
      const mdoFile = path.join(edtProject, 'src', 'Configuration', 'Configuration.mdo');
      const modFile = path.join(edtProject, 'src', 'CommonModules', 'ТестМодуль', 'Module.bsl');
      fs.mkdirSync(path.dirname(mdoFile), { recursive: true });
      fs.mkdirSync(path.dirname(modFile), { recursive: true });
      fs.writeFileSync(mdoFile, '<mdclass:Configuration/>', 'utf8');
      fs.writeFileSync(modFile, 'Процедура А() КонецПроцедуры', 'utf8');

      const cfg = await detectConfigRoot(edtProject);
      assert.ok(cfg);
      assert.equal(cfg.format, 'edt');

      const root = await resolveRootDir({ rootDir: '' }, modFile);
      assert.equal(path.resolve(root).toLowerCase(), path.resolve(tmpWs).toLowerCase());

      // Файл внутри EDT-проекта в режиме auto не должен считаться "новым" относительно чужих конфигураций
      const baseRes = await fileService.resolveBaseFile(modFile, { diffBaseDir: 'auto' });
      assert.equal(baseRes.bases.length, 0);
      assert.equal(baseRes.hadBaseDirs, false);
    } finally {
      fs.rmSync(tmpWs, { recursive: true, force: true });
    }
  });

  it('находит эталон Конфигуратора для EDT-файла и отключает explicitBase при diffBaseDir === none', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsl-base-'));
    try {
      const store = createPrefsStore(path.join(tmpDir, '.data'));
      const fileService = createFileService({ store });
      const xmlCfg = path.join(tmpDir, 'xml_cf');
      const xmlFile = path.join(xmlCfg, 'Catalogs', 'Контрагенты', 'Ext', 'ManagerModule.bsl');
      const edtTaskFile = path.join(tmpDir, 'PROJ-42', 'Catalogs', 'Контрагенты', 'ManagerModule.bsl');
      fs.mkdirSync(path.dirname(xmlFile), { recursive: true });
      fs.mkdirSync(path.dirname(edtTaskFile), { recursive: true });
      fs.writeFileSync(path.join(xmlCfg, 'Configuration.xml'), '<MetaDataObject/>', 'utf8');
      fs.writeFileSync(xmlFile, '// старый\n', 'utf8');
      fs.writeFileSync(edtTaskFile, '// новый\n', 'utf8');

      const found = await fileService.resolveBaseFile(edtTaskFile, { diffBaseDir: xmlCfg });
      assert.equal(found.bases.length, 1);
      assert.equal(found.bases[0].path.toLowerCase(), xmlFile.toLowerCase());

      // Явный explicitBase должен игнорироваться, если diffBaseDir === 'none'
      store.setFileBasePath(edtTaskFile, xmlFile);
      const disabled = await fileService.resolveBaseFile(edtTaskFile, { diffBaseDir: 'none' });
      assert.equal(disabled.bases.length, 0);
      assert.equal(disabled.hadBaseDirs, false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('фильтрует технические префиксы в isTaskFolderName', () => {
    assert.equal(isTaskFolderName('PROJ-123'), true);
    assert.equal(isTaskFolderName('CRMDK-10901'), true);
    assert.equal(isTaskFolderName('ЗАДАЧА-42'), true);

    assert.equal(isTaskFolderName('UTF-8'), false);
    assert.equal(isTaskFolderName('WIN-64'), false);
    assert.equal(isTaskFolderName('1C-8'), false);
    assert.equal(isTaskFolderName('ISO-8859'), false);
    assert.equal(isTaskFolderName('API-2'), false);
    assert.equal(isTaskFolderName('utf-8'), false);
  });
});
