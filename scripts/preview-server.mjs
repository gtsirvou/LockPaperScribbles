// Dev-only preview server on http://localhost:5178
//   /                  the app UI from src/ (nothing gets locked in a browser)
//   /tools/...         dev pages, e.g. /tools/font-picker.html
//   /node_modules/@fontsource/...   candidate fonts for the picker
//   /fontlist.json     installed @fontsource packages with family + subsets
// Run: node scripts/preview-server.mjs
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, extname, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = join(dirname(fileURLToPath(import.meta.url)), '..');
const fontsource = join(project, 'node_modules', '@fontsource');
const TYPES = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml',
};

async function fontList() {
  const list = [];
  for (const pkg of await readdir(fontsource)) {
    const cssFile = ['400.css', 'index.css'].map(f => join(fontsource, pkg, f)).find(existsSync);
    if (!cssFile) continue;
    const css = await readFile(cssFile, 'utf8');
    const family = css.match(/font-family:\s*'([^']+)'/)?.[1] || pkg;
    const subsets = [...css.matchAll(/\/\* (\S+)-400-normal \*\//g)]
      .map(m => m[1].slice(pkg.length + 1));
    list.push({ pkg, family, subsets, css: `/node_modules/@fontsource/${pkg}/${cssFile.endsWith('400.css') ? '400.css' : 'index.css'}` });
  }
  return list.sort((a, b) => a.family.localeCompare(b.family));
}

createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/\\/g, '/').replace(/^\/+/, '');
  try {
    if (path === 'fontlist.json') {
      res.writeHead(200, { 'Content-Type': TYPES['.json'] }).end(JSON.stringify(await fontList()));
      return;
    }
    const base = path.startsWith('tools/') || path.startsWith('node_modules/@fontsource/') ? project : join(project, 'src');
    const file = join(base, path || 'index.html');
    if (!file.startsWith(base) || file.includes('..')) { res.writeHead(403).end(); return; }
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(5178, '127.0.0.1', () => console.log('preview on http://localhost:5178'));
