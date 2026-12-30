// A small stand-in for Google Sheets and Apps Script, so that Code.gs can run in Node.
// Like the real sheet it turns text into numbers, dates or formulas unless the cell is plain text,
// and refuses to write below its last row.
const fs = require('fs');
const vm = require('vm');
const crypto = require('crypto');

function makeSheet(rowCount = 1000) {
  const cells = [], formats = [];
  let max = rowCount;
  const at = (grid, r, c) => (grid[r - 1] || [])[c - 1];
  const set = (grid, r, c, v) => { (grid[r - 1] = grid[r - 1] || [])[c - 1] = v; };

  function store(r, c, value) {
    if (typeof value === 'string') {
      if (value.startsWith('=')) throw new Error(`Formula written to row ${r}, column ${c}: ${value}`);
      if (at(formats, r, c) !== '@') {
        if (/^\s*[+-]?\d+([.,]\d+)?\s*$/.test(value)) value = Number(value.replace(',', '.'));
        else if (/^\d{1,2}[/.]\d{1,2}/.test(value)) value = new Date(2026, 0, 1);
      }
    }
    set(cells, r, c, value);
  }

  function range(r, c, rows = 1, columns = 1) {
    if (r < 1 || rows < 1 || r + rows - 1 > max) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
    const each = fn => { for (let i = 0; i < rows; i++) for (let j = 0; j < columns; j++) fn(r + i, c + j, i, j); return self; };
    const self = {
      getValues: () => Array.from({ length: rows }, (_, i) => Array.from({ length: columns }, (_, j) => at(cells, r + i, c + j) ?? '')),
      setValues: v => {
        if (v.length !== rows || v.some(row => row.length !== columns)) throw new Error('Wrong size');
        return each((y, x, i, j) => store(y, x, v[i][j]));
      },
      setValue: v => each((y, x) => store(y, x, v)),
      setNumberFormat: f => each((y, x) => set(formats, y, x, f)),
      setNumberFormats: f => each((y, x, i, j) => set(formats, y, x, f[i][j])),
      setFontWeight: () => self,
    };
    return self;
  }

  const sheet = {
    getRange: range,
    getRangeList(names) {
      const ranges = names.map(n => range(Number(n.slice(1)), n.charCodeAt(0) - 64));
      const self = {
        setValue: v => { ranges.forEach(x => x.setValue(v)); return self; },
        setNumberFormat: f => { ranges.forEach(x => x.setNumberFormat(f)); return self; },
      };
      return self;
    },
    getLastRow: () => { for (let i = cells.length; i > 0; i--) if ((cells[i - 1] || []).some(v => v !== '' && v != null)) return i; return 0; },
    getDataRange: () => range(1, 1, Math.max(1, sheet.getLastRow()), Math.max(1, ...cells.map(r => (r || []).length))),
    getMaxRows: () => max,
    insertRowsAfter: (_, n) => { max += n; },
    deleteRow: n => { cells.splice(n - 1, 1); formats.splice(n - 1, 1); max--; },
    setFrozenRows: () => sheet,
    setColumnWidth: () => sheet,
    /** For tests: types a row by hand, exactly as given. */
    type: (r, values) => { if (r > max) max = r; values.forEach((v, i) => set(cells, r, i + 1, v)); },
    row: r => range(r, 1, 1, 10).getValues()[0],
  };
  return sheet;
}

function makeEnv(codePath) {
  const sheets = {}, cache = {};
  const context = vm.createContext({
    console,
    SpreadsheetApp: {
      getActive: () => ({ getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = makeSheet()) }),
      flush() {},
    },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      computeDigest: (_, text) => [...crypto.createHash('sha256').update(text).digest()],
      base64Encode: bytes => Buffer.from(bytes).toString('base64'),
      DigestAlgorithm: { SHA_256: 1 },
      Charset: { UTF_8: 1 },
    },
    ContentService: { MimeType: { JSON: 1 }, createTextOutput: text => ({ text, setMimeType() { return this; } }) },
  });
  vm.runInContext(fs.readFileSync(codePath, 'utf8'), context);
  return {
    sheets, cache,
    setup: () => context.setup(),
    post: request => JSON.parse(context.doPost({ postData: { contents: JSON.stringify(request) } }).text),
  };
}

module.exports = { makeEnv };
