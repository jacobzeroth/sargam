/* ═══ 10 · Google AdSense slots — opt-in at build time (ads.config.json / env) ═══
   The publisher ID and ad-unit slot IDs are baked in by build.mjs. When they
   are empty (default) this module does nothing at all: no script, no empty
   boxes. When configured, each slot is filled only once it is actually on
   screen (IntersectionObserver), which keeps AdSense happy with drawers and
   off-canvas panels. */
(function (global) {
  'use strict';

  const cfg = global.SARGAM_ADS || null;
  const rawClient = cfg && typeof cfg.adsenseClient === 'string' ? cfg.adsenseClient.trim() : '';
  const clientMatch = /^(?:ca-)?pub-(\d{10,})$/.exec(rawClient);
  const client = clientMatch ? 'ca-pub-' + clientMatch[1] : '';

  const SLOT_DEFS = [
    { box: 'adSlotLibrary', unit: 'adUnitLibrary', slot: cfg && cfg.slotLibrary },
    { box: 'adSlotStudio', unit: 'adUnitStudio', slot: cfg && cfg.slotStudio },
  ];

  const pushed = new Set();
  const active = [];

  function cleanSlot(v) {
    const s = String(v == null ? '' : v).replace(/[^\d]/g, '');
    return s.length >= 6 ? s : '';
  }

  // Ask AdSense to fill one <ins> unit. Safe to call when the AdSense script
  // is blocked or not loaded yet: the push simply queues on the global array.
  function requestAd(unit) {
    if (!unit || pushed.has(unit.id)) return false;
    pushed.add(unit.id);
    try {
      global.adsbygoogle = global.adsbygoogle || [];
      global.adsbygoogle.push({});
      return true;
    } catch (e) {
      return false;
    }
  }

  function init() {
    if (typeof document === 'undefined') return;
    active.length = 0;
    if (!client) return;

    let io = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(function (entries) {
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          if (!entry.isIntersecting) continue;
          const box = entry.target;
          if (io) io.unobserve(box);
          requestAd(box._adUnit);
        }
      }, { rootMargin: '90px 0px' });
    }

    for (const def of SLOT_DEFS) {
      const slot = cleanSlot(def.slot);
      const box = document.getElementById(def.box);
      const unit = document.getElementById(def.unit);
      if (!slot || !box || !unit) continue;
      unit.setAttribute('data-ad-client', client);
      unit.setAttribute('data-ad-slot', slot);
      box._adUnit = unit;
      box.hidden = false;
      active.push({ box: def.box, unit: def.unit, slot: slot });
      if (io) io.observe(box);
      else requestAd(unit);
    }
  }

  // Ads config is baked in, so the DOM is ready when this module runs.
  try { init(); } catch (e) { /* ads must never break the studio */ }

  global.SargamAds = {
    configured: !!client,
    client: client,
    active: active,
    pushedCount: function () { return pushed.size; },
  };
})(typeof window !== 'undefined' ? window : globalThis);
