// Talks to the Google Apps Script behind the sheet. demo-store.js offers the same functions without it.
import { API_URL } from './config.js';

export class StoreError extends Error {
  constructor(code) { super(code); this.code = code; }
}

const KEY = 'konyvtar-session';
let session = null;
try { session = sessionStorage.getItem(KEY); } catch { /* logged in until the page closes */ }

function keep(value) {
  session = value;
  try { value ? sessionStorage.setItem(KEY, value) : sessionStorage.removeItem(KEY); } catch { /* as above */ }
}

async function once(action, data) {
  let response, out;
  try {
    // Sent as plain text, because Apps Script cannot answer the browser's extra check for JSON requests.
    response = await fetch(API_URL, { method: 'POST', body: JSON.stringify({ action, session, ...data }) });
  } catch {
    throw new StoreError('offline');
  }
  // Google answers with a web page instead of JSON when too many people ask at once.
  try { out = await response.json(); } catch { throw new StoreError('busy'); }
  if (out.error) throw new StoreError(out.error);
  return out;
}

/** Repeats a request that got lost. Only for requests that are safe to send twice. */
async function call(action, data, tries = 1) {
  for (;;) {
    try {
      return await once(action, data);
    } catch (e) {
      if (--tries < 1 || !['offline', 'busy'].includes(e.code)) throw e;
      await new Promise(done => setTimeout(done, 1000 + Math.random() * 2000));
    }
  }
}

export const store = {
  /** Whether this tab was logged in; the server confirms it in open(). */
  remembered: () => !!session,
  async open() {
    const asked = session;
    const { books, librarian } = await call('open', {}, 3);
    if (!librarian && session === asked) keep(null);
    return { books, librarian: !!session };
  },
  async login(password) {
    const { session: fresh, books } = await call('login', { password });
    keep(fresh);
    return books;
  },
  async logout() {
    const old = session;
    keep(null);
    await call('logout', { session: old }).catch(() => {});
  },
  create: (book, key) => call('create', { book, key }, 2),
  update: (id, changes) => call('update', { id, changes }, 2),
  shelve: (ids, shelf) => call('shelve', { ids, shelf }, 2),
  remove: id => call('delete', { id }),
  restore: id => call('restore', { id }),
};
