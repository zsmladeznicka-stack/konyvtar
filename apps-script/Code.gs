/**
 * Server of the school library catalogue: Google Apps Script attached to a Google Sheet.
 * The sheet is the database, and it can also be edited by hand. Installation: README.md.
 */
const SHEET = { BOOKS: 'Könyvek', DELETED: 'Törölt könyvek', SETTINGS: 'Beállítások' };

const HEADER = ['ID', 'Cím', 'Szerző(k)', 'Kiadó', 'Kiadás éve', 'Példányszám', 'Elérhető', 'Polc', 'Felvéve', 'Módosítva'];
const C = { id: 0, title: 1, authors: 2, publisher: 3, year: 4, copies: 5, available: 6, shelf: 7, created: 8, updated: 9 };
// Text columns are plain text ('@'), otherwise the title "1984" would become a number and the shelf "1/2" a date.
const DATE = 'yyyy-mm-dd hh:mm';
const FORMATS = ['0', '@', '@', '@', '0', '0', '0', '@', DATE, DATE];
const PASSWORD_LABEL = 'Könyvtárosi jelszó';

const SESSION_SECONDS = 6 * 3600; // the most that CacheService allows
const MAX_FAILURES = 30;          // wrong passwords from all visitors together...
const FAILURE_SECONDS = 15 * 60;  // ...within this time
const MAX_COPIES = 9999;

/** Run once by hand from the editor. Creates the missing tabs and leaves existing ones alone. */
function setup() {
  const ss = SpreadsheetApp.getActive();
  [SHEET.BOOKS, SHEET.DELETED].forEach(name => {
    if (ss.getSheetByName(name)) return;
    const sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, HEADER.length).setValues([HEADER]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    FORMATS.forEach((format, i) => sheet.getRange(2, i + 1, sheet.getMaxRows() - 1, 1).setNumberFormat(format));
    sheet.setColumnWidth(C.title + 1, 280).setColumnWidth(C.authors + 1, 200).setColumnWidth(C.publisher + 1, 160);
  });
  if (!ss.getSheetByName(SHEET.SETTINGS)) {
    const sheet = ss.insertSheet(SHEET.SETTINGS);
    sheet.getRange(1, 1, 1, 2).setValues([['Beállítás', 'Érték']]).setFontWeight('bold');
    sheet.getRange(2, 1).setValue(PASSWORD_LABEL);
    sheet.getRange(2, 2).setNumberFormat('@');
    sheet.setColumnWidth(1, 200).setColumnWidth(2, 200);
  }
}

function doGet() {
  return ContentService.createTextOutput('OK');
}

function doPost(e) {
  let out;
  try {
    out = handle_(JSON.parse(e.postData.contents));
  } catch (err) {
    // Known problems are thrown as short codes that the page translates.
    const code = String(err && err.message || err);
    if (!/^[a-z_]+$/.test(code)) console.error(err);
    out = { error: /^[a-z_]+$/.test(code) ? code : 'server_error' };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(req) {
  if (req.action === 'open') return { books: list_(), librarian: isLibrarian_(req.session) };
  if (req.action === 'login') return { session: login_(req.password), books: list_() };
  if (!isLibrarian_(req.session)) throw new Error('login_required');
  switch (req.action) {
    case 'logout': CacheService.getScriptCache().remove('s_' + req.session); return {};
    case 'create': return withLock_(() => create_(req.book || {}, req.key));
    case 'update': return withLock_(() => update_(Number(req.id), req.changes || {}));
    case 'shelve': return withLock_(() => shelve_(req.ids || [], req.shelf));
    case 'delete': return withLock_(() => move_(Number(req.id), SHEET.BOOKS, SHEET.DELETED));
    case 'restore': return withLock_(() => move_(Number(req.id), SHEET.DELETED, SHEET.BOOKS));
  }
  throw new Error('bad_request');
}

/** Changes run one at a time, and are fully written before the next one starts. */
function withLock_(job) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (e) {
    throw new Error('busy');
  }
  try {
    return job();
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

// ---------- Password ----------

function password_() {
  const row = sheet_(SHEET.SETTINGS).getDataRange().getValues().find(r => String(r[0]).trim() === PASSWORD_LABEL);
  const password = row ? String(row[1]).trim() : '';
  if (!password) throw new Error('no_password');
  return password;
}

function digest_(text) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
}

function login_(password) {
  const cache = CacheService.getScriptCache();
  const failures = Number(cache.get('failures')) || 0;
  if (failures >= MAX_FAILURES) throw new Error('too_many_attempts');
  const stored = password_();
  if (String(password || '').trim() !== stored) {
    cache.put('failures', String(failures + 1), FAILURE_SECONDS);
    throw new Error('wrong_password');
  }
  const session = Utilities.getUuid() + Utilities.getUuid();
  cache.put('s_' + session, digest_(stored), SESSION_SECONDS);
  return session;
}

/** A login lasts 6 hours from its last use, and ends as soon as the password in the sheet is changed. */
function isLibrarian_(session) {
  if (!session) return false;
  const cache = CacheService.getScriptCache();
  const digest = cache.get('s_' + session);
  if (!digest || digest !== digest_(password_())) return false;
  cache.put('s_' + session, digest, SESSION_SECONDS);
  return true;
}

// ---------- Reading ----------

function sheet_(name) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sheet) throw new Error('setup_missing');
  return sheet;
}

function rows_(sheet) {
  const last = sheet.getLastRow();
  return last < 2 ? [] : sheet.getRange(2, 1, last - 1, HEADER.length).getValues();
}

const text_ = value => String(value).replace(/\s+/g, ' ').trim();

/** Rows typed or pasted into the sheet may miss the numbers: one copy, all of them available. */
function book_(row) {
  const copies = Math.max(1, Math.floor(Number(row[C.copies])) || 1);
  const available = text_(row[C.available]) === '' ? copies : Math.floor(Number(row[C.available])) || 0;
  const year = text_(row[C.year]);
  return {
    id: Number(row[C.id]),
    title: text_(row[C.title]),
    authors: text_(row[C.authors]),
    publisher: text_(row[C.publisher]),
    year: /^\d{4}$/.test(year) ? Number(year) : null,
    copies: copies,
    available: Math.max(0, Math.min(copies, available)),
    shelf: text_(row[C.shelf]),
  };
}

function list_() {
  const sheet = sheet_(SHEET.BOOKS);
  let rows = rows_(sheet);
  if (missingIds_(rows).length) rows = withLock_(() => fillIds_(sheet));
  return rows.filter(r => text_(r[C.title])).map(book_);
}

/** Positions of books added by hand: without an ID, or copied together with the ID of another book. */
function missingIds_(rows) {
  const seen = {};
  const missing = [];
  rows.forEach((r, i) => {
    if (!text_(r[C.title])) return;
    const id = Number(r[C.id]);
    if (!(id > 0) || Math.floor(id) !== id || seen[id]) missing.push(i);
    seen[id] = true;
  });
  return missing;
}

function fillIds_(sheet) {
  const rows = rows_(sheet);
  let next = nextId_(rows);
  missingIds_(rows).forEach(i => { rows[i][C.id] = next++; });
  sheet.getRange(2, 1, rows.length, 1).setValues(rows.map(r => [r[C.id]]));
  return rows;
}

function nextId_(rows) {
  return rows.concat(rows_(sheet_(SHEET.DELETED))).reduce((max, r) => Math.max(max, Number(r[C.id]) || 0), 0) + 1;
}

/** Row number in the sheet. Looked up every time, so the sheet can be sorted and edited by hand. */
function find_(rows, id) {
  const i = rows.findIndex(r => Number(r[C.id]) === id && text_(r[C.title]));
  if (i < 0) throw new Error('book_not_found');
  return i + 2;
}

// ---------- Writing ----------

/** A leading "=" would turn the text into a formula. The space is trimmed again when reading. */
const cell_ = value => typeof value === 'string' && value.charAt(0) === '=' ? ' ' + value : value;

function append_(sheet, row) {
  const at = sheet.getLastRow() + 1;
  if (at > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 200);
  sheet.getRange(at, 1, 1, HEADER.length).setNumberFormats([FORMATS]).setValues([row.map(cell_)]);
}

function cleanText_(value, max, error) {
  if (typeof value !== 'string' || text_(value).length > max) throw new Error(error);
  return text_(value);
}

function cleanNumber_(value, min, max, error) {
  if (!/^\d+$/.test(String(value)) || Number(value) < min || Number(value) > max) throw new Error(error);
  return Number(value);
}

/** Checks only the fields that were sent. */
function clean_(input) {
  const out = {};
  const texts = { title: 300, authors: 300, publisher: 200, shelf: 40 };
  Object.keys(texts).forEach(key => {
    if (key in input) out[key] = cleanText_(input[key], texts[key], 'invalid_' + key);
  });
  if (out.title === '') throw new Error('invalid_title');
  if ('year' in input) {
    out.year = input.year === null || input.year === '' ? ''
      : cleanNumber_(input.year, 1400, new Date().getFullYear() + 1, 'invalid_year');
  }
  if ('copies' in input) out.copies = cleanNumber_(input.copies, 1, MAX_COPIES, 'invalid_copies');
  if ('available' in input) out.available = cleanNumber_(input.available, 0, MAX_COPIES, 'invalid_available');
  return out;
}

/** The page sends a key with each new book, so repeating a request after a lost answer adds nothing twice. */
function create_(input, key) {
  const cache = CacheService.getScriptCache();
  const sheet = sheet_(SHEET.BOOKS);
  const rows = rows_(sheet);
  const done = key && cache.get('c_' + key);
  if (done) return book_(rows[find_(rows, Number(done)) - 2]);

  const book = Object.assign({ authors: '', publisher: '', year: '', copies: 1, shelf: '' }, clean_(input));
  if (!book.title) throw new Error('invalid_title');
  const now = new Date();
  const row = [nextId_(rows), book.title, book.authors, book.publisher, book.year, book.copies, book.copies, book.shelf, now, now];
  append_(sheet, row);
  if (key) cache.put('c_' + key, String(row[C.id]), SESSION_SECONDS);
  return book_(row);
}

/** Writes only the changed cells, so notes and other columns in the sheet stay as they are. */
function update_(id, input) {
  const sheet = sheet_(SHEET.BOOKS);
  const rows = rows_(sheet);
  const at = find_(rows, id);
  const row = rows[at - 2];
  const old = book_(row);
  const changes = clean_(input);
  if ('copies' in changes || 'available' in changes) {
    const copies = 'copies' in changes ? changes.copies : old.copies;
    // Copies that arrive are available, copies that go were on the shelf.
    const available = 'available' in changes ? changes.available : old.available + copies - old.copies;
    changes.available = Math.max(0, Math.min(copies, available));
  }
  changes.updated = new Date();
  Object.keys(changes).forEach(key => {
    row[C[key]] = changes[key];
    sheet.getRange(at, C[key] + 1).setNumberFormat(FORMATS[C[key]]).setValue(cell_(changes[key]));
  });
  return book_(row);
}

/** Puts many books on one shelf. */
function shelve_(ids, shelf) {
  const sheet = sheet_(SHEET.BOOKS);
  const rows = rows_(sheet);
  const name = cleanText_(shelf, 40, 'invalid_shelf');
  const wanted = {};
  ids.forEach(id => { wanted[Number(id)] = true; });
  const cells = [];
  rows.forEach((r, i) => { if (wanted[Number(r[C.id])]) cells.push('H' + (i + 2)); });
  if (cells.length) sheet.getRangeList(cells).setNumberFormat('@').setValue(cell_(name));
  return { shelf: name };
}

/** Deleted books are kept on their own tab, so a deletion can be undone, even much later by hand. */
function move_(id, fromName, toName) {
  const from = sheet_(fromName);
  const rows = rows_(from);
  const at = find_(rows, id);
  append_(sheet_(toName), rows[at - 2]);
  from.deleteRow(at);
  return book_(rows[at - 2]);
}
