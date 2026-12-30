// Tests apps-script/Code.gs on a simulated sheet. Run: node tests/test-server.js
const assert = require('assert');
const path = require('path');
const { makeEnv } = require('./gas-mock');

const env = makeEnv(path.join(__dirname, '../apps-script/Code.gs'));
let passed = 0;
const eq = (what, actual, expected) => { assert.deepStrictEqual(actual, expected, what); passed++; };
let session;
const post = (action, data) => env.post({ action, session, ...data });
const books = () => env.post({ action: 'open' }).books;

eq('missing tabs are reported', post('open'), { error: 'setup_missing' });
env.setup();
const sheet = env.sheets['Könyvek'], deleted = env.sheets['Törölt könyvek'], settings = env.sheets['Beállítások'];
eq('an empty library opens for visitors', post('open'), { books: [], librarian: false });

// Password
eq('no login while the password cell is empty', post('login', { password: '' }), { error: 'no_password' });
settings.type(2, ['Könyvtárosi jelszó', 'titok1']);
eq('wrong password', post('login', { password: 'titok2' }), { error: 'wrong_password' });
eq('empty password', post('login', { password: '' }), { error: 'wrong_password' });
eq('changes need a login', post('create', { book: { title: 'X' } }), { error: 'login_required' });
session = post('login', { password: ' titok1 ' }).session;
eq('right password logs in', post('open').librarian, true);
eq('a made-up session does not', env.post({ action: 'open', session: 'x' }).librarian, false);

// Adding
eq('new book: tidy text, all copies available, no shelf',
  post('create', { book: { title: '  Egri   csillagok ', authors: 'Gárdonyi Géza', publisher: 'Móra', year: 1987, copies: 5 } }),
  { id: 1, title: 'Egri csillagok', authors: 'Gárdonyi Géza', publisher: 'Móra', year: 1987, copies: 5, available: 5, shelf: '' });
eq('the title alone is enough', post('create', { book: { title: '1984', year: null } }),
  { id: 2, title: '1984', authors: '', publisher: '', year: null, copies: 1, available: 1, shelf: '' });
eq('a title made of digits stays text', sheet.row(3)[1], '1984');
eq('a title starting with "=" is not a formula', post('create', { book: { title: '=1+1' } }).title, '=1+1');
eq('and is read back unchanged', books()[2].title, '=1+1');
post('create', { key: 'k1', book: { title: 'Tüskevár' } });
eq('a repeated request adds nothing twice', [post('create', { key: 'k1', book: { title: 'Tüskevár' } }).id, books().length], [4, 4]);
for (const [error, book] of [
  ['invalid_title', { title: ' ' }], ['invalid_title', {}], ['invalid_title', { title: 'x'.repeat(301) }],
  ['invalid_year', { title: 'X', year: 19877 }], ['invalid_year', { title: 'X', year: 'régi' }],
  ['invalid_copies', { title: 'X', copies: 0 }], ['invalid_copies', { title: 'X', copies: 1.5 }],
]) eq(`refused: ${JSON.stringify(book).slice(0, 40)}`, post('create', { book }), { error });

// Changing
eq('the shelf can be added later, and "1/2" stays text', post('update', { id: 1, changes: { shelf: '1/2' } }).shelf, '1/2');
eq('also after reading it back', books()[0].shelf, '1/2');
eq('availability', post('update', { id: 1, changes: { available: 3 } }).available, 3);
eq('a new copy is available', post('update', { id: 1, changes: { copies: 6 } }).available, 4);
eq('available never exceeds copies', post('update', { id: 1, changes: { available: 50 } }).available, 6);
post('update', { id: 1, changes: { available: 1 } });
eq('and never drops below zero', post('update', { id: 1, changes: { copies: 1 } }).available, 0);
eq('unknown book', post('update', { id: 99, changes: { shelf: 'A' } }), { error: 'book_not_found' });
eq('many books on one shelf', [post('shelve', { ids: [1, 3], shelf: ' B2 ' }).shelf, books().map(b => b.shelf)], ['B2', ['B2', '', 'B2', '']]);

// Deleting
post('delete', { id: 2 });
eq('a deleted book moves to its own tab', [books().map(b => b.id), deleted.row(2)[1]], [[1, 3, 4], '1984']);
eq('its number is not used again', post('create', { book: { title: 'Abigél' } }).id, 5);
eq('undo brings it back', [post('restore', { id: 2 }).title, books().length, deleted.getLastRow()], ['1984', 5, 1]);

// Working in the sheet by hand
sheet.type(7, ['', 'Kincskereső kisködmön', 'Móra Ferenc', '', '1999.', '', '']);
sheet.type(8, [1, 1984, 'George Orwell', '', '1989', 3, 2, 'C1']);
sheet.type(9, ['', '', 'csak szerző']);
const pasted = books();
eq('pasted rows get their own numbers', pasted.map(b => b.id), [1, 3, 4, 5, 2, 6, 7]);
eq('missing numbers mean one available copy', [pasted[5].copies, pasted[5].available, pasted[5].year], [1, 1, null]);
eq('numbers and text both work', [pasted[6].title, pasted[6].year, pasted[6].available], ['1984', 1989, 2]);
post('update', { id: 6, changes: { shelf: 'A1' } });
eq('changing one field keeps the rest of the row', sheet.row(7).slice(1, 8), ['Kincskereső kisködmön', 'Móra Ferenc', '', '1999.', '', '', 'A1']);

// More than 1000 books
for (let r = 10; r <= 1000; r++) sheet.type(r, [r, 'Könyv ' + r]);
eq('the sheet grows when it is full', post('create', { book: { title: 'Ezeregyedik' } }).title, 'Ezeregyedik');
eq('and the book is there', books().pop().title, 'Ezeregyedik');

// Ending a login
settings.type(2, ['Könyvtárosi jelszó', 12345]);
eq('a new password ends old logins', post('open').librarian, false);
session = post('login', { password: '12345' }).session;
eq('a password of digits works', post('open').librarian, true);
post('logout');
eq('logout', post('open').librarian, false);
for (let i = 0; i < 30; i++) post('login', { password: 'x' });
eq('guessing is stopped', post('login', { password: '12345' }), { error: 'too_many_attempts' });
eq('nothing internal leaks out', env.post(null), { error: 'server_error' });

console.log(`${passed} server tests passed`);
