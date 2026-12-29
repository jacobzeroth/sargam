/* Sargam service worker — caches only the app shell so the installed app opens
   offline. API calls, audio streams, fonts and ads are never cached or
   intercepted; everything cross-origin passes straight through.
   All paths are resolved against the registration scope, so the same worker
   works at https://host/ (Vercel) and https://host/sargam/ (GitHub Pages). */
const CACHE = 'sargam-shell-v2';
const SCOPE = self.registration.scope;
const scopeUrl = new URL(SCOPE);
const at = (p) => new URL(p, SCOPE);
const pathOf = (p) => at(p).pathname;
const INDEX = at('index.html').href;
const SHELL = [at('./').href, at('manifest.webmanifest').href, at('icons/icon-192.png').href, at('icons/icon-512.png').href];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Only handle requests inside this worker's scope (e.g. /sargam/ on Pages).
  if (!url.pathname.startsWith(scopeUrl.pathname)) return;
  if (url.pathname === pathOf('sw.js') || url.pathname === pathOf('ads.txt') || url.pathname.startsWith(pathOf('.well-known/'))) return;

  // App page: network-first (fresh builds arrive immediately), cached shell offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(INDEX, copy));
          }
          return res;
        })
        .catch(() => caches.match(INDEX).then((hit) => hit || caches.match(at('./').href)))
    );
    return;
  }

  // Static same-scope assets: cache-first.
  if (url.pathname.startsWith(pathOf('icons/'))
    || url.pathname === pathOf('manifest.webmanifest')
    || url.pathname === pathOf('privacy')
    || url.pathname === pathOf('privacy.html')) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      }))
    );
  }
});
