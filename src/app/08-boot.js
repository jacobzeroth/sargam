/* ═══ 08 · Boot sequence, animation loop, toasts & extra wiring ═══ */
(function (global) {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const qs = (sel, root = document) => root.querySelector(sel);
  const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const App = global.SargamApp || {};
  const state = App.state;
  const audioEl = App.audioEl;

  let booted = false;
  let lastTickAt = 0;
  let lastRafAt = 0;
  let lastSizeCheck = 0;
  let watchdogId = 0;
  let fontsRedrawn = false;

  /* ── Toasts ── */
  const TOAST_ICONS = { check: 'i-check', alert: 'i-alert', film: 'i-film', palette: 'i-palette', edit: 'i-edit', info: 'i-info', save: 'i-save', trash: 'i-trash', refresh: 'i-refresh', upload: 'i-upload', clock: 'i-clock', sparkles: 'i-sparkles', mic: 'i-mic' };
  function toast(html, icon = 'check', kind = '') {
    const host = $('toastHost');
    if (!host) return;
    const el = document.createElement('div');
    const isError = kind === 'error' || icon === 'alert';
    el.className = 'toast' + (isError ? ' is-error' : '');
    el.setAttribute('role', isError ? 'alert' : 'status');
    const ico = TOAST_ICONS[icon] || 'i-check';
    el.innerHTML = `<span class="toast-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#${ico}"/></svg></span><span class="toast-msg">${html}</span>`;
    host.appendChild(el);
    while (host.children.length > 4) host.firstElementChild.remove();
    const ttl = isError ? 4600 : 3000;
    setTimeout(() => {
      el.classList.add('is-leaving');
      setTimeout(() => { try { el.remove(); } catch (e) { /* ignore */ } }, 320);
    }, ttl);
  }

  /* ── Animation loop (rAF + watchdog so it keeps running in quiet tabs) ── */
  function tick(now) {
    const pnow = performance.now();
    if (pnow - lastTickAt < 8) return;
    lastTickAt = pnow;
    const t = audioEl.currentTime || 0;
    const dur = App.totalDuration() || state.duration || 0;

    // Export capture: paint film frames and feed the recorder every frame
    if (state.run) {
      App.updateAudioFrame();
      App.renderExportFrame(audioEl.currentTime || 0, audioEl.duration || dur);
      return;
    }

    App.updateAudioFrame();

    // Keep the ambient canvas sized to the stage (drawers, focus mode, window resizes)
    if (pnow - lastSizeCheck > 300) {
      lastSizeCheck = pnow;
      const bg = $('bgCanvas'), stage = $('stage');
      if (bg && stage) {
        const r = stage.getBoundingClientRect();
        if (r.width > 2 && r.height > 2) {
          const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
          const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
          if (bg.width !== w || bg.height !== h) {
            App.resizeVisualCanvases();
            state.lastUI.ambient = 0;
            state.lastUI.cover = 0;
          }
        }
      }
    }

    const hasTrack = !!state.activeId && !!App.activeTrack();
    if (hasTrack) App.updatePlayhead(t, dur);

    const playing = !audioEl.paused && !audioEl.ended;
    const active = playing && hasTrack;
    const ui = state.lastUI;

    if (hasTrack && pnow - ui.cover > 32 && (active || ui.cover === 0)) {
      ui.cover = pnow;
      App.drawCover(t, dur);
    }
    if (hasTrack && pnow - ui.wave > 62 && (active || ui.wave === 0)) {
      ui.wave = pnow;
      App.drawWave(t, dur);
    }
    if (pnow - ui.ambient > 46 && (active || ui.ambient === 0 || ui.paletteSeen !== state.paletteId)) {
      ui.ambient = pnow; ui.paletteSeen = state.paletteId;
      App.drawAmbient(pnow / 1000, t);
    }
    if (hasTrack && state.tab === 'analyze' && state.analysis && pnow - ui.energy > 140 && (active || ui.energy === 0)) {
      ui.energy = pnow;
      App.drawEnergyChart(t, dur);
      App.updateSectionNow(t);
    }
  }

  function rafLoop(ts) {
    lastRafAt = performance.now();
    tick(ts);
    try { requestAnimationFrame(rafLoop); } catch (e) { /* ignore */ }
  }

  /* ── Extra UI wiring not covered by wireUI ── */
  function wireExtras() {
    $('btnAdd')?.addEventListener('click', () => $('audioInput')?.click());

    $('coverBtn')?.addEventListener('click', () => { if (global.openRender) global.openRender(); });

    $('brandHome')?.addEventListener('click', (e) => {
      e.preventDefault();
      if (document.body.classList.contains('focus-mode') && global.toggleFocus) global.toggleFocus();
      if (global.closeDrawers) global.closeDrawers();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    const openLyricsTab = () => {
      if (global.setTab) global.setTab('lyrics');
      if (window.innerWidth <= 1320) {
        $('inspector')?.classList.add('is-open');
        $('scrim')?.classList.add('is-open');
        state.drawers.inspector = true;
      }
      setTimeout(() => {
        const ta = $('lrcEditor');
        if (ta) { try { ta.focus({ preventScroll: true }); ta.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {} }
      }, 90);
    };
    $('btnEmptyLyrics')?.addEventListener('click', openLyricsTab);
    $('btnEmptyUpload')?.addEventListener('click', () => $('lyricsInput')?.click());

    // Modal scrims
    qsa('.modal-scrim').forEach((sc) => {
      sc.addEventListener('click', () => {
        const which = sc.dataset.close;
        if (which === 'render' && global.closeRender) global.closeRender();
        else if (which === 'help' && global.closeHelp) global.closeHelp();
      });
    });

    // Click a lyric line to seek straight to it
    $('lyricsTrack')?.addEventListener('click', (e) => {
      if (state.exporting || state.run) return;
      let btn = e.target && e.target.closest ? e.target.closest('.lyric-line') : null;
      if (!btn) {
        // Tolerant hit-test: a click inside the lyrics viewport that lands in a gap between lines (or on a line
        // that reflowed between pointerdown and click, e.g. a web font swapping in) still resolves to the
        // nearest line under the cursor instead of being silently swallowed.
        const view = $('lyricsViewport'), track = $('lyricsTrack');
        if (!view || !track || !view.contains(e.target)) return;
        const vr = view.getBoundingClientRect(), y = e.clientY;
        if (y < vr.top || y > vr.bottom) return;
        let best = null, bestD = 28;
        for (const el of track.children) {
          const r = el.getBoundingClientRect();
          const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
          if (d < bestD) { bestD = d; best = el; }
        }
        btn = best;
      }
      if (!btn) return;
      const i = Number(btn.dataset.index);
      const line = Number.isFinite(i) && state.lines ? state.lines[i] : null;
      if (!line) return;
      const tr = App.activeTrack();
      if (!tr || state.loading) { toast('One moment — the song is still loading.', 'clock'); return; }
      App.seek(Math.max(0, line.start + 0.02));
      App.setActiveLine(i, true);
    });

    // Waveform slider owns Left/Right while focused: 07-ui's #waveCanvas keydown already seeks by duration/200,
    // so stop the bubble here or 07-ui's document handleKey seeks a second time (+/-5 s) / switches tracks on Shift+Arrow.
    $('waveCanvas')?.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation();
    });

    // Force a full redraw when coming back to the tab
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        state.lastUI.cover = 0; state.lastUI.wave = 0; state.lastUI.energy = 0; state.lastUI.ambient = 0;
      }
    });

    // Keep aria-selected in sync on inspector tabs
    qsa('.tab-btn').forEach((b) => b.addEventListener('click', () => {
      qsa('.tab-btn').forEach((x) => x.setAttribute('aria-selected', x.classList.contains('is-active') ? 'true' : 'false'));
      qsa('.tab-panel').forEach((p) => { p.hidden = !p.classList.contains('is-active'); });
      if (b.dataset.tab === 'palette') { state.lastUI.energy = 0; }
    }));
  }

  /* ── Fonts: make sure canvas can draw every script, then repaint ── */
  function preloadFonts() {
    if (!document.fonts || !document.fonts.load) { fontsRedrawn = true; return; }
    const samples = [
      ["600 40px 'Fraunces'", 'Sargam Film 0123'],
      ["italic 400 40px 'Fraunces'", 'Sargam Film'],
      ["600 40px 'Manrope'", 'Sargam 0123'],
      ["600 40px 'Noto Sans Tamil'", 'தமிழ் பாடல் வரிகள்'],
      ["600 40px 'Noto Sans Devanagari'", 'हिन्दी गीत की पंक्तियाँ'],
      ["600 40px 'Noto Sans Gurmukhi'", 'ਪੰਜਾਬੀ ਗੀਤ ਦੀਆਂ ਸਤਰਾਂ'],
      ["500 40px 'Noto Nastaliq Urdu'", 'اردو شاعری کی مصرعے']
    ];
    let pending;
    try { pending = samples.map(([f, text]) => document.fonts.load(f, text)); } catch (e) { pending = []; }
    const finish = () => redrawAfterFonts();
    Promise.all(pending).then(finish).catch(finish);
    if (document.fonts.ready && document.fonts.ready.then) document.fonts.ready.then(finish).catch(() => {});
    setTimeout(finish, 2800);
  }
  function redrawAfterFonts() {
    if (fontsRedrawn) return;
    fontsRedrawn = true;
    state.lastUI.cover = 0; state.lastUI.wave = 0; state.lastUI.energy = 0; state.lastUI.ambient = 0;
    try {
      App.renderTrackList();
      const tr = App.activeTrack();
      if (tr) {
        const t = audioEl.currentTime || 0, dur = App.totalDuration() || state.duration || 0;
        App.drawCover(t, dur);
        App.drawWave(t, dur);
        if (state.tab === 'analyze' && state.analysis) App.drawEnergyChart(t, dur);
        if (state.modal === 'render' && !state.run) App.drawRenderPoster();
      }
    } catch (e) { /* ignore */ }
  }

  /* ── Boot ── */
  function boot() {
    if (booted) return;
    booted = true;

    // 1 · Preferences and palette
    App.loadPrefs();
    App.applyPalette(state.paletteId, { persist: false });

    // 2 · Translation state
    document.body.classList.toggle('hide-translation', !state.showTranslation);
    const tb = $('btnTranslation');
    if (tb) { tb.classList.toggle('is-on', state.showTranslation); tb.setAttribute('aria-pressed', String(!!state.showTranslation)); }

    // 3 · Static UI surfaces
    App.populateLangSelect();
    App.renderPaletteLibrary();

    // 4 · Library
    state.tracks = App.makeDemoTracks();
    App.renderTrackList();

    // 5 · Audio/volume defaults
    App.applyVolume(state.volume, false);
    audioEl.muted = !!state.muted;
    document.body.classList.toggle('is-muted', !!state.muted);
    document.body.classList.remove('is-playing');
    const SPEEDS = [1, 1.25, 1.5, 0.75];
    const sp = SPEEDS[state.speedIdx] || 1;
    const spBtn = $('btnSpeed'); if (spBtn) spBtn.textContent = (sp === 1 ? '1' : String(sp)) + '×';

    // 6 · Top bar meta
    const topMeta = $('topMetaText');
    if (topMeta) topMeta.textContent = `${(App.LANGS || []).length} languages · ${(App.PALETTES || []).length} palettes`;
    const metaLang = $('topMeta'); if (metaLang) metaLang.title = `${(App.LANGS || []).length} languages detected on-device · ${(App.PALETTES || []).length} curated palettes`;

    // 7 · Event wiring
    App.wireUI();
    wireExtras();

    // 8 · Canvas sizing + typeface warm-up
    App.resizeVisualCanvases();
    state.lastUI.cover = 0; state.lastUI.wave = 0; state.lastUI.ambient = 0; state.lastUI.energy = 0;
    preloadFonts();

    // 9 · Select the opening original (synthesised + analysed on-device, paused)
    const first = state.tracks.find((t) => t.isDemo) || state.tracks[0];
    if (first) App.selectTrack(first.id, { play: false });

    // 10 · Start the paint loop; a watchdog keeps frames flowing when rAF is throttled
    try { requestAnimationFrame(rafLoop); } catch (e) { /* ignore */ }
    watchdogId = setInterval(() => {
      if (performance.now() - lastRafAt > 90) tick(performance.now());
    }, 20);
    if (watchdogId && watchdogId.unref) watchdogId.unref();

    document.documentElement.classList.add('is-ready');
  }

  /* ── Exports ── */
  global.SargamApp = global.SargamApp || {};
  global.SargamApp.toast = toast;
  global.SargamApp.tick = tick;
  global.SargamApp.boot = boot;
  global.toast = toast;
  global.tick = tick;
  global.boot = boot;

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = global.SargamApp;
})(typeof window !== 'undefined' ? window : globalThis);
