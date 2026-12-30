import crypto from 'crypto';
/* =====================================================================
   Pree Khata — VPS server (Hostinger)
   Runs the same app that Vercel runs: static files + the 11 /api functions,
   with the same headers, rewrites and redirects as vercel.json.
   Start:  node --env-file=/opt/pree-khata/app.env tools/vps-server.mjs
   Listens only on 127.0.0.1 (nginx in front does HTTPS).
   ===================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3200);
const HOST = process.env.BIND || '127.0.0.1';
const VJ = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const MAX_BODY = 25 * 1024 * 1024;   // voice notes arrive as base64 JSON

// vercel.json "source" patterns → RegExp (they are path-to-regexp; ours use only (…) groups)
const re = (src) => new RegExp(`^${src.replace(/\/:path\*/g, '/(.*)')}$`);
const HEADERS = (VJ.headers || []).map((h) => ({ re: re(h.source), headers: h.headers }));
const REWRITES = (VJ.rewrites || []).map((r) => ({ re: re(r.source), to: r.destination }));
const REDIRECTS = (VJ.redirects || []).map((r) => ({ re: re(r.source), to: r.destination, has: r.has || [], code: r.permanent ? 308 : 307 }));

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8',
  '.apk': 'application/vnd.android.package-archive', '.pdf': 'application/pdf', '.xml': 'application/xml', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
// never served: server code, secrets, repo files
const BLOCK = /^\/(api\/_lib|node_modules|\.git|tools|supabase)(\/|$)|\/\.(env|git|vercelignore)|\.(env|key|pem|sql|log|md|cjs|original|server)$|^\/(package(-lock)?\.json|vercel\.json|tailwind\.in\.css)$/i;   // same as .vercelignore

const api = new Map();
async function apiFn(name) {
  if (!/^[a-z0-9-]+$/.test(name)) return null;
  if (api.has(name)) return api.get(name);
  const file = path.join(ROOT, 'api', `${name}.js`);
  if (!fs.existsSync(file)) return null;
  const mod = await import(pathToFileURL(file).href);
  api.set(name, mod.default);
  return mod.default;
}

function readBody(req) {
  return new Promise((ok, bad) => {
    const parts = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { bad(Object.assign(new Error('Body too large'), { status: 413 })); req.destroy(); } else parts.push(c); });
    req.on('end', () => ok(Buffer.concat(parts)));
    req.on('error', bad);
  });
}

// Switch from Vercel: a phone that installed the app from Vercel has the OLD settings (config.js) in its
// app cache. Giving this server's worker its own cache name makes every phone fetch fresh files once.
function sendSW(req, res, file) {
  const MOVED = `
/* Moved from Vercel: if this phone still had the OLD app copy, reload its open windows once into the new copy. */
self.addEventListener('install', (e) => { e.waitUntil(caches.keys().then((ks) => { self.__pkMoved = ks.some((k) => k.startsWith('pk-app-') && !k.endsWith('-vps')); })); });
self.addEventListener('activate', (e) => { if (!self.__pkMoved) return; e.waitUntil(self.clients.claim().then(() => self.clients.matchAll({ type: 'window' })).then((cs) => Promise.all(cs.map((c) => c.navigate(c.url).catch(() => {}))))); });
`;
  const body = Buffer.from(fs.readFileSync(file, 'utf8').replace('const CACHE = `pk-app-${BUILD}`;', 'const CACHE = `pk-app-${BUILD}-vps`;') + MOVED);
  const etag = `W/"sw-${crypto.createHash('sha1').update(body).digest('hex').slice(0, 16)}"`;
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('ETag', etag);
  if (req.headers['if-none-match'] === etag) { res.statusCode = 304; return res.end(); }
  res.setHeader('Content-Length', body.length);
  res.statusCode = 200;
  return res.end(req.method === 'HEAD' ? undefined : body);
}

function setHeaders(res, p) {
  for (const h of HEADERS) if (h.re.test(p)) for (const { key, value } of h.headers) res.setHeader(key, value);
}

function sendFile(req, res, p, file) {
  if (p === '/sw.js') return sendSW(req, res, file);
  const st = fs.statSync(file);
  const ext = path.extname(file).toLowerCase();
  res.setHeader('Content-Type', res.getHeader('Content-Type') || TYPES[ext] || 'application/octet-stream');
  if (!res.getHeader('Cache-Control')) res.setHeader('Cache-Control', ext === '.html' ? 'public, max-age=0, must-revalidate' : 'public, max-age=0, must-revalidate');
  const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  res.setHeader('ETag', etag);
  if (req.headers['if-none-match'] === etag) { res.statusCode = 304; return res.end(); }
  res.setHeader('Content-Length', st.size);
  res.statusCode = res.statusCode || 200;
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    let p = decodeURIComponent(u.pathname);
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
    for (const r of REDIRECTS) {
      const m = p.match(r.re);
      if (m && r.has.every((h) => h.type !== 'host' || h.value === host)) { res.statusCode = r.code; res.setHeader('Location', r.to.replace('$1', m[1] || '')); return res.end(); }
    }
    for (const r of REWRITES) if (r.re.test(p)) { p = r.to; break; }
    setHeaders(res, p);

    if (p.startsWith('/api/')) {
      const fn = await apiFn(p.slice(5).replace(/\/$/, ''));
      if (!fn) { res.statusCode = 404; res.setHeader('Content-Type', 'application/json'); return res.end('{"error":"Not found"}'); }
      req.query = Object.fromEntries(u.searchParams);
      if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
        const raw = await readBody(req);
        const txt = raw.toString('utf8');
        const ct = String(req.headers['content-type'] || '');
        req.body = ct.includes('application/json') ? (txt ? JSON.parse(txt) : {}) : txt;
      }
      return await fn(req, res);
    }

    if (BLOCK.test(p) || p.includes('\0')) { res.statusCode = 404; return res.end('Not found'); }
    let file = path.join(ROOT, path.normalize(p));
    if (!file.startsWith(ROOT)) { res.statusCode = 404; return res.end('Not found'); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) file = `${file}.html`;
    if (!fs.existsSync(file)) {
      res.statusCode = 404;
      const nf = path.join(ROOT, '404.html');
      return fs.existsSync(nf) ? sendFile(req, res, p, nf) : res.end('Not found');
    }
    return sendFile(req, res, p, file);
  } catch (e) {
    console.error(new Date().toISOString(), req.method, req.url, e);
    if (!res.headersSent) { res.statusCode = e.status || (e instanceof SyntaxError ? 400 : 500); res.setHeader('Content-Type', 'application/json'); }
    res.end(JSON.stringify({ error: e.status === 413 ? 'Request bahut bada hai' : e instanceof SyntaxError ? 'Invalid JSON body' : 'Server error' }));
  }
});
server.requestTimeout = 120000;
server.listen(PORT, HOST, () => console.log(`Pree Khata server on http://${HOST}:${PORT}`));
