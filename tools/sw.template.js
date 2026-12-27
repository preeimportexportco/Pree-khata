/* =====================================================================
   Pree Khata app worker (v28) — written by tools/gen-sw.py from index.html; do not edit by hand.
   • Keeps THIS build's app files (scripts, styles, icons) on the phone → the app opens at once,
     even on weak signal. Data never comes from here: /api, Supabase (bills, stock, login, AI)
     always go live to the server.
   • A new build = a new sw.js → the phone downloads the whole new set in the background, then the
     old set is deleted. The page's own "naya version" banner reloads into it. No mixed versions.
   • Never stored: /api, /.well-known, sw.js, anything asked with "no-store" (the update check,
     Doctor), other websites (Supabase, Google Fonts). Admin files are stored only for admins
     who open them, never put on shop phones in advance.
   ===================================================================== */
const BUILD = '__BUILD__';
const CACHE = `pk-app-${BUILD}`;
const SHELL = [
  __SHELL__
];
const INDEX = new URL('./', self.location).href;

const storable = (u) => u.origin === self.location.origin
  && !u.pathname.startsWith('/api/') && !u.pathname.startsWith('/.well-known/') && u.pathname !== '/sw.js'
  && (u.search === '' || /^\?v=\d+$/.test(u.search))
  && /\.(js|css|png|webp|jpe?g|svg|ico|woff2?|webmanifest|html)$/.test(u.pathname);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    // ?v=N files never change → take the copy the page just downloaded; others → quick re-check with the server
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: /\?v=\d+$/.test(u) ? 'default' : 'no-cache' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== CACHE && (k.startsWith('pk-app-') || k.startsWith('offline-'))).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (r.mode === 'navigate') {
    if (u.origin === self.location.origin && (u.pathname === '/' || u.pathname === '/index.html')) {
      // the app itself: this build's copy at once; first visit (or a cleared phone) from the internet
      e.respondWith(caches.match(INDEX).then((hit) => hit || fetch(r)).catch(() => caches.match('offline.html')));
    } else {
      e.respondWith(fetch(r).catch(() => caches.match('offline.html')));
    }
    return;
  }
  if (r.cache === 'no-store' || r.cache === 'reload' || !storable(u)) return;   // browser as normal
  e.respondWith(caches.open(CACHE).then((c) => c.match(r).then((hit) => hit || fetch(r).then((res) => {
    if (res.ok && res.type === 'basic') c.put(r, res.clone());
    return res;
  }))));
});
