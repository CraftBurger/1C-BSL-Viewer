import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { state } from '../src/state.js';
import { renderStatusBadgeHtml } from '../src/sidebar.js';
import {
  trimSelectedCodeBlock,
  formatInlineSelectedRows,
} from '../src/fold-search.js';

describe('UI-хелперы: бейджи списков, выделение кода и кнопки раскрытия контекста', () => {
  it('возвращает корректные CSS-классы changed-badge / new-badge и is-changed / is-new', () => {
    state.fileStatuses.clear();
    state.fileStatuses.set('c:/a/mod1.bsl', 'changed');
    state.fileStatuses.set('c:/a/mod2.bsl', 'new');
    state.fileStatuses.set('c:/a/mod3.bsl', 'new_session');

    const b1 = renderStatusBadgeHtml('C:/A/Mod1.bsl');
    assert.equal(b1.cls, ' is-changed');
    assert.match(b1.html, /class="changed-badge"/);
    assert.match(b1.html, />изм\.<\/span>/);

    const b2 = renderStatusBadgeHtml('C:/A/Mod2.bsl');
    assert.equal(b2.cls, ' is-new');
    assert.match(b2.html, /class="new-badge"/);
    assert.match(b2.html, />нов\.<\/span>/);

    const b3 = renderStatusBadgeHtml('C:/A/Mod3.bsl');
    assert.equal(b3.cls, ' is-new');
    assert.match(b3.html, /class="new-badge"/);

    const bNone = renderStatusBadgeHtml('C:/A/Other.bsl');
    assert.equal(bNone.cls, '');
    assert.equal(bNone.html, '');
  });

  it('trimSelectedCodeBlock сохраняет ведущие отступы первой строки и убирает пустые края', () => {
    const raw = '\n  \n\t\tЕсли А Тогда\n\t\t\tВозврат Истина;\n\t\tКонецЕсли;   \n\t\n';
    const cleaned = trimSelectedCodeBlock(raw);
    assert.equal(cleaned, '\t\tЕсли А Тогда\n\t\t\tВозврат Истина;\n\t\tКонецЕсли;');
  });

  it('formatInlineSelectedRows разделяет чистый код, исходник "Было" и diff', () => {
    const mixed = formatInlineSelectedRows([
      { kind: 'eq', text: '\tА = 1;' },
      { kind: 'del', text: '\tБ = 2;' },
      { kind: 'ins', text: '\tБ = 3;' },
    ]);
    assert.equal(mixed.isDiff, true);
    assert.equal(mixed.source, 'diff');
    assert.equal(mixed.text, '  \tА = 1;\n- \tБ = 2;\n+ \tБ = 3;');

    const onlyNew = formatInlineSelectedRows([
      { kind: 'eq', text: '\tА = 1;' },
      { kind: 'ins', text: '\tБ = 3;' },
    ]);
    assert.equal(onlyNew.isDiff, false);
    assert.equal(onlyNew.source, 'current');
    assert.equal(onlyNew.text, '\tА = 1;\n\tБ = 3;');

    const onlyDel = formatInlineSelectedRows([
      { kind: 'del', text: '\tСтарыйКод();' },
    ]);
    assert.equal(onlyDel.isDiff, false);
    assert.equal(onlyDel.source, 'orig');
    assert.equal(onlyDel.text, '\tСтарыйКод();');
  });

  it('проверяет наличие восстановленных классов и атрибутов в sidebar.js и compare-view.js', () => {
    const sidebarSrc = fs.readFileSync(
      new URL('../src/sidebar.js', import.meta.url),
      'utf8'
    );
    assert.match(sidebarSrc, /\\u00A0\\u00A0\|- /);
    assert.match(sidebarSrc, /opt\.title = f\.path;/);
    assert.match(sidebarSrc, /subTitle && subTitle !== mainTitle/);

    const compareSrc = fs.readFileSync(
      new URL('../src/compare-view.js', import.meta.url),
      'utf8'
    );
    assert.match(compareSrc, /cmp-exp-btn cmp-exp-method/);
    assert.match(compareSrc, /Показать \$\{rem\} стр\. внутри \$\{topMethod\.name\}/);
    assert.match(compareSrc, /exp\.dataset\.cmpLine = String\(botLine\)/);
    assert.match(compareSrc, /row\.dataset\.origLine = String\(origLine\)/);
    assert.match(compareSrc, /dataset\.cmpSide = 'left'/);
  });
});
