// Алгоритм Myers O((N+M)*D), разбор unified diff и нормализация переводов строк.

// Единая нормализация переводов строк (\r\n и одиночный \r -> \n)
export function normalizeLineEndings(text) {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

// Разбирает заголовки unified diff (--unified=0) в массивы номеров строк
export function parseUnifiedDiffHunks(diffText) {
  const added = [];
  const modified = [];
  const deletedAfter = [];
  const lines = normalizeLineEndings(diffText).split('\n');
  const hunkRe = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

  for (const ln of lines) {
    const m = ln.match(hunkRe);
    if (!m) continue;
    const oldCount = m[2] === undefined ? 1 : Number(m[2]);
    const newStart = Number(m[3]);
    const newCount = m[4] === undefined ? 1 : Number(m[4]);

    if (oldCount === 0 && newCount > 0) {
      for (let i = 0; i < newCount; i++) added.push(newStart + i);
    } else if (oldCount > 0 && newCount > 0) {
      const common = Math.min(oldCount, newCount);
      for (let i = 0; i < common; i++) modified.push(newStart + i);
      for (let i = common; i < newCount; i++) added.push(newStart + i);
    } else if (oldCount > 0 && newCount === 0) {
      // 0 означает удаление строк перед 1-й строкой файла
      deletedAfter.push(Math.max(0, newStart));
    }
  }
  return { added, modified, deletedAfter };
}

// Алгоритм Myers O((N+M)*D) для точного построчного diff на файлах любого размера
// без квадратичного лимита N*M (откат к блочному сравнению только при D > 2500 измененных строк)
export function computeMyersOps(aMid, bMid, prefix) {
  const n = aMid.length;
  const m = bMid.length;
  const maxD = Math.min(n + m, 2500);
  const offset = maxD;
  const v = new Int32Array(2 * maxD + 1);
  const trace = [];

  let foundD = -1;
  for (let d = 0; d <= maxD; d++) {
    const snap = new Int32Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;
      while (x < n && y < m && aMid[x] === bMid[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      snap[k + d] = x;
      if (x >= n && y >= m) {
        foundD = d;
        break;
      }
    }
    trace.push(snap);
    if (foundD >= 0) break;
  }

  if (foundD < 0) return null;

  const revOps = [];
  let x = n;
  let y = m;
  for (let d = foundD; d > 0; d--) {
    const prev = trace[d - 1];
    const k = x - y;
    const prevK =
      k === -d || (k !== d && prev[k - 1 + (d - 1)] < prev[k + 1 + (d - 1)])
        ? k + 1
        : k - 1;
    const prevX = prev[prevK + (d - 1)];
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      x--;
      y--;
      revOps.push({ type: 'eq', o: prefix + x + 1, n: prefix + y + 1 });
    }
    if (x === prevX) {
      y--;
      revOps.push({ type: 'ins', o: prefix + x + 1, n: prefix + y + 1 });
    } else {
      x--;
      revOps.push({ type: 'del', o: prefix + x + 1, n: prefix + y + 1 });
    }
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    revOps.push({ type: 'eq', o: prefix + x + 1, n: prefix + y + 1 });
  }
  revOps.reverse();
  return revOps;
}

// Строит компактный список выровненных блоков [type, oldStart, oldCount, newStart, newCount] (1-based)
export function computeAlignedHunks(oldText, newText) {
  const normOld = normalizeLineEndings(oldText);
  const normNew = normalizeLineEndings(newText);
  const a = normOld.split('\n');
  const b = normNew.split('\n');
  const hunks = [];

  if (normOld === normNew) {
    if (a.length > 0) hunks.push(['eq', 1, a.length, 1, b.length]);
    return hunks;
  }

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  if (prefix > 0) {
    hunks.push(['eq', 1, prefix, 1, prefix]);
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);

  if (aMid.length === 0 && bMid.length > 0) {
    hunks.push(['ins', prefix + 1, 0, prefix + 1, bMid.length]);
  } else if (bMid.length === 0 && aMid.length > 0) {
    hunks.push(['del', prefix + 1, aMid.length, prefix + 1, 0]);
  } else if (aMid.length > 0 && bMid.length > 0) {
    const ops = computeMyersOps(aMid, bMid, prefix);
    if (!ops) {
      hunks.push(['mod', prefix + 1, aMid.length, prefix + 1, bMid.length]);
    } else {
      let k = 0;
      while (k < ops.length) {
        if (ops[k].type === 'eq') {
          const oStart = ops[k].o;
          const nStart = ops[k].n;
          let cnt = 0;
          while (k < ops.length && ops[k].type === 'eq') {
            cnt++;
            k++;
          }
          hunks.push(['eq', oStart, cnt, nStart, cnt]);
        } else {
          let oStart = null;
          let nStart = null;
          let delCnt = 0;
          let insCnt = 0;
          const fallbackO = ops[k].o;
          const fallbackN = ops[k].n;
          while (k < ops.length && ops[k].type !== 'eq') {
            if (ops[k].type === 'del') {
              if (oStart === null) oStart = ops[k].o;
              delCnt++;
            } else {
              if (nStart === null) nStart = ops[k].n;
              insCnt++;
            }
            k++;
          }
          if (delCnt > 0 && insCnt > 0) {
            hunks.push(['mod', oStart, delCnt, nStart, insCnt]);
          } else if (delCnt > 0) {
            hunks.push(['del', oStart, delCnt, fallbackN, 0]);
          } else if (insCnt > 0) {
            hunks.push(['ins', fallbackO, 0, nStart, insCnt]);
          }
        }
      }
    }
  }

  if (suffix > 0) {
    hunks.push(['eq', a.length - suffix + 1, suffix, b.length - suffix + 1, suffix]);
  }
  return hunks;
}

// Вычисляет построчный diff на базе общего движка Myers (для файлов вне Git и эталонов)
export function computeSessionDiff(oldText, newText) {
  const normOld = normalizeLineEndings(oldText);
  const normNew = normalizeLineEndings(newText);
  if (normOld === normNew) return null;
  const hunks = computeAlignedHunks(normOld, normNew);
  const added = [];
  const modified = [];
  const deletedAfter = [];

  for (const [type, _oStart, oCnt, nStart, nCnt] of hunks) {
    if (type === 'eq') continue;
    if (type === 'mod') {
      const common = Math.min(oCnt, nCnt);
      for (let i = 0; i < common; i++) modified.push(nStart + i);
      for (let i = common; i < nCnt; i++) added.push(nStart + i);
    } else if (type === 'ins') {
      for (let i = 0; i < nCnt; i++) added.push(nStart + i);
    } else if (type === 'del') {
      // 0 означает удаление строк перед 1-й строкой файла
      deletedAfter.push(Math.max(0, nStart - 1));
    }
  }

  if (added.length === 0 && modified.length === 0 && deletedAfter.length === 0) {
    return null;
  }
  return { source: 'session', added, modified, deletedAfter };
}
