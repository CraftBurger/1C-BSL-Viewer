import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  highlightBslLines,
  extractOutline,
  extractCommentFolds,
} from '../src/bsl-highlighter.js';

describe('bsl-highlighter: лексер BSL/SDBL и парсер структуры', () => {
  it('корректно разбирает конкатенацию многострочных запросов на одной строке без инверсии inString', () => {
    const code = [
      'Запрос.Текст =',
      '"ВЫБРАТЬ',
      '|	Т.Ссылка',
      '|ИЗ',
      '|	Справочник.Номенклатура КАК Т" + ?(Условие, "',
      '|ГДЕ Т.ПометкаУдаления = ЛОЖЬ", "") + ";',
      '|ВЫБРАТЬ 1";',
      'Результат = Запрос.Выполнить();',
    ].join('\n');

    const { htmlLines } = highlightBslLines(code, { highlightQueries: true });
    // Строка 5: хвост с тернарным оператором должен подсвечиваться как BSL-код, а не как строка
    assert.match(htmlLines[4], /bsl-op">\+<\/span>/);
    assert.match(htmlLines[4], /bsl-ident">Условие<\/span>/);
    // Последняя строка после запроса должна быть обычным BSL-кодом (не строкой!)
    assert.match(htmlLines[7], /bsl-ident">Результат<\/span>/);
    assert.doesNotMatch(htmlLines[7], /class="bsl-str"/);
  });

  it('не сбрасывает многострочный литерал на пустых строках и строках из пробелов', () => {
    const code = [
      'Запрос.Текст =',
      '"ВЫБРАТЬ',
      '   ',
      '|	А.Поле',
      '',
      '|ИЗ',
      '|	Документ.Заказ КАК А";',
      'Конец = Истина;',
    ].join('\n');

    const { htmlLines } = highlightBslLines(code, { highlightQueries: true });
    assert.match(htmlLines[1], /class="q-kw">ВЫБРАТЬ<\/span>/);
    assert.match(htmlLines[5], /class="q-kw">ИЗ<\/span>/);
    assert.match(htmlLines[6], /class="q-kw">КАК<\/span>/);
    assert.match(htmlLines[7], /class="bsl-kw">Истина<\/span>/);
  });

  it('разделяет обычный строковый литерал и запрос на одной строке', () => {
    const code = 'Имя = "ВЫБОР обычный"; Запрос = "ВЫБРАТЬ Поле ИЗ Таблица";';
    const { htmlLines } = highlightBslLines(code, { highlightQueries: true });
    // Первый литерал должен остаться обычной строкой .bsl-str
    assert.match(htmlLines[0], /<span class="bsl-str">"ВЫБОР обычный"<\/span>/);
    // Второй литерал на той же строке должен подсвечиваться как SDBL-запрос
    assert.match(htmlLines[0], /<span class="q-kw">ВЫБРАТЬ<\/span>/);
    assert.match(htmlLines[0], /<span class="q-kw">ИЗ<\/span>/);
  });

  it('подсвечивает многострочные экранированные строки ""..."" внутри запроса SDBL', () => {
    const code = [
      'Текст = "ВЫБРАТЬ',
      '|	""первая строка',
      '|	вторая строка"" КАК Заголовок',
      '|ИЗ Таблица";',
    ].join('\n');

    const { htmlLines } = highlightBslLines(code, { highlightQueries: true });
    assert.match(htmlLines[1], /<span class="q-str">""первая строка<\/span>/);
    assert.match(htmlLines[2], /<span class="q-str">\tвторая строка""<\/span>/);
    assert.match(htmlLines[2], /<span class="q-kw">КАК<\/span>/);
  });

  it('ищет комментарий // в директивах и препроцессоре только вне кавычек', () => {
    const code = [
      '&Вместо("http://example.local/Метод") // реальный комментарий',
      '#Если Сервер Тогда // комментарий препроцессора',
    ].join('\n');

    const { htmlLines } = highlightBslLines(code);
    assert.match(
      htmlLines[0],
      /<span class="bsl-dir">&amp;Вместо\("http:\/\/example\.local\/Метод"\) <\/span><span class="bsl-comment">\/\/ реальный комментарий<\/span>/
    );
    assert.match(
      htmlLines[1],
      /<span class="bsl-preproc">#Если Сервер Тогда <\/span><span class="bsl-comment">\/\/ комментарий препроцессора<\/span>/
    );
  });

  it('игнорирует #Область, заголовки методов и // внутри многострочных строк при извлечении структуры и фолдов', () => {
    const code = [
      '#Область РеальнаяОбласть',
      'Процедура РеальныйМетод()',
      '	Текст = "Начало',
      '	|#Область ФейковаяОбласть',
      '	|Процедура ФейковыйМетод()',
      '	// Комментарий 1 внутри литерала',
      '	// Комментарий 2 внутри литерала',
      '	|Конец";',
      'КонецПроцедуры',
      '#КонецОбласти',
    ].join('\n');

    const outline = extractOutline(code);
    assert.deepEqual(
      outline.map((x) => `${x.kind}:${x.name}`),
      ['region:РеальнаяОбласть', 'proc:РеальныйМетод']
    );
    const commentFolds = extractCommentFolds(code);
    assert.equal(commentFolds.length, 0);
  });

  it('определяет isExport для многострочных сигнатур любой длины со строками по умолчанию и комментариями', () => {
    const code = [
      'Функция ДлинныйМетод(',
      '	Параметр1,',
      '	Параметр2 = "значение со скобкой ) внутри", // комментарий с ) и Экспорт',
      '	Параметр3 = 10,',
      '	Параметр4 = Неопределено',
      ') Экспорт',
      '	Возврат Истина;',
      'КонецФункции',
      '',
      'Процедура ЛокальныйМетод(',
      '	А,',
      '	Б = "Экспорт"',
      ') // Экспорт в комментарии не считается',
      'КонецПроцедуры',
    ].join('\n');

    const outline = extractOutline(code);
    assert.equal(outline.length, 2);
    assert.equal(outline[0].name, 'ДлинныйМетод');
    assert.equal(outline[0].isExport, true);
    assert.equal(outline[1].name, 'ЛокальныйМетод');
    assert.equal(outline[1].isExport, false);
  });
});
