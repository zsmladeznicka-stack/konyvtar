// Tests the page in a browser, on a simulated sheet. Needs Playwright. Run: node tests/test-ui.js [folder for screenshots]
const assert = require('assert');
const { chromium } = require('playwright');
const { start } = require('./local-server');

(async () => {
  const { env, server, url } = await start({ port: 0, delay: 400 });
  const sheet = env.sheets['Könyvek'];
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const keys = page.keyboard;
  const problems = [];
  let failed = 0;
  page.on('pageerror', e => problems.push(e.message));
  const step = async (name, test) => {
    try { await test(); console.log('ok   ', name); } catch (e) { failed++; console.log('FAIL ', name, '\n     ', e.message.split('\n').slice(0, 6).join('\n      ')); }
  };
  const saved = () => page.waitForFunction(() => document.getElementById('saving').hidden);
  const rows = n => page.waitForFunction(n => document.querySelectorAll('#books > li').length === n, n);
  const active = () => page.evaluate(() => document.activeElement.id || document.activeElement.closest('li')?.id);
  const login = async password => { await page.fill('#auth-password', password); await keys.press('Enter'); };

  await page.goto(url);
  await step('visitors see an empty library and no editing', async () => {
    await page.waitForFunction(() => /Még nincs könyv/.test(document.getElementById('empty').textContent));
    assert.equal(await page.isVisible('#add'), false);
  });
  await step('login: wrong password, then the right one', async () => {
    await page.click('#login-button');
    await login('rossz');
    await page.waitForFunction(() => /Hibás jelszó/.test(document.querySelector('#auth .error').textContent));
    await login('proba');
    await page.waitForSelector('#add:not([hidden])');
    assert.equal(await active(), 'add-name');
  });
  await step('keyboard only: the next book can be typed while the first is saved', async () => {
    for (const text of ['Egri csillagok', 'Gárdonyi Géza', 'Móra', '1987', '3']) { await keys.type(text); await keys.press('Enter'); }
    assert.equal(await active(), 'add-name');
    assert.equal(await page.textContent('#books .state'), 'Mentés…');
    await keys.type('Tüskevár'); await keys.press('Control+Enter');
    await saved();
    assert.deepEqual([sheet.row(2)[1], sheet.row(2)[4], sheet.row(3)[1]], ['Egri csillagok', 1987, 'Tüskevár']);
    assert.match(await page.textContent('#book-1 .imprint'), /Móra · 1987 · 3 példány/);
    assert.equal(await page.isVisible('#book-2 .shelf input'), true);
  });
  await step('author suggestions work without accents, also for a second author', async () => {
    await page.fill('#add-name', ''); await page.focus('#add-authors');
    await keys.type('gard'); await page.waitForSelector('.options li');
    await keys.press('ArrowDown'); await keys.press('Enter');
    assert.equal(await page.inputValue('#add-authors'), 'Gárdonyi Géza');
    await keys.type(', gard'); await page.click('.options li');
    assert.equal(await page.inputValue('#add-authors'), 'Gárdonyi Géza, Gárdonyi Géza');
    await page.fill('#add-authors', '');
  });
  await step('wrong year is explained and nothing is lost', async () => {
    await page.fill('#add-name', 'Rossz év'); await page.fill('#add-year', '19'); await page.click('#add-form [type=submit]');
    assert.match(await page.textContent('#add-form .error'), /négy számjegy/);
    assert.equal(await page.inputValue('#add-name'), 'Rossz év');
    await page.fill('#add-year', '');
  });
  await step('a book that exists gets one more copy', async () => {
    await page.fill('#add-name', 'egri'); await page.click('#add-same button');
    await saved();
    assert.deepEqual(sheet.row(2).slice(5, 7), [4, 4]);
  });
  await step('shelves in the list: Enter saves and goes to the next book', async () => {
    await page.click('#book-2 .shelf input'); await keys.type('A2'); await keys.press('Enter');
    assert.equal(await active(), 'book-1');
    await keys.type('A3'); await keys.press('Enter');
    await saved();
    assert.deepEqual([sheet.row(2)[7], sheet.row(3)[7]], ['A3', 'A2']);
    assert.equal(await page.textContent('#filter-withoutShelf b'), '0');
  });
  await step('quick clicks on availability end up right', async () => {
    for (let i = 0; i < 4; i++) await page.click('#book-1 [data-by="-1"]');
    await page.click('#book-1 [data-by="1"]'); await page.click('#book-2 .one');
    await saved();
    assert.deepEqual([sheet.row(2)[6], sheet.row(3)[6]], [1, 0]);
    assert.equal(await page.textContent('#book-1 .many span'), '1 / 4');
  });
  await step('editing a book', async () => {
    await page.click('#book-2 .name'); await page.fill('#edit-publisher', 'Móra'); await page.fill('#edit-year', '1983'); await keys.press('Enter');
    await page.waitForFunction(() => !document.getElementById('edit').open);
    assert.deepEqual(sheet.row(3).slice(3, 5), ['Móra', 1983]);
  });
  await step('deleting and undoing', async () => {
    await page.click('#book-2 .edit'); await page.click('#edit-delete');
    await rows(1);
    await page.click('#toast button');
    await rows(2);
  });
  await step('titles are never treated as page code', async () => {
    await page.fill('#add-name', '<img src=x onerror=alert(1)>'); await keys.press('Control+Enter');
    await saved(); await rows(3);
    assert.equal(await page.locator('#books img').count(), 0);
  });
  await step('many books on one shelf', async () => {
    await page.check('#book-3 .pick input'); await page.click('#bulk-all');
    await page.fill('#bulk-shelf', 'C1'); await keys.press('Enter');
    await saved();
    assert.deepEqual([2, 3, 4].map(r => sheet.row(r)[7]), ['C1', 'C1', 'C1']);
    assert.equal(await page.isVisible('#bulk'), false);
  });
  await step('no connection: the book stays in the list and can be saved again', async () => {
    await page.route('**/exec', route => route.abort());
    await page.fill('#add-name', 'Abigél'); await keys.press('Control+Enter');
    await page.waitForSelector('#books .retry:visible', { timeout: 8000 });
    assert.match(await page.textContent('#toast span'), /Nincs kapcsolat/);
    await page.unroute('**/exec');
    await page.click('#books .retry:visible');
    await saved();
    assert.equal(await page.textContent('#books .name'), 'Abigél');
    assert.equal(sheet.row(5)[1], 'Abigél');
  });
  await step('no connection: a failed change goes back to what is stored', async () => {
    let first = true;
    await page.route('**/exec', route => { if (/"update"/.test(route.request().postData()) && first) { return route.abort(); } return route.continue(); });
    await page.click('#book-1 [data-by="1"]');
    assert.equal(await page.textContent('#book-1 .many span'), '2 / 4');
    await page.waitForFunction(() => document.querySelector('#book-1 .many span').textContent === '1 / 4', null, { timeout: 10000 });
    await page.unroute('**/exec');
  });
  await step('expired login: asks once, then saves everything', async () => {
    for (const key of Object.keys(env.cache)) if (key.startsWith('s_')) delete env.cache[key];
    await page.fill('#add-name', 'János vitéz'); await keys.press('Control+Enter');
    await page.waitForSelector('#auth[open]');
    await login('proba');
    await saved();
    assert.equal(sheet.row(6)[1], 'János vitéz');
  });
  await step('books typed into the sheet appear after a reload, and the login is kept', async () => {
    sheet.type(7, ['', 'Kézzel beírt könyv', 'Valaki', '', '', 2]);
    await page.reload(); await rows(6);
    assert.equal(await page.isVisible('#add'), true);
    assert.equal(await page.textContent('#books .name'), 'Kézzel beírt könyv');
  });
  await step('a mistyped name is questioned without holding up the typing, and corrected with one click', async () => {
    await page.click('#add-name'); await keys.type('Rózsa Sándor'); await keys.press('Enter');
    await keys.type('Móricz Zsigmnod, Gardonyi Géza'); await keys.press('Tab');
    await page.waitForSelector('#add-authors-ask button');
    assert.deepEqual(await page.locator('#add-authors-ask b').allTextContents(), ['Móricz Zsigmond', 'Gárdonyi Géza']);
    assert.equal(await active(), 'add-publisher');
    await keys.type('Mo');
    await page.click('#add-authors-ask .correct'); await page.click('#add-authors-ask .correct');
    assert.equal(await page.inputValue('#add-authors'), 'Móricz Zsigmond, Gárdonyi Géza');
    assert.equal(await page.locator('#add-authors-ask button').count(), 0);
    assert.equal(await active(), 'add-publisher');
    await keys.type('ra'); await keys.press('Enter');
    await page.waitForSelector('#add-publisher-ask button');
    assert.equal(await page.textContent('#add-publisher-ask b'), 'Móra');
  });
  await step('an unanswered question goes to the list and can be answered there', async () => {
    await keys.press('Control+Enter');
    assert.equal(await page.locator('#add-form .mean button').count(), 0);
    await saved(); await rows(7);
    assert.equal(sheet.row(8)[3], 'Mora');
    await page.click('#books .mean .correct'); await saved();
    assert.equal(sheet.row(8)[3], 'Móra');
    assert.equal(await page.locator('#books .mean button').count(), 0);
  });
  await step('a name that was confirmed is not questioned again', async () => {
    await page.fill('#add-name', 'Próba'); await page.fill('#add-authors', 'Gárdonyi Gézza'); await page.click('#add-publisher');
    await page.click('#add-authors-ask .keep');
    assert.equal(await page.inputValue('#add-authors'), 'Gárdonyi Gézza');
    await page.fill('#add-authors', ''); await page.fill('#add-authors', 'Gárdonyi Gézza'); await page.click('#add-publisher');
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#add-authors-ask button').count(), 0);
  });
  await step('the Google button searches for title and author in a new tab', async () => {
    await page.context().route('https://www.google.com/**', route => route.fulfill({ body: 'Google' }));
    const [tab] = await Promise.all([page.context().waitForEvent('page'), page.click('#add-form .google')]);
    await tab.waitForLoadState();
    assert.equal(new URL(tab.url()).searchParams.get('q'), 'Próba Gárdonyi Gézza');
    await tab.close();
    assert.equal(await page.inputValue('#add-name'), 'Próba');
    await page.fill('#add-name', ''); await page.fill('#add-authors', '');
  });
  await step('names are questioned while editing too', async () => {
    await page.click('#book-1 .name'); await page.fill('#edit-authors', 'Gárdonyi Géz'); await page.click('#edit-year');
    await page.click('#edit-authors-ask .correct');
    assert.equal(await page.inputValue('#edit-authors'), 'Gárdonyi Géza');
    await page.click('#edit [data-close]');
  });
  await step('visitors do not download the list of authors', async () => {
    const other = await browser.newContext(), visitor = await other.newPage(), files = [];
    visitor.on('request', r => files.push(r.url()));
    await visitor.goto(url); await visitor.waitForFunction(() => document.querySelectorAll('#books > li').length === 7);
    await visitor.waitForTimeout(300);
    assert.equal(files.some(f => f.includes('authors.js')), false);
    await other.close();
  });
  await step('visitors search without accents and cannot change anything', async () => {
    await page.click('#logout-button'); await page.waitForSelector('body.visitor');
    await page.fill('#search', 'gardonyi egri');
    assert.equal(await page.locator('#books > li').count(), 1);
    assert.equal(await page.locator('#books button:visible:enabled, #books input:visible').count(), 0);
  });
  await step('returning visitors see the books before the server answers', async () => {
    await page.route('**/exec', () => {});
    await page.reload(); await rows(6);
    await page.unroute('**/exec');
  });
  await step('the chosen language is remembered', async () => {
    await page.click('[data-lang=sk]'); await page.reload(); await rows(7);
    assert.equal(await page.textContent('h1 span'), 'Základná škola Štefana Koháriho II. s VJM Školská knižnica');
  });
  await step('a first visit without connection offers to try again', async () => {
    const other = await browser.newPage();
    await other.route('**/exec', route => route.abort());
    await other.goto(url); await other.waitForSelector('#reload:visible', { timeout: 15000 });
    await other.unroute('**/exec'); await other.click('#reload');
    await other.waitForFunction(() => document.querySelectorAll('#books > li').length === 7);
    await other.close();
  });

  for (const [name, width, height, prepare] of [
    ['desktop', 1280, 860], ['phone', 390, 844], ['tablet', 720, 860],
    ['phone-add', 390, 844, p => p.click('#add-toggle')], ['student', 1280, 860, p => p.click('#logout-button')],
  ]) {
    const p = await browser.newPage({ viewport: { width, height } });
    p.on('pageerror', e => problems.push(`${name}: ${e.message}`));
    await p.goto(url + '?demo'); await p.waitForSelector('#books > li'); if (prepare) await prepare(p);
    await step(`${name}: nothing is wider than the screen`, async () =>
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0));
    if (process.argv[2]) await p.screenshot({ path: `${process.argv[2]}/${name}.png` });
    await p.close();
  }
  await step('no script errors', async () => assert.deepEqual(problems, []));
  await browser.close();
  server.close();
  console.log(failed ? `\n${failed} failed` : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
