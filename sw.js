/* =====================================================================
   Pree Khata app worker (v37: + phone notifications) — written by tools/gen-sw.py from index.html; do not edit by hand.
   • Keeps THIS build's app files (scripts, styles, icons) on the phone → the app opens at once,
     even on weak signal. Data never comes from here: /api, Supabase (bills, stock, login, AI)
     always go live to the server.
   • A new build = a new sw.js → the phone downloads the whole new set in the background, then the
     old set is deleted. The page's own "naya version" banner reloads into it. No mixed versions.
   • Never stored: /api, /.well-known, sw.js, anything asked with "no-store" (the update check,
     Doctor), other websites (Supabase, Google Fonts). Admin files are stored only for admins
     who open them, never put on shop phones in advance.
   ===================================================================== */
const BUILD = '67';
const CACHE = `pk-app-${BUILD}`;
const SHELL = [
  './',
  'icons/favicon-64.png',
  'manifest.webmanifest',
  'icons/apple-touch-icon.png',
  'app.css?v=67',
  'brand/pree-bolta-sunta-khata-450.webp',
  'theme.js',
  'vendor/supabase-2.120.0.js',
  'session-guard.js',
  'pk-build.js?v=67',
  'boot-logo.js',
  'icons/icon-192.png',
  'config.js',
  'pk-inputs.js',
  'branding.js',
  'perf.js',
  'speak.js',
  'pk-security.js',
  'shell.js',
  'auth.js',
  'signup.js',
  'support.js',
  'parser.js',
  'typeahead.js',
  'bot-actions.js',
  'whatsapp-bot.js',
  'manual-bill.js',
  'share-pdf.js',
  'purchase.js',
  'reports.js',
  'history.js',
  'ledger.js',
  'masters.js',
  'eway-bill.js',
  'staff.js',
  'ai-fee.js',
  'invoice-tools.js',
  'access.js',
  'shop-tools.js',
  'plan-days.js',
  'pw-manager.js',
  'ai-setup.js',
  'admin-push.js?v=67',
  'doctor.js?v=67',
  'pwa.js?v=67',
  'push.js?v=67',
  'voicenote.js?v=67',
  'pk-boot.js?v=67',
  'offline.html',
  'icons/icon-512.png',
  'icons/icon-maskable-192.png',
  'icons/icon-maskable-512.png',
  'icons/badge-96.png'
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
/* v37: phone notifications — show them, and open the right page on tap */
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Pree Bolta Sunta Khata', {
    body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', lang: 'hi-IN',
    tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || '/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin);
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => new URL(c.url).origin === self.location.origin);
    if (open) { if (url.hash) open.postMessage({ pk: 'nav', hash: url.hash }); return open.focus(); }
    return self.clients.openWindow(url.href);
  }));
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
