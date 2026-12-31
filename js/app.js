import { texts } from './texts.js';
import { plain } from './plain.js';
import { enableSuggestions } from './suggest.js';
import { speller } from './spelling.js';
import { API_URL } from './config.js';

const demo = !API_URL || 'demo' in document.documentElement.dataset || new URLSearchParams(location.search).has('demo');
const { store } = await import(demo ? './demo-store.js' : './store.js');

const $ = id => document.getElementById(id);
const PAGE = 100;

const remember = {
  get: key => { try { return localStorage.getItem(`konyvtar-${key}`); } catch { return null; } },
  set: (key, value) => { try { localStorage.setItem(`konyvtar-${key}`, value); } catch { /* not remembered */ } },
};

let lang = texts[remember.get('lang')] ? remember.get('lang') : 'hu';
let librarian = false;
let loaded = false;
let loadError = null;
let books = new Map();      // id -> book, including everything the search looks at
let shown = [];             // ids in the list, in order; stable while the librarian works through it
let limit = PAGE;
let filter = 'all';
let selected = new Set();
let lastPicked = null;

const t = (key, ...args) => typeof texts[lang][key] === 'function' ? texts[lang][key](...args) : texts[lang][key];
const errorText = code => texts[lang].errors[code] || texts[lang].errors.other;

/* ---- Language ----------------------------------------------------------- */

function translate() {
  document.documentElement.lang = lang;
  document.title = t('library');
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll('[data-tp]')) el.placeholder = t(el.dataset.tp);
  for (const el of document.querySelectorAll('[data-ta]')) el.setAttribute('aria-label', t(el.dataset.ta));
  for (const el of document.querySelectorAll('[data-lang]')) el.setAttribute('aria-pressed', el.dataset.lang === lang);
  drawAll();
}

document.querySelector('.langs').addEventListener('click', e => {
  if (!e.target.dataset.lang) return;
  lang = e.target.dataset.lang;
  remember.set('lang', lang);
  translate();
});

/* ---- Messages ----------------------------------------------------------- */

let toastTimer;
function toast(text, { undo, bad } = {}) {
  const box = $('toast'), button = box.querySelector('button');
  box.querySelector('span').textContent = text;
  box.classList.toggle('bad', !!bad);
  button.hidden = !undo;
  button.onclick = () => { box.hidden = true; undo(); };
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, undo || bad ? 8000 : 3000);
}

const showError = e => {
  if (!e.code) console.error(e);
  toast(errorText(e.code), { bad: true });
};

/* ---- Saving ------------------------------------------------------------- */

// Google needs a second or two for each change. The page therefore shows changes at once and stores
// them in the background: in order for the same book, side by side for different ones.
let running = 0;
let finished = 0;
const lines = new Map();    // book id -> its latest request

function inOrder(id, job) {
  running++;
  drawSaving();
  const result = (lines.get(id) || Promise.resolve()).then(job).finally(() => { running--; finished++; drawSaving(); });
  const line = result.catch(() => {});
  lines.set(id, line);
  line.then(() => { if (lines.get(id) === line) lines.delete(id); });
  return result;
}

/** If the login has expired, asks for the password and then repeats the change. */
async function asLibrarian(job) {
  try {
    return await job();
  } catch (e) {
    if (e.code !== 'login_required' || !await askPassword()) throw e;
    return job();
  }
}

const drawSaving = () => { $('saving').hidden = !running; };
const unsaved = () => running > 0 || [...books.values()].some(b => b.status === 'failed');
addEventListener('beforeunload', e => { if (unsaved()) e.preventDefault(); });

const unsent = new Map();   // book id -> changes still waiting for an earlier request of that book
/** Shows the change at once, then stores it. If storing fails, the list goes back to what is stored. */
async function change(id, changes) {
  put({ ...books.get(id), ...changes });
  if (unsent.has(id)) {
    Object.assign(unsent.get(id).changes, changes);
    return unsent.get(id).done;
  }
  const job = { changes: { ...changes } };
  unsent.set(id, job);
  job.done = inOrder(id, async () => {
    unsent.delete(id);
    const stored = await asLibrarian(() => store.update(id, job.changes));
    if (!unsent.has(id)) put(stored);
    return stored;
  }).catch(async e => {
    showError(e);
    await load();
    return null;
  });
  return job.done;
}

/** Runs a form's request once, with its buttons switched off meanwhile. */
async function busy(form, job) {
  const buttons = [...form.querySelectorAll('.actions button')], error = form.querySelector('.error');
  if (buttons[0].disabled) return;
  error.textContent = '';
  buttons.forEach(b => { b.disabled = true; });
  buttons[0].textContent = t('saving');
  try {
    await job();
  } catch (e) {
    if (!e.code) console.error(e);
    error.textContent = errorText(e.code);
  } finally {
    buttons.forEach(b => { b.disabled = false; });
    buttons[0].textContent = t(buttons[0].dataset.t);
  }
}

function put(book) {
  books.set(book.id, index(book));
  const row = $(`book-${book.id}`);
  if (row) fill(row, book);
  drawFilters();
}

function index(book) {
  book.words = plain([book.title, book.authors, book.publisher, book.year ?? '', book.shelf].join(' '));
  return book;
}

/* ---- List --------------------------------------------------------------- */

const compare = new Intl.Collator('hu', { numeric: true, sensitivity: 'base' }).compare;
const byText = key => (a, b) => (!a[key] - !b[key]) || compare(a[key], b[key]) || compare(a.title, b.title);
const orders = { newest: (a, b) => b.id - a.id, title: byText('title'), authors: byText('authors'), shelf: byText('shelf') };
const filters = { all: () => true, withoutShelf: b => !b.shelf, gone: b => !b.available };

/** Works out the list again. Not called after small edits, so rows never jump away mid-work. */
function refresh() {
  const words = plain($('search').value).split(/\s+/).filter(Boolean);
  shown = [...books.values()]
    .filter(b => filters[filter](b) && words.every(w => b.words.includes(w)))
    .sort(orders[$('sort').value])
    .map(b => b.id);
  limit = PAGE;
  drawAll();
}

function drawAll() {
  $('books').replaceChildren(...shown.slice(0, limit).map(id => fill(newRow(id), books.get(id))));
  drawFilters();
}

function drawFilters() {
  const searching = !!$('search').value.trim();
  $('filters').hidden = !librarian;
  $('filters').replaceChildren(...Object.keys(filters).map(key => {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `filter-${key}`;
    button.setAttribute('aria-pressed', key === filter);
    const count = document.createElement('b');
    count.textContent = [...books.values()].filter(filters[key]).length;
    button.append(t(key), ' ', count);
    button.onclick = () => { filter = key; refresh(); $(`filter-${key}`).focus(); };
    return button;
  }));
  $('found').textContent = (loaded || books.size) && (searching || !librarian) ? t('found', shown.length) : '';
  $('more').hidden = shown.length <= limit;
  $('empty').hidden = shown.length > 0;
  $('reload').hidden = !loadError || shown.length > 0;
  $('empty').textContent = loadError ? `${errorText('load_failed')} ${errorText(loadError)}` : !loaded ? t('loading') : !books.size ? t(librarian ? 'nothingYetLibrarian' : 'nothingYet') : searching ? t('nothingFound') : t('nothingLeft');
  document.querySelector('.heads').hidden = !shown.length || !librarian;
}

function newRow(id) {
  const row = $('row').content.cloneNode(true).firstElementChild;
  row.id = `book-${id}`;
  row.dataset.id = id;
  return row;
}

/** Updates a row in place, so focus and half-typed shelf names survive. */
function fill(row, book) {
  const one = s => row.querySelector(s);
  const label = (el, key) => { el.setAttribute('aria-label', t(key, book)); };
  const many = book.copies > 1;
  const editable = librarian && !book.status;   // a new book can be changed once it is stored
  row.classList.toggle('gone', !book.available);
  row.classList.toggle('saving', book.status === 'saving');
  row.classList.toggle('failed', book.status === 'failed');

  one('.name').textContent = book.title;
  one('.name').disabled = !editable;
  one('.authors').textContent = book.authors;
  one('.imprint').textContent = [book.publisher, book.year, many && librarian && t('copiesShort', book.copies)].filter(Boolean).join(' · ');

  drawDoubts(one('.mean'), editable ? openDoubts(book) : [], doubt => answer(book.id, doubt, true), doubt => answer(book.id, doubt));

  one('.pick').hidden = one('.edit').hidden = !editable;
  one('.pick input').checked = selected.has(book.id);
  label(one('.pick input'), 'selectNamed');
  label(one('.edit'), 'editNamed');

  const shelf = one('.shelf input'), tag = one('.shelf > span');
  shelf.hidden = !editable;
  shelf.placeholder = t('noShelf');
  label(shelf, 'shelfNamed');
  if (document.activeElement !== shelf) shelf.value = book.shelf;
  tag.hidden = librarian || !book.shelf;
  tag.textContent = `${t('shelf')}: ${book.shelf}`;

  const [less, more] = row.querySelectorAll('.many button');
  one('.one').hidden = !editable || many;
  one('.one').textContent = t(book.available ? 'available' : 'unavailable');
  label(one('.one'), 'toggleNamed');
  one('.many').hidden = !editable || !many;
  one('.many span').textContent = `${book.available} / ${book.copies}`;
  less.disabled = book.available <= 0;
  more.disabled = book.available >= book.copies;
  label(less, 'lessNamed');
  label(more, 'moreNamed');
  one('.state').hidden = editable;
  one('.retry').hidden = book.status !== 'failed';
  one('.retry').textContent = t('retry');
  one('.state').textContent = book.status ? t(book.status === 'failed' ? 'notSaved' : 'saving') : many && book.available ? t('availableOf', book.available, book.copies) : t(book.available ? 'available' : 'unavailable');
  return row;
}

const rowOf = el => el.closest('#books > li');
const bookOf = el => books.get(Number(rowOf(el).dataset.id));

$('search').addEventListener('input', refresh);
$('sort').addEventListener('change', () => { remember.set('sort', $('sort').value); refresh(); });
$('more').addEventListener('click', () => {
  const next = shown[limit];
  limit += PAGE;
  drawAll();
  $(`book-${next}`)?.querySelector('button:enabled')?.focus();
});

$('books').addEventListener('click', e => {
  const button = e.target.closest('button');
  if (!button) return;
  const book = bookOf(button);
  if (button.matches('.retry')) storeNew(book);
  else if (button.matches('.name, .edit')) openEditor(book);
  else if (button.matches('.one')) change(book.id, { available: book.available ? 0 : 1 });
  else change(book.id, { available: Math.max(0, Math.min(book.copies, book.available + Number(button.dataset.by))) });
});

function saveShelf(input) {
  const book = bookOf(input), shelf = input.value.trim();
  if (shelf !== book.shelf) change(book.id, { shelf });
}
$('books').addEventListener('change', e => {
  if (e.target.matches('.shelf input')) saveShelf(e.target);
  else pick(e.target);
});
$('books').addEventListener('suggestion', e => saveShelf(e.target));
$('books').addEventListener('keydown', e => {
  if (!e.target.matches('.shelf input')) return;
  if (e.key === 'Enter') {
    const next = rowOf(e.target).nextElementSibling?.querySelector('.shelf input');
    if (next) { next.focus(); next.select(); } else e.target.blur();
  } else if (e.key === 'Escape') {
    e.target.value = bookOf(e.target).shelf;
    e.target.blur();
  }
});

/* ---- Shelving many books at once ---------------------------------------- */

let shift = false;
$('books').addEventListener('click', e => { shift = e.shiftKey; }, true);

function pick(box) {
  const id = bookOf(box).id;
  const from = shown.indexOf(lastPicked), to = shown.indexOf(id);
  const ids = shift && from >= 0 ? shown.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
  for (const one of ids.filter(i => !books.get(i).status)) box.checked ? selected.add(one) : selected.delete(one);
  lastPicked = id;
  drawSelection();
}

function drawSelection() {
  for (const box of document.querySelectorAll('.pick input')) box.checked = selected.has(bookOf(box).id);
  $('bulk').hidden = !selected.size;
  $('bulk-count').textContent = t('selected', selected.size);
}

$('bulk-all').addEventListener('click', () => { selected = new Set(shown.filter(id => !books.get(id).status)); drawSelection(); });
$('bulk-cancel').addEventListener('click', () => { selected.clear(); drawSelection(); });
$('bulk').addEventListener('submit', async e => {
  e.preventDefault();
  const ids = [...selected], shelf = $('bulk-shelf').value.trim();
  selected.clear();
  drawSelection();
  $('bulk-shelf').value = '';
  for (const id of ids) put({ ...books.get(id), shelf });
  try {
    await inOrder('shelve', () => asLibrarian(() => store.shelve(ids, shelf)));
    toast(t('shelved', ids.length, shelf));
  } catch (error) {
    showError(error);
    load();
  }
});

/* ---- Did you mean…? ------------------------------------------------------ */

// Names that look mistyped are questioned under their field, and in the list if the book was saved
// without an answer. Nothing is ever corrected or held back without the librarian.
const checks = { authors: speller(), publisher: speller() };
const doubts = new Map();   // book id -> open questions: { field, typed, name }
const kept = new Set();     // names the librarian confirmed

/** The long list of authors is fetched in the background, and only for librarians. */
let authorList = null;
function loadAuthors() {
  authorList ??= import('./authors.js').then(
    ({ default: names }) => { checks.authors = speller(names); },
    () => { authorList = null; });   // without it, names are still compared with the catalogue
}

const namesIn = (field, text) => (field === 'authors' ? text.split(',') : [text]).map(n => n.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** Names already used in the catalogue, most used first. */
function usedNames(field) {
  const uses = new Map();
  for (const book of books.values()) for (const name of namesIn(field, book[field])) uses.set(name, (uses.get(name) || 0) + 1);
  return [...uses].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

function findDoubts(field, text) {
  const used = usedNames(field);
  return namesIn(field, text)
    .filter(typed => !kept.has(typed))
    .map(typed => ({ field, typed, name: checks[field](typed, used) }))
    .filter(doubt => doubt.name);
}
const correct = ({ field, typed, name }, text) => namesIn(field, text).map(n => n === typed ? name : n).join(', ');
const openDoubts = book => (doubts.get(book.id) || []).filter(d => !kept.has(d.typed) && namesIn(d.field, book[d.field]).includes(d.typed));

function drawDoubts(box, list, onCorrect, onKeep) {
  box.replaceChildren(...list.map(doubt => {
    const line = document.createElement('div'), question = document.createElement('p'), name = document.createElement('b'), buttons = document.createElement('div');
    name.textContent = doubt.name;
    question.append(t('didYouMean'), ' ', name, '?');
    buttons.append(...[['correct', onCorrect], ['keep', onKeep]].map(([key, action]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = key;
      button.textContent = t(key);
      button.onclick = e => { e.stopPropagation(); action(doubt); };   // the row's own buttons are handled by the list
      return button;
    }));
    line.append(question, buttons);
    return line;
  }));
}

function answer(id, doubt, yes) {
  const book = books.get(id);
  if (yes) change(id, { [doubt.field]: correct(doubt, book[doubt.field]) });
  else { kept.add(doubt.typed); put(book); }
}

function questionField(input) {
  const box = input.closest('.line').nextElementSibling;
  const again = () => { questionField(input); if (!document.activeElement?.closest('input')) input.focus(); };
  drawDoubts(box, findDoubts(input.name, input.value),
    doubt => { input.value = correct(doubt, input.value); again(); },
    doubt => { kept.add(doubt.typed); again(); });
}

for (const form of [$('add-form'), $('edit').querySelector('form')]) {
  const inputs = [form.elements.authors, form.elements.publisher];
  const clear = input => input.closest('.line').nextElementSibling.replaceChildren();
  for (const input of inputs) {
    input.addEventListener('input', () => clear(input));
    // Only after the next field has the focus, so that Tab does not end up on the question's buttons.
    input.addEventListener('change', () => setTimeout(questionField, 0, input));
  }
  form.addEventListener('reset', () => inputs.forEach(clear));
  // Answering with the mouse or a finger leaves the cursor in the field where the librarian is typing.
  form.addEventListener('mousedown', e => { if (e.target.closest('.mean button')) e.preventDefault(); });
  form.querySelector('.google').addEventListener('click', () => {
    const words = [form.elements.title.value, form.elements.authors.value].map(s => s.trim()).filter(Boolean).join(' ');
    if (words) open(`https://www.google.com/search?${new URLSearchParams({ q: words })}`, '_blank', 'noopener,noreferrer');
    else form.elements.title.focus();
  });
}

/* ---- Reading a book form ------------------------------------------------- */

function readForm(form) {
  const field = form.elements, error = form.querySelector('.error');
  const fail = (input, code) => {
    error.textContent = errorText(code);
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return null;
  };
  clearErrors(form);
  const year = field.year.value.trim(), copies = field.copies.value.trim();
  if (!field.title.value.trim()) return fail(field.title, 'invalid_title');
  if (year && !(/^\d{4}$/.test(year) && year >= 1400 && year <= new Date().getFullYear() + 1)) return fail(field.year, 'invalid_year');
  if (!/^\d+$/.test(copies) || Number(copies) < 1) return fail(field.copies, 'invalid_copies');
  return {
    title: field.title.value,
    authors: field.authors.value.replace(/[\s,]+$/, ''),
    publisher: field.publisher.value,
    year: year ? Number(year) : null,
    copies: Number(copies),
  };
}

function clearErrors(form) {
  form.querySelector('.error').textContent = '';
  for (const input of form.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
}

document.addEventListener('click', e => {
  const step = Number(e.target.dataset?.step);
  if (!step) return;
  const input = e.target.parentElement.querySelector('input');
  input.value = Math.max(1, (parseInt(input.value, 10) || 0) + step);
});

/* ---- Adding a book ------------------------------------------------------- */

const addForm = $('add-form');

function openAdd(open) {
  $('add').classList.toggle('open', open);
  $('add-toggle').setAttribute('aria-expanded', open);
  if (open) $('add-name').focus();
}
$('add-toggle').addEventListener('click', () => openAdd(true));

// Enter walks through the fields and saves in the last one.
addForm.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
  e.preventDefault();
  const inputs = [...addForm.querySelectorAll('input')];
  const next = inputs[inputs.indexOf(e.target) + 1];
  if (e.ctrlKey || e.metaKey || !next) addForm.requestSubmit();
  else { next.focus(); next.select(); }
});

// A new book appears in the list at once, so the next one can be typed while this one is stored.
let lastTemporary = 1e12;
addForm.addEventListener('submit', e => {
  e.preventDefault();
  const input = readForm(addForm);
  if (!input) return;
  const book = { shelf: '', ...input, available: input.copies, id: ++lastTemporary, input, key: crypto.randomUUID() };
  doubts.set(book.id, [...findDoubts('authors', input.authors), ...findDoubts('publisher', input.publisher)]);
  books.set(book.id, index(book));
  shown.unshift(book.id);
  $('books').prepend(fill(newRow(book.id), book));
  addForm.reset();
  drawSame();
  $('add-name').focus();
  storeNew(book);
});

async function storeNew(book) {
  put({ ...book, status: 'saving' });
  try {
    const stored = await inOrder('new', async () => {
      await firstLoad;
      return asLibrarian(() => store.create(book.input, book.key));
    });
    const row = $(`book-${book.id}`);
    books.delete(book.id);
    doubts.set(stored.id, doubts.get(book.id));
    shown = shown.map(id => id === book.id ? stored.id : id);
    if (row) {
      row.id = `book-${stored.id}`;
      row.dataset.id = stored.id;
      row.classList.add('new');
    }
    put(stored);
    toast(t('saved', stored));
  } catch (e) {
    put({ ...book, status: 'failed' });
    showError(e);
  }
}

/** While the title is typed, books that already start like that can just get one more copy. */
function drawSame() {
  const typed = plain($('add-name').value);
  const same = typed.length < 3 ? [] : [...books.values()]
    .filter(b => !b.status && plain(b.title).startsWith(typed))
    .sort((a, b) => a.title.length - b.title.length)
    .slice(0, 3);
  $('add-same').replaceChildren(...same.length ? [t('alreadyHave')] : [], ...same.map(book => {
    const line = document.createElement('div'), text = document.createElement('span'), name = document.createElement('b'), button = document.createElement('button');
    name.textContent = book.title;
    text.append(name, [' ', [book.authors, book.year, t('copiesShort', book.copies)].filter(Boolean).join(' · ')].join(''));
    button.type = 'button';
    button.textContent = t('addCopy');
    button.onclick = async () => {
      const now = books.get(book.id);
      addForm.reset();
      clearErrors(addForm);
      drawSame();
      $('add-name').focus();
      const stored = await change(book.id, { copies: now.copies + 1, available: now.available + 1 });
      if (stored) toast(t('copyAdded', stored));
    };
    line.append(text, button);
    return line;
  }));
}
$('add-name').addEventListener('input', drawSame);
addForm.addEventListener('input', () => clearErrors(addForm));

/* ---- Editing a book ------------------------------------------------------ */

const editor = $('edit'), editForm = editor.querySelector('form');
let editing = null;

function openEditor(book) {
  editing = book.id;
  editForm.reset();
  clearErrors(editForm);
  for (const key of ['title', 'authors', 'publisher', 'year', 'copies', 'shelf']) editForm.elements[key].value = book[key] ?? '';
  editor.showModal();
}
editForm.addEventListener('submit', e => {
  e.preventDefault();
  const input = readForm(editForm);
  if (!input) return;
  const id = editing, shelf = editForm.elements.shelf.value;
  const open = ['authors', 'publisher'].flatMap(field => input[field] === books.get(id)[field] ? doubts.get(id)?.filter(d => d.field === field) || [] : findDoubts(field, input[field]));
  busy(editForm, async () => {
    const stored = await inOrder(id, () => asLibrarian(() => store.update(id, { ...input, shelf })));
    doubts.set(id, open);
    put(stored);
    editor.close();
    toast(t('saved', stored));
  });
});
$('edit-delete').addEventListener('click', () => busy(editForm, async () => {
  const book = books.get(editing);
  await inOrder(book.id, () => asLibrarian(() => store.remove(book.id)));
  editor.close();
  books.delete(book.id);
  shown = shown.filter(id => id !== book.id);
  selected.delete(book.id);
  drawAll();
  drawSelection();
  toast(t('deleted', book), {
    undo: async () => {
      try {
        const back = await inOrder(book.id, () => asLibrarian(() => store.restore(book.id)));
        books.set(back.id, index(back));
        refresh();
      } catch (error) { showError(error); }
    },
  });
}));

/* ---- Login --------------------------------------------------------------- */

const auth = $('auth'), authForm = auth.querySelector('form');
let asking = null;

/** Opens the login window; resolves to the current books once logged in, to null if it is closed. */
function askPassword() {
  if (demo) return store.login();
  asking ??= new Promise(done => {
    let list = null;
    authForm.reset();
    authForm.querySelector('.error').textContent = '';
    authForm.onsubmit = e => {
      e.preventDefault();
      busy(authForm, async () => {
        list = await store.login($('auth-password').value);
        auth.close();
      });
    };
    auth.onclose = () => { authForm.reset(); asking = null; done(list); };
    auth.showModal();
  });
  return asking;
}

for (const button of document.querySelectorAll('[data-close]')) button.addEventListener('click', () => button.closest('dialog').close());

function setLibrarian(is) {
  librarian = is;
  document.body.classList.toggle('visitor', !is);
  $('add').hidden = $('logout-button').hidden = !is;
  $('login-button').hidden = is;
  filter = 'all';
  selected.clear();
  drawSelection();
  if (is && loaded) loadAuthors();
  $('sort').value = is ? remember.get('sort') || 'newest' : 'title';
  if (!$('sort').value) $('sort').value = 'newest';
  refresh();
}

$('login-button').addEventListener('click', async () => {
  const list = await askPassword();
  if (!list) return;
  show(list);
  setLibrarian(true);
  if (matchMedia('(min-width: 1000px)').matches) $('add-name').focus();
});
$('logout-button').addEventListener('click', () => {
  if (unsaved()) { toast(t('waitSaving'), { bad: true }); return; }
  store.logout();
  setLibrarian(false);
});

/* ---- Start --------------------------------------------------------------- */

/** Takes over a fresh list from the server, together with new books that are not stored yet. */
function show(list) {
  books = new Map([...list, ...[...books.values()].filter(b => b.status)].map(b => [b.id, index(b)]));
  loaded = true;
  loadError = null;
  loadedAt = Date.now();
  if (!demo) remember.set('books', JSON.stringify(list));
}

let loadedAt = 0;
async function load(first) {
  try {
    let data, before;
    // If something was saved in the meantime, this answer may already be out of date.
    do { before = finished; data = await store.open(); } while (!first && (before !== finished || running));
    show(data.books);
    if (data.librarian !== librarian) setLibrarian(data.librarian); else refresh();
    if (librarian) loadAuthors();
  } catch (e) {
    if (!e.code) console.error(e);
    loadError = e.code || 'other';
    if (books.size) toast(errorText('load_failed'), { bad: true });
    drawFilters();
  }
}
$('reload').addEventListener('click', () => { loadError = null; loaded = false; drawFilters(); load(); });

// Picks up what a colleague added on another computer, but never while something is being typed.
document.addEventListener('visibilitychange', () => {
  const idle = document.activeElement === document.body && !document.querySelector('dialog[open]') && !selected.size && !running;
  if (!document.hidden && idle && Date.now() - loadedAt > 60000) load();
});

enableSuggestions(usedNames);

$('demo-note').hidden = !demo;
if (!demo) {
  // Returning visitors see the books they saw last time at once, until the current list arrives.
  try { books = new Map(JSON.parse(remember.get('books')).map(b => [b.id, index(b)])); } catch { /* first visit */ }
}
setLibrarian(store.remembered());
translate();
const firstLoad = load(true);
