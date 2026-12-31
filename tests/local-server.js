// Runs the site with Code.gs on a simulated sheet, for trying things out and for test-ui.js.
// Run: node tests/local-server.js   then open http://localhost:8765 (password: proba)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { makeEnv } = require('./gas-mock');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.png': 'image/png' };

function start({ port = 8765, delay = 1000 } = {}) {
  const env = makeEnv(path.join(ROOT, 'apps-script/Code.gs'));
  env.setup();
  env.sheets['Beállítások'].type(2, ['Könyvtárosi jelszó', 'proba']);
  const server = http.createServer((req, res) => {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', part => { body += part; });
      req.on('end', () => setTimeout(() => res.end(JSON.stringify(env.post(JSON.parse(body)))), delay));
      return;
    }
    const name = path.normalize(decodeURIComponent(req.url.split('?')[0])).replace(/\/$/, '/index.html');
    if (name === '/js/config.js') {
      res.setHeader('Content-Type', TYPES['.js']);
      res.end("export const API_URL = '/exec';");
      return;
    }
    fs.readFile(path.join(ROOT, name), (error, data) => {
      res.statusCode = error ? 404 : 200;
      res.setHeader('Content-Type', TYPES[path.extname(name)] || 'text/plain');
      res.end(error ? 'Not found' : data);
    });
  });
  return new Promise(done => server.listen(port, '127.0.0.1', () => done({ env, server, url: `http://127.0.0.1:${server.address().port}/` })));
}

module.exports = { start };
if (require.main === module) start().then(({ url }) => console.log(`${url}  (password: proba)`));
