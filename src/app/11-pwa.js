/* ═══ 11 · PWA — register the offline-shell service worker (hosted site only) ═══
   On the Vercel deployment (and any host serving /sw.js at the root) this caches
   the app shell so the installed Android app opens online or offline. On
   file://, GitHub Pages sub-path mirrors and test servers the registration
   simply fails silently — no effect on the studio. */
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
