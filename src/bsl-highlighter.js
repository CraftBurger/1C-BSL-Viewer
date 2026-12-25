// Лексер и подсветка синтаксиса 1С:Предприятие (BSL + язык запросов SDBL)
// в стиле классического Конфигуратора 1С и темной темы.

const BSL_KEYWORDS = new Set([
  // Русские ключевые слова BSL
  'если', 'тогда', 'иначеесли', 'иначе', 'конецесли',
  'для', 'каждого', 'из', 'по', 'цикл', 'пока', 'конеццикла',
  'процедура', 'конецпроцедуры', 'функция', 'конецфункции',
  'перем', 'знач', 'экспорт', 'возврат', 'продолжить', 'прервать',
  'попытка', 'исключение', 'конецпопытки', 'вызватьисключение',
  'новый', 'и', 'или', 'не', 'истина', 'ложь', 'неопределено', 'null',
  'выполнить', 'перейти', 'добавитьобработчик', 'удалитьобработчик',
  'асинх', 'ждать',
  // Английские ключевые слова BSL
  'if', 'then', 'elsif', 'else', 'endif',
  'for', 'each', 'in', 'to', 'do', 'while', 'enddo',
  'procedure', 'endprocedure', 'function', 'endfunction',
  'var', 'val', 'export', 'return', 'continue', 'break',
  'try', 'except', 'endtry', 'raise',
  'new', 'and', 'or', 'not', 'true', 'false', 'undefined',
  'execute', 'goto', 'addhandler', 'removehandler',
  'async', 'await',
]);

const QUERY_KEYWORDS = new Set([
  'выбрать', 'различные', 'первые', 'разрешенные', 'как', 'поместить', 'уничтожить',
  'из', 'где', 'левое', 'правое', 'внутреннее', 'полное', 'внешнее', 'соединение', 'по',
  'сгруппировать', 'имеющие', 'упорядочить', 'возр', 'убыв', 'автоупорядочивание',
  'итоги', 'общие', 'иерархия', 'только', 'объединить', 'все',
  'выбор', 'когда', 'тогда', 'иначе', 'конец',
  'и', 'или', 'не', 'в', 'между', 'подобно', 'есть', 'null',
  'истина', 'ложь', 'неопределено', 'для', 'изменения', 'индексировать',
  'пустаятаблица', 'ссылка', 'периодами', 'спецсимвол',
  'select', 'distinct', 'top', 'allowed', 'as', 'into', 'drop',
  'from', 'where', 'left', 'right', 'inner', 'full', 'outer', 'join', 'on',
  'group', 'by', 'having', 'order', 'asc', 'desc', 'autoorder',
  'totals', 'overall', 'hierarchy', 'only', 'union', 'all',
  'case', 'when', 'then', 'else', 'end',
  'and', 'or', 'not', 'in', 'between', 'like', 'is',
  'true', 'false', 'undefined', 'for', 'update', 'index', 'emptytable', 'refs', 'escape',
]);

const QUERY_FUNCTIONS = new Set([
  'сумма', 'количество', 'максимум', 'минимум', 'среднее',
  'естьnull', 'значение', 'выразить', 'подстрока', 'представление', 'представлениессылки',
  'тип', 'типзначения', 'уникальныйидентификатор',
  'началопериода', 'конецпериода', 'добавитькдате', 'разностьдат', 'датавремя',
  'год', 'квартал', 'месяц', 'день', 'деньгода', 'деньнедели', 'неделя', 'час', 'минута', 'секунда',
  'стрдлина', 'стрнайти', 'сокрл', 'сокрп', 'сокрлп', 'лев', 'прав', 'врег', 'нрег', 'стрзаменить',
  'окр', 'цел', 'автономерзаписи', 'размерхранимыхданных', 'значениезаполнено',
  'sum', 'count', 'max', 'min', 'avg',
  'isnull', 'value', 'cast', 'substring', 'presentation', 'refpresentation',
  'type', 'valuetype', 'uuid',
  'beginofperiod', 'endofperiod', 'dateadd', 'datediff', 'datetime',
  'year', 'quarter', 'month', 'day', 'dayofyear', 'weekday', 'week', 'hour', 'minute', 'second',
  'strlen', 'strfind', 'triml', 'trimr', 'trimall', 'left', 'right', 'upper', 'lower', 'strreplace',
  'round', 'int', 'recordautonumber',
]);

function escapeHtml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isIdentStart(ch) {
  return /[A-Za-zА-Яа-яЁё_]/.test(ch);
}

function isIdentPart(ch) {
  return /[A-Za-zА-Яа-яЁё0-9_]/.test(ch);
}

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

// Находит позицию "//" вне строковых литералов "..." (с учетом экранирования "")
function findCommentOutsideStrings(str) {
  let inStr = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inStr) {
      if (ch === '"') {
        if (str[i + 1] === '"') {
          i++;
          continue;
        }
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === '/' && str[i + 1] === '/') {
      return i;
    }
  }
  return -1;
}

function looksLikeQuery(text) {
  const lower = text.toLowerCase();
  const hasSelect = /(?:^|[^a-zа-яё_0-9])(выбрать|select)(?:$|[^a-zа-яё_0-9])/i.test(lower);
  const hasFromOrDrop = /(?:^|[^a-zа-яё_0-9])(из|from|поместить|into|уничтожить|drop)(?:$|[^a-zа-яё_0-9])/i.test(lower);
  return (hasSelect && hasFromOrDrop) || /^\s*(выбрать|select|уничтожить)(?:$|[^a-zа-яё_0-9])/i.test(lower);
}

// Подсвечивает фрагмент текста запроса SDBL с поддержкой многострочных экранированных строк ""...""
function highlightQuerySegment(raw, sdblState = null) {
  const st = sdblState || { inStr: false };
  let out = '';
  let i = 0;
  const n = raw.length;

  // Если экранированная строка SDBL открылась на предыдущей строке запроса - продолжаем ее
  if (st.inStr && i < n) {
    let j = i;
    let closed = false;
    while (j < n) {
      if (raw[j] === '"' && raw[j + 1] === '"') {
        j += 2;
        closed = true;
        break;
      }
      j++;
    }
    out += `<span class="q-str">${escapeHtml(raw.slice(i, j))}</span>`;
    if (closed) {
      st.inStr = false;
    }
    i = j;
  }

  while (i < n) {
    const ch = raw[i];

    // Комментарий внутри текста запроса
    if (ch === '/' && raw[i + 1] === '/') {
      out += `<span class="q-comment">${escapeHtml(raw.slice(i))}</span>`;
      break;
    }

    // Экранированная строка внутри запроса (""текст""), включая многострочную
    if (ch === '"' && raw[i + 1] === '"') {
      let j = i + 2;
      let closed = false;
      while (j < n) {
        if (raw[j] === '"' && raw[j + 1] === '"') {
          j += 2;
          closed = true;
          break;
        }
        j++;
      }
      if (!closed) {
        st.inStr = true;
      }
      out += `<span class="q-str">${escapeHtml(raw.slice(i, j))}</span>`;
      i = j;
      continue;
    }

    // Параметр запроса (&ИмяПараметра)
    if (ch === '&' && i + 1 < n && isIdentStart(raw[i + 1])) {
      let j = i + 2;
      while (j < n && isIdentPart(raw[j])) j++;
      out += `<span class="q-param">${escapeHtml(raw.slice(i, j))}</span>`;
      i = j;
      continue;
    }

    // Число
    if (isDigit(ch)) {
      let j = i + 1;
      while (j < n && (isDigit(raw[j]) || raw[j] === '.')) j++;
      out += `<span class="q-num">${escapeHtml(raw.slice(i, j))}</span>`;
      i = j;
      continue;
    }

    // Идентификатор / ключевое слово / функция запроса
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < n && isIdentPart(raw[j])) j++;
      const word = raw.slice(i, j);
      const low = word.toLowerCase();
      if (QUERY_KEYWORDS.has(low)) {
        out += `<span class="q-kw">${escapeHtml(word)}</span>`;
      } else if (QUERY_FUNCTIONS.has(low)) {
        out += `<span class="q-fn">${escapeHtml(word)}</span>`;
      } else {
        out += `<span class="q-ident">${escapeHtml(word)}</span>`;
      }
      i = j;
      continue;
    }

    // Операторы и разделители
    if ('=<>+-*/(),;.%'.includes(ch)) {
      out += `<span class="q-op">${escapeHtml(ch)}</span>`;
      i++;
      continue;
    }

    out += escapeHtml(ch);
    i++;
  }

  return out;
}

// Предварительный проход: находим границы каждого строкового литерала (включая многострочные),
// возвращаем по каждой строке Set позиций начала литералов запроса (" или |).
// Это позволяет не подсвечивать обычные строки на той же линии, где начинается или заканчивается запрос.
function detectQueryStringLines(lines) {
  const queryStartsByLine = Array.from({ length: lines.length }, () => null);
  let inString = false;
  let blockLiterals = [];
  let blockText = '';

  function markLiteral(lineIdx, startCol) {
    if (!queryStartsByLine[lineIdx]) {
      queryStartsByLine[lineIdx] = new Set();
    }
    queryStartsByLine[lineIdx].add(startCol);
  }

  function finishBlock() {
    if (blockLiterals.length > 0 && looksLikeQuery(blockText)) {
      for (const item of blockLiterals) {
        markLiteral(item.lineIdx, item.startCol);
      }
    }
    blockLiterals = [];
    blockText = '';
  }

  function scanCodeTail(line, lineIdx, startIdx) {
    let i = startIdx;
    while (i < line.length) {
      if (line[i] === '/' && line[i + 1] === '/') {
        break;
      }
      if (line[i] === "'") {
        // Пропускаем литерал даты ('20261217')
        let j = i + 1;
        while (j < line.length && line[j] !== "'") j++;
        i = j < line.length ? j + 1 : line.length;
        continue;
      }
      if (line[i] === '"') {
        const openCol = i;
        let j = i + 1;
        let seg = '';
        let closed = false;
        while (j < line.length) {
          if (line[j] === '"') {
            if (line[j + 1] === '"') {
              seg += '""';
              j += 2;
              continue;
            }
            closed = true;
            break;
          }
          seg += line[j];
          j++;
        }
        if (closed) {
          if (looksLikeQuery(seg)) {
            markLiteral(lineIdx, openCol);
          }
          i = j + 1;
          continue;
        }
        inString = true;
        blockLiterals = [{ lineIdx, startCol: openCol }];
        blockText = seg + '\n';
        return;
      }
      i++;
    }
  }

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const leadMatch = line.match(/^([ \t]*)/);
    const leadLen = leadMatch ? leadMatch[1].length : 0;
    const trimmed = line.slice(leadLen);

    if (inString) {
      // Пустая строка, комментарий или инструкция препроцессора между строками литерала допустимы в 1С
      if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('#')) {
        continue;
      }
      if (trimmed.startsWith('|')) {
        const pipePos = leadLen;
        blockLiterals.push({ lineIdx, startCol: pipePos });
        let j = pipePos + 1;
        let closed = false;
        while (j < line.length) {
          if (line[j] === '"') {
            if (line[j + 1] === '"') {
              blockText += '""';
              j += 2;
              continue;
            }
            closed = true;
            inString = false;
            break;
          }
          blockText += line[j];
          j++;
        }
        blockText += '\n';
        if (closed) {
          finishBlock();
          // Разбираем хвост строки после закрывающей кавычки (например, |ИЗ Таблица" + ?(Усл, "\n|ГДЕ ..."))
          if (j + 1 < line.length) {
            scanCodeTail(line, lineIdx, j + 1);
          }
        }
        continue;
      }
      // Некорректное продолжение - закрываем блок и разбираем строку как обычный код
      inString = false;
      finishBlock();
    }

    if (trimmed.startsWith('#') || trimmed.startsWith('&')) {
      continue;
    }

    scanCodeTail(line, lineIdx, 0);
  }

  finishBlock();
  return queryStartsByLine;
}

function highlightCodePart(line, startIdx, queryStartCols, highlightQueries, sdblState) {
  let out = '';
  let i = startIdx;
  const n = line.length;
  let endsInString = false;
  let endsInQuery = false;

  while (i < n) {
    const ch = line[i];

    // Однострочный комментарий
    if (ch === '/' && line[i + 1] === '/') {
      out += `<span class="bsl-comment">${escapeHtml(line.slice(i))}</span>`;
      break;
    }

    // Строковый литерал
    if (ch === '"') {
      const openCol = i;
      let j = i + 1;
      let closed = false;
      while (j < n) {
        if (line[j] === '"') {
          if (line[j + 1] === '"') {
            j += 2;
            continue;
          }
          closed = true;
          break;
        }
        j++;
      }
      const inner = line.slice(i + 1, closed ? j : n);
      const isThisLiteralQuery = Boolean(highlightQueries && queryStartCols && queryStartCols.has(openCol));
      if (isThisLiteralQuery) {
        const localSdbl = closed ? { inStr: false } : sdblState;
        if (!closed) localSdbl.inStr = false;
        out += `<span class="bsl-str-quote">"</span>${highlightQuerySegment(inner, localSdbl)}`;
        if (closed) out += `<span class="bsl-str-quote">"</span>`;
      } else {
        const rawStr = line.slice(i, closed ? j + 1 : n);
        out += `<span class="bsl-str">${escapeHtml(rawStr)}</span>`;
      }
      if (!closed) {
        endsInString = true;
        endsInQuery = isThisLiteralQuery;
        break;
      }
      i = j + 1;
      continue;
    }

    // Литерал даты ('20261217')
    if (ch === "'") {
      let j = i + 1;
      while (j < n && line[j] !== "'") j++;
      if (j < n) j++;
      out += `<span class="bsl-date">${escapeHtml(line.slice(i, j))}</span>`;
      i = j;
      continue;
    }

    // Число
    if (isDigit(ch)) {
      let j = i + 1;
      while (j < n && (isDigit(line[j]) || line[j] === '.')) j++;
      out += `<span class="bsl-num">${escapeHtml(line.slice(i, j))}</span>`;
      i = j;
      continue;
    }

    // Идентификатор или ключевое слово
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < n && isIdentPart(line[j])) j++;
      const word = line.slice(i, j);
      const low = word.toLowerCase();
      if (BSL_KEYWORDS.has(low)) {
        out += `<span class="bsl-kw">${escapeHtml(word)}</span>`;
      } else {
        out += `<span class="bsl-ident">${escapeHtml(word)}</span>`;
      }
      i = j;
      continue;
    }

    // Операторы и знаки пунктуации (красные в Конфигураторе 1С)
    if ('=+-*/%<>()[];,.?:~'.includes(ch)) {
      out += `<span class="bsl-op">${escapeHtml(ch)}</span>`;
      i++;
      continue;
    }

    out += escapeHtml(ch);
    i++;
  }

  return { html: out, endsInString, endsInQuery };
}

// Подсвечивает массив строк BSL и возвращает HTML для каждой строки.
export function highlightBslLines(text, options = {}) {
  const highlightQueries = options.highlightQueries !== false;
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const queryStartsByLine = highlightQueries ? detectQueryStringLines(lines) : [];
  const result = new Array(lines.length);
  let inString = false;
  let inQuery = false;
  const sdblState = { inStr: false };

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const leadMatch = line.match(/^([ \t]*)/);
    const lead = leadMatch ? leadMatch[1] : '';
    const trimmed = line.slice(lead.length);
    const queryCols = queryStartsByLine[idx] || null;

    // Продолжение многострочной строки
    if (inString) {
      if (trimmed === '') {
        // Пустая строка внутри многострочного литерала допустима в 1С и не закрывает строку
        result[idx] = escapeHtml(line);
        continue;
      }
      if (trimmed.startsWith('//')) {
        result[idx] = `${escapeHtml(lead)}<span class="bsl-comment">${escapeHtml(trimmed)}</span>`;
        continue;
      }
      if (trimmed.startsWith('#')) {
        const commentIdx = findCommentOutsideStrings(trimmed);
        if (commentIdx >= 0) {
          const pre = trimmed.slice(0, commentIdx);
          const com = trimmed.slice(commentIdx);
          result[idx] = `${escapeHtml(lead)}<span class="bsl-preproc">${escapeHtml(pre)}</span><span class="bsl-comment">${escapeHtml(com)}</span>`;
        } else {
          result[idx] = `${escapeHtml(lead)}<span class="bsl-preproc">${escapeHtml(trimmed)}</span>`;
        }
        continue;
      }
      if (trimmed.startsWith('|')) {
        const pipeIdx = lead.length;
        let j = pipeIdx + 1;
        let closed = false;
        while (j < line.length) {
          if (line[j] === '"') {
            if (line[j + 1] === '"') {
              j += 2;
              continue;
            }
            closed = true;
            break;
          }
          j++;
        }
        const inner = line.slice(pipeIdx + 1, closed ? j : line.length);
        let html = escapeHtml(lead);
        const isPipeQuery = Boolean(highlightQueries && (inQuery || (queryCols && queryCols.has(pipeIdx))));
        if (isPipeQuery) {
          html += `<span class="q-pipe">|</span>${highlightQuerySegment(inner, sdblState)}`;
          if (closed) {
            html += `<span class="bsl-str-quote">"</span>`;
          }
        } else {
          const seg = line.slice(pipeIdx, closed ? j + 1 : line.length);
          html += `<span class="bsl-str">${escapeHtml(seg)}</span>`;
        }
        if (closed) {
          inString = false;
          inQuery = false;
          sdblState.inStr = false;
          if (j + 1 < line.length) {
            const tail = highlightCodePart(line, j + 1, queryCols, highlightQueries, sdblState);
            html += tail.html;
            inString = tail.endsInString;
            inQuery = tail.endsInQuery;
          }
        }
        result[idx] = html;
        continue;
      }
      inString = false;
      inQuery = false;
      sdblState.inStr = false;
    }

    // Инструкция препроцессора (#Область, #Если, #КонецОбласти и др.)
    if (trimmed.startsWith('#')) {
      const commentIdx = findCommentOutsideStrings(trimmed);
      if (commentIdx >= 0) {
        const pre = trimmed.slice(0, commentIdx);
        const com = trimmed.slice(commentIdx);
        result[idx] = `${escapeHtml(lead)}<span class="bsl-preproc">${escapeHtml(pre)}</span><span class="bsl-comment">${escapeHtml(com)}</span>`;
      } else {
        result[idx] = `${escapeHtml(lead)}<span class="bsl-preproc">${escapeHtml(trimmed)}</span>`;
      }
      continue;
    }

    // Директива компиляции / аннотация (&НаСервере, &НаКлиенте, &Вместо и др.)
    if (trimmed.startsWith('&')) {
      const commentIdx = findCommentOutsideStrings(trimmed);
      if (commentIdx >= 0) {
        const dir = trimmed.slice(0, commentIdx);
        const com = trimmed.slice(commentIdx);
        result[idx] = `${escapeHtml(lead)}<span class="bsl-dir">${escapeHtml(dir)}</span><span class="bsl-comment">${escapeHtml(com)}</span>`;
      } else {
        result[idx] = `${escapeHtml(lead)}<span class="bsl-dir">${escapeHtml(trimmed)}</span>`;
      }
      continue;
    }

    const res = highlightCodePart(line, 0, queryCols, highlightQueries, sdblState);
    result[idx] = res.html;
    inString = res.endsInString;
    inQuery = res.endsInQuery;
  }

  return { lines, htmlLines: result };
}

// Сканирует обычную строку кода начиная с startIdx и возвращает, остается ли открытым многострочный литерал
function scanLineEndsInString(line, startIdx = 0) {
  let i = startIdx;
  while (i < line.length) {
    if (line[i] === '/' && line[i + 1] === '/') {
      return false;
    }
    if (line[i] === "'") {
      let j = i + 1;
      while (j < line.length && line[j] !== "'") j++;
      i = j < line.length ? j + 1 : line.length;
      continue;
    }
    if (line[i] === '"') {
      let j = i + 1;
      let closed = false;
      while (j < line.length) {
        if (line[j] === '"') {
          if (line[j + 1] === '"') {
            j += 2;
            continue;
          }
          closed = true;
          break;
        }
        j++;
      }
      if (!closed) return true;
      i = j + 1;
      continue;
    }
    i++;
  }
  return false;
}

// Вычисляет для каждой строки, находится ли она внутри многострочного строкового литерала.
// Возвращает массив булевых значений: true означает, что строка является частью многострочной строки
// (включая промежуточные пустые строки, комментарии // и директивы # внутри литерала).
function computeMultilineStringMask(lines) {
  const insideMask = new Array(lines.length).fill(false);
  let inString = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();

    if (inString) {
      if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('#')) {
        insideMask[i] = true;
        continue;
      }
      if (trimmed.startsWith('|')) {
        insideMask[i] = true;
        const pipeIdx = line.length - trimmed.length;
        let j = pipeIdx + 1;
        let closed = false;
        while (j < line.length) {
          if (line[j] === '"') {
            if (line[j + 1] === '"') {
              j += 2;
              continue;
            }
            closed = true;
            break;
          }
          j++;
        }
        if (closed) {
          inString = j + 1 < line.length ? scanLineEndsInString(line, j + 1) : false;
        }
        continue;
      }
      inString = false;
    }

    if (trimmed.startsWith('#') || trimmed.startsWith('&')) {
      continue;
    }

    inString = scanLineEndsInString(line, 0);
  }

  return insideMask;
}

// Определяет наличие ключевого слова Экспорт/Export у процедуры или функции
// с однострочным или многострочным списком параметров любой длины.
function detectMethodExport(lines, startLineIdx, openParenCol) {
  const exportAfterParenRe = /^(?:Экспорт|Export)(?=$|[\s;/])/i;
  let depth = 1;
  let inStr = false;
  let closeLineIdx = -1;
  let closeCol = -1;

  for (let li = startLineIdx; li < lines.length && depth > 0; li++) {
    const ln = lines[li];
    let col = li === startLineIdx ? openParenCol + 1 : 0;

    if (inStr && li > startLineIdx) {
      const trimmed = ln.trimStart();
      if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('#')) {
        continue;
      }
      if (trimmed.startsWith('|')) {
        col = ln.length - trimmed.length + 1;
      } else {
        inStr = false;
      }
    }

    while (col < ln.length && depth > 0) {
      const ch = ln[col];
      if (inStr) {
        if (ch === '"') {
          if (ln[col + 1] === '"') {
            col += 2;
            continue;
          }
          inStr = false;
        }
        col++;
        continue;
      }
      if (ch === '/' && ln[col + 1] === '/') {
        break;
      }
      if (ch === '"') {
        inStr = true;
        col++;
        continue;
      }
      if (ch === "'") {
        col++;
        while (col < ln.length && ln[col] !== "'") col++;
        if (col < ln.length) col++;
        continue;
      }
      if (ch === '(') {
        depth++;
      } else if (ch === ')') {
        depth--;
        if (depth === 0) {
          closeLineIdx = li;
          closeCol = col;
          break;
        }
      }
      col++;
    }
  }

  if (closeLineIdx === -1) return false;

  // Проверяем хвост строки после закрывающей скобки и (если там пусто/комментарий) ближайшую следующую строку кода
  for (let li = closeLineIdx; li < Math.min(lines.length, closeLineIdx + 5); li++) {
    const rawPart = li === closeLineIdx ? lines[li].slice(closeCol + 1) : lines[li];
    const commentIdx = findCommentOutsideStrings(rawPart);
    const codePart = (commentIdx >= 0 ? rawPart.slice(0, commentIdx) : rawPart).trim();
    if (!codePart) continue;
    return exportAfterParenRe.test(codePart);
  }
  return false;
}

// Извлекает структуру модуля для оглавления: области (#Область), процедуры и функции с границами строк.
export function extractOutline(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const insideStringMask = computeMultilineStringMask(lines);
  const items = [];
  const regionStack = [];
  let currentMethod = null;
  let lastDirective = '';

  const regionStartRe = /^\s*#(Область|Region)\s+([^\s/]+)/i;
  const regionEndRe = /^\s*#(КонецОбласти|EndRegion)(?=$|[\s/])/i;
  const dirRe = /^\s*&([А-Яа-яЁёA-Za-z0-9_]+)/;
  const methodRe = /^\s*(?:Асинх\s+|Async\s+)?(Процедура|Функция|Procedure|Function)\s+([А-Яа-яЁёA-Za-z_][А-Яа-яЁёA-Za-z0-9_]*)\s*\(/i;
  const methodEndRe = /^\s*(КонецПроцедуры|КонецФункции|EndProcedure|EndFunction)(?=$|[\s;/])/i;

  for (let i = 0; i < lines.length; i++) {
    if (insideStringMask[i]) continue;
    const ln = lines[i];
    const trimmed = ln.trim();
    if (!trimmed) continue;

    const rs = ln.match(regionStartRe);
    if (rs) {
      const regItem = {
        kind: 'region',
        name: rs[2],
        line: i + 1,
        endLine: lines.length,
        depth: regionStack.length,
      };
      items.push(regItem);
      regionStack.push(regItem);
      lastDirective = '';
      continue;
    }

    if (regionEndRe.test(ln)) {
      if (regionStack.length > 0) {
        const closed = regionStack.pop();
        closed.endLine = i + 1;
      }
      lastDirective = '';
      continue;
    }

    if (methodEndRe.test(ln)) {
      if (currentMethod) {
        currentMethod.endLine = i + 1;
        currentMethod = null;
      }
      lastDirective = '';
      continue;
    }

    const dm = ln.match(dirRe);
    if (dm) {
      lastDirective = '&' + dm[1];
      continue;
    }

    const mm = ln.match(methodRe);
    if (mm) {
      const kw = mm[1].toLowerCase();
      const isFunc = kw === 'функция' || kw === 'function';
      const openParenCol = ln.indexOf('(', mm.index + mm[0].length - 1);
      const isExport = openParenCol >= 0 ? detectMethodExport(lines, i, openParenCol) : false;
      const mItem = {
        kind: isFunc ? 'func' : 'proc',
        name: mm[2],
        isExport,
        directive: lastDirective,
        line: i + 1,
        endLine: lines.length,
        depth: regionStack.length,
      };
      items.push(mItem);
      currentMethod = mItem;
      lastDirective = '';
      continue;
    }

    if (!trimmed.startsWith('//')) {
      lastDirective = '';
    }
  }

  return items;
}

// Извлекает сворачиваемые многострочные блоки комментариев (2 и более подряд идущих строк // вне многострочных строк).
export function extractCommentFolds(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const insideStringMask = computeMultilineStringMask(lines);
  const blocks = [];
  let start = -1;

  for (let i = 0; i < lines.length; i++) {
    const isCommentLine = !insideStringMask[i] && /^\s*\/\//.test(lines[i]);
    if (isCommentLine) {
      if (start === -1) start = i + 1;
    } else if (start !== -1) {
      const end = i;
      if (end > start) {
        blocks.push({ kind: 'comment', name: 'Комментарий', line: start, endLine: end });
      }
      start = -1;
    }
  }
  if (start !== -1 && lines.length > start) {
    blocks.push({ kind: 'comment', name: 'Комментарий', line: start, endLine: lines.length });
  }

  return blocks;
}
