// Tests "Did you mean…?". Run: node tests/test-spelling.mjs
import assert from 'node:assert';
import authors from '../js/authors.js';
import { speller } from '../js/spelling.js';

const author = speller(authors), publisher = speller();
let failed = 0;
const test = (name, pairs, check) => {
  const wrong = Object.entries(pairs).filter(([typed, expected]) => check(typed) !== expected);
  if (wrong.length) failed++;
  console.log(wrong.length ? 'FAIL ' : 'ok   ', name, ...wrong.map(([typed, expected]) => `\n      ${typed}: ${check(typed)} instead of ${expected}`));
};

test('typos in authors are found', {
  'Móricz Zsigmnod': 'Móricz Zsigmond', 'Mricz Zsigmond': 'Móricz Zsigmond', 'Gardonyi Geza': 'Gárdonyi Géza', 'Petöfi Sándor': 'Petőfi Sándor',
  'Lázár Ervín': 'Lázár Ervin', 'szabó magda': 'Szabó Magda', 'SzabóMagda': 'Szabó Magda', 'Jules Vern': 'Jules Verne',
  'Agatha Cristie': 'Agatha Christie', 'Wiliam Shakespeare': 'William Shakespeare', 'Antoine de Saint-Exupery': 'Antoine de Saint-Exupéry',
  'J. K. Rowlnig': 'J. K. Rowling', 'Milan Rufus': 'Milan Rúfus', 'Pavol Dobšinsky': 'Pavol Dobšinský', 'Grendel Lajso': 'Grendel Lajos', 'Tözsér Árpád': 'Tőzsér Árpád',
}, typed => author(typed));

test('correct names are left alone', Object.fromEntries([
  'Móricz Zsigmond', 'Kovács Hanna', 'Nagy Béla', 'J. K. Rowling', 'J.K. Rowling', 'Joanne Kathleen Rowling', 'Antoine de Saint Exupéry', 'Verne Gyula', 'Verne', 'Spiró György',
  'Dr. Kiss Anna', 'Jacob Grimm és Wilhelm Grimm', '', '.', 'X',
].map(name => [name, null])), typed => author(typed));

const used = ['Móra Kiadó', 'Európa', 'Mladé letá', 'Osiris', 'Park', 'Slovenský spisovateľ'];
test('publishers are compared with the catalogue', {
  'Mora Kiadó': 'Móra Kiadó', 'Móra Kidaó': 'Móra Kiadó', 'Europa': 'Európa', 'Mlade leta': 'Mladé letá', 'Ozsiris': 'Osiris', 'Slovensky spisovatel': 'Slovenský spisovateľ',
  'Móra Kiadó': null, 'Part': null, 'Animus': null, 'Tatran': null,
}, typed => publisher(typed, used));

test('names from the catalogue count as correct', { 'Kovách Anna': null, 'Kováhc Anna': 'Kovách Anna' }, typed => author(typed, ['Kovách Anna']));

const start = performance.now();
for (let i = 0; i < 50; i++) author('Móricz Zsigmnod', used);
const time = (performance.now() - start) / 50;
assert.ok(time < 50, `one check takes ${time} ms`);
console.log(`\n${authors.length} authors, ${time.toFixed(1)} ms for one check`);
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
