/* ═══ 11 · PWA — register the offline-shell service worker (hosted HTTPS only) ═══
   On Vercel and the GitHub Pages mirror (/sargam/) this caches the app shell so
   the installed app opens online or offline; sw.js resolves its paths against
   the registration scope. On file://, plain-HTTP test servers or frames the
   registration is skipped/fails silently — no effect on the studio. */
(function (global) {
  'use strict';
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
  if (typeof location === 'undefined' || location.protocol !== 'https:') return;
  if (global.top !== global.self) return;
  function register() {
    try {
      navigator.serviceWorker.register('sw.js').catch(function () { /* no SW on this host — fine */ });
    } catch (e) { /* ignore */ }
  }
  try {
    if (document.readyState === 'complete') register();
    else global.addEventListener('load', register, { once: true });
  } catch (e) { /* ignore */ }
})(typeof window !== 'undefined' ? window : globalThis);
