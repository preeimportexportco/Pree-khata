/* Pree Khata app worker (v10).
   Only job: make the website installable as an app and show a friendly page when there is no internet.
   It caches NOTHING of the app itself (no old versions, no stale data) and never touches /api or Supabase. */
const OFFLINE = 'offline-v10';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(OFFLINE).then((c) => c.addAll(['offline.html', 'icons/icon-192.png'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== OFFLINE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.mode !== 'navigate' || r.method !== 'GET') return;          // everything else: browser as normal
  e.respondWith(fetch(r).catch(() => caches.match('offline.html')));
});
