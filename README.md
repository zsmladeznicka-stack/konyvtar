# School library catalogue

A web app for cataloguing the books of a school library and searching them. Students search without logging in; librarians log in with a password to add and change books. In Hungarian, Slovak and English.

| Part | Where it runs | Files |
|---|---|---|
| Website | GitHub Pages | `index.html`, `css/`, `js/`, `fonts/` |
| Server | Google Apps Script | `apps-script/Code.gs` |
| Books and password | Google Sheet | not in this repository |

While `API_URL` in `js/config.js` is empty, the site runs as a **trial version** with sample books and no password. Adding `?demo` to the address does the same at any time.

## What librarians can do

- **Add a book** with title, author(s), publisher, year and number of copies. Only the title is required. Enter moves to the next field and saves in the last one; Ctrl+Enter saves from any field. The next book can be typed while the last one is being saved.
- **Reuse names.** Authors, publishers and shelves already in the catalogue are suggested while typing.
- **Catch typing mistakes.** A name that is almost the same as a known author, or as an author or publisher already in the catalogue, brings up "Did you mean…?". One click corrects it or keeps it. Nothing is changed or held back without the librarian; a question left open is shown under the book in the list until the page is closed.
- **Check on Google.** Opens a search for the title and author in a new tab. Titles are not checked by the app itself.
- **Avoid duplicates.** Typing a title that already exists offers "+1 copy".
- **Set the shelf later**, directly in the list (Enter jumps to the next book), or for many ticked books at once. "No shelf yet" shows what is still to do.
- **Set availability** with one click, or by number when there are several copies.
- **Edit or delete** a book. A deletion can be undone.

## Setting it up

### 1. Google Sheet and script
1. With the school's Google account, create a new Google Sheet, for example "Könyvtár".
2. Open **Extensions → Apps Script**. Replace everything in `Code.gs` with the content of [`apps-script/Code.gs`](apps-script/Code.gs) and save.
3. Choose the function **setup** at the top, click **Run** and allow the permissions. The sheet gets the tabs **Könyvek**, **Törölt könyvek** and **Beállítások**.
4. In the tab **Beállítások**, type the librarian password next to "Könyvtárosi jelszó".
5. Keep the sheet's sharing on **Restricted**. Anyone who can open the sheet can see the password.

### 2. Publishing the script
1. In Apps Script: **Deploy → New deployment → Web app**. Execute as: **Me**. Who has access: **Anyone**.
2. Copy the web app address (it ends with `/exec`) into `API_URL` in `js/config.js`.

> **After every change of `Code.gs`:** Deploy → Manage deployments → pencil → Version: **New version** → Deploy. The address stays the same. Changes in the sheet, including the password, need no new deployment.

### 3. Website and address
1. **Websupport (DNS):** add a `CNAME` record named `konyvtar` pointing to `zsmladeznicka-stack.github.io`.
2. **GitHub → Settings → General → Change visibility:** make the repository public. Free GitHub Pages needs that.
3. **GitHub → Settings → Pages:** Deploy from a branch → `main` / `(root)` → Save.
4. On the same page, set **Custom domain** to `konyvtar.koharysuli.sk`, and switch on **Enforce HTTPS** once it is offered.

Anyone with the address can see the book list, but the page asks search engines not to list it (`noindex` in `index.html`). Remove that line to be found on Google.

## Working in the sheet

The tab **Könyvek** can be edited, sorted and filled by hand, for example by pasting an existing list from Excel.

- Leave **ID** empty for new rows; it is filled in when the site is next opened. Don't change existing IDs.
- Keep the order of the columns. Notes can go in further columns on the right.
- An empty **Példányszám** counts as 1, and an empty **Elérhető** means that all copies are available.
- **Kiadás éve** is shown only if it is a four-digit year.
- Deleted books are kept in **Törölt könyvek**. To bring one back, move its row to **Könyvek**.
- **File → Version history** in the sheet goes back to any earlier state.

## Password

Change it in the tab **Beállítások**. That logs everyone out. A login lasts 6 hours from its last use, or until the browser tab is closed. After 30 wrong passwords within a short time, nobody can log in for 15 minutes; librarians already logged in can go on working.

The login page is open to the whole internet, so use a password that is hard to guess.

## The list of authors

`js/authors.js` holds the authors' names behind "Did you mean…?", one on each line, best known first. They come from [Wikidata](https://www.wikidata.org) (public domain, CC0): writers in Hungarian from any country, Slovak writers, and world-famous ones as they are written in Hungarian and in Slovak. Names can be added or removed by hand. Only librarians' browsers download the list, after the books have appeared.

## Testing

```bash
node tests/test-server.js     # the script, on a simulated sheet
node tests/test-spelling.mjs  # "Did you mean…?"
node tests/test-ui.js         # the page in a browser (needs Playwright)
node tests/local-server.js    # try it at http://localhost:8765, password: proba
```
