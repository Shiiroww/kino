// Kino : l'appli s'ouvre même sans réseau (dernière version vue), les données TMDB restent en direct.
const CACHE = 'kino-20261208135415';
// Les affiches ne changent pas d'une version à l'autre : cache à part, gardé, plafonné.
const IMG = 'kino-img', IMG_MAX = 600;
let puts = 0;
const SHELL = ['./', 'index.html', 'style.css', 'mobile.css', 'app.js', 'mobile.js', 'config.js', 'avatars/avatars.js', 'icon-192.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== IMG).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) {
    // Réseau d'abord pour avoir la dernière version, cache si hors ligne.
    e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true })));
  } else if (u.host === 'image.tmdb.org') {
    // Affiches : cache d'abord.
    e.respondWith(caches.open(IMG).then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(r => {
      if (r.ok || r.type === 'opaque') c.put(e.request, r.clone()).then(() => { if (++puts % 40 === 0) trim(c); });
      return r;
    }))));
  }
});

// Au-delà du plafond, on retire les affiches les plus anciennes.
function trim(c) {
  return c.keys().then(ks => Promise.all(ks.slice(0, Math.max(0, ks.length - IMG_MAX)).map(k => c.delete(k))));
}
