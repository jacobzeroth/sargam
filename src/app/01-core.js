/* ═══ 01 · Core helpers, state, palette engine, library ═══ */
(function (global) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const qs = (sel, root = document) => root.querySelector(sel);
  const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const IT = window.SargamLang || {};
  const WT = window.SargamWords || {};
  const LF = window.SargamLyricsFinder || {};
  const TR = window.SargamTranscribe || {};
  const YTM = window.SargamYtMusic || {};
  const AU = window.SargamAudio || {};
  const SY = window.SargamSynth || {};
  const FM = window.SargamFilm || {};
  const PALETTES = window.SARGAM_PALETTES || [];
  const DEMOS = window.SARGAM_DEMOS || [];
  const LANGS = IT.SUPPORTED_LANGUAGES || [];
  const STORE_KEY = 'sargam.studio.v1';
  const audioEl = $('audioEl');
  const SPEEDS = [1, 1.25, 1.5, 0.75];
  const MOTIFS = ['rain', 'moon', 'monsoon', 'stars', 'fields'];
  const EXPORT_BITRATES = { '1080p': 8000000, '720p': 4500000 };

  const state = {
    tracks: [], activeId: null, filter: 'all', paletteId: 'midnight-ember', manualPalette: false,
    lines: [], activeLine: -2, duration: 0, analysis: null, langInfo: null,
    playing: false, shuffle: false, repeat: 0, speedIdx: 0, volume: 0.82, muted: false,
    showTranslation: true, editorDirty: false, loading: false, loadingToken: 0, tab: 'analyze',
    exporting: false, run: null, lastStampAt: 0, paletteCat: 'All', paletteQuery: '',
    autoFindLyrics: true, finding: null,
    autoTranscribe: true, transcribing: null, transcribeModel: 'base', transcribeDevice: 'auto', transcribeLang: '', ytMusicBackend: '', queue: null, libraryView: 'tracks', activePlaylist: null,
    audioFrame: { spectrum: new Float32Array(64), bass: 0, mid: 0, high: 0, energy: 0.35 },
    exp: { aspect: '16:9', quality: '1080p', fps: 30, length: 'full', translate: true },
    renderResult: null, modal: null, drawers: { library: false, inspector: false },
    lastUI: { time: 0, energy: 0, wave: 0, cover: 0, ambient: 0, active: -2, p: -1, sections: 0, wLine: -2, wCur: -2, wSpoken: -2, wordEls: null }
  };
  let audioCtx = null, sourceNode = null, analyser = null, freqData = null;
  let exportRenderer = null, exportCtx = null, coverCtx = null, ambientCtx = null, energyCtx = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(sec) {
    sec = Math.max(0, Number(sec) || 0);
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return m + ':' + pad2(s);
  }
  function fmtLrc(sec) {
    sec = Math.max(0, Number(sec) || 0);
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60), cs = Math.floor((sec - Math.floor(sec)) * 100);
    return pad2(m) + ':' + pad2(s) + '.' + pad2(Math.min(99, cs));
  }
  function fmtStamp(sec) {
    sec = Math.max(0, Number(sec) || 0);
    const m = Math.floor(sec / 60), s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  }
  function normText(s) { return String(s || '').toLowerCase().replace(/[\s\u200c\u200d.,!?;:'"“”‘’\-–—()]+/g, ' ').trim(); }
  function slugify(s) { return String(s || 'sargam').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-') || 'sargam'; }
  function hashStr(s) { let h = 2166136261; s = String(s || ''); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function raf() { return new Promise((r) => requestAnimationFrame(() => r())); }
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
  function hexToRgb(hex) { return FM.hexToRgb ? FM.hexToRgb(hex) : [0, 0, 0]; }
  function luminance(hex) { return FM.luminance ? FM.luminance(hex) : 0; }
  function colorAlpha(hex, a) { const c = hexToRgb(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + clamp(a, 0, 1) + ')'; }
  function fmtBytes(n) {
    if (!n) return '0 MB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    return Math.max(1, Math.round(n / 1024)) + ' KB';
  }
  function stripExt(name) { return String(name || '').replace(/\.[^.]+$/, ''); }
  function titleFromFilename(name) {
    return stripExt(name).replace(/[_]+/g, ' ').replace(/\s*-\s*/g, ' – ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase()) || 'Untitled song';
  }

  /* ── Persistence ── */
  // Self-contained default: with no saved choice the app points at the
  // deployed shared backend (backend/edge on Cloudflare Workers), so Search,
  // synced lyrics and playback work for every user with zero setup. Paste a
  // local http://127.0.0.1:8787 (backend/server.py) to override; an explicit
  // '' saved in prefs means the user cleared the field = backend disabled.
  const YTM_DEFAULT_BACKEND = 'https://sargam-ytmusic-backend.bookforge-sync.workers.dev';
  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      if (p && typeof p === 'object') {
        if (p.paletteId && getPalette(p.paletteId)) { state.paletteId = p.paletteId; state.manualPalette = !!p.manualPalette; }
        if (typeof p.volume === 'number') state.volume = clamp(p.volume, 0, 1);
        if (typeof p.muted === 'boolean') state.muted = p.muted;
        if (typeof p.showTranslation === 'boolean') state.showTranslation = p.showTranslation;
        if (typeof p.autoFindLyrics === 'boolean') state.autoFindLyrics = p.autoFindLyrics;
        if (typeof p.autoTranscribe === 'boolean') state.autoTranscribe = p.autoTranscribe;
        if (p.transcribeModel === 'tiny' || p.transcribeModel === 'base') state.transcribeModel = p.transcribeModel;
        if (p.transcribeDevice === 'auto' || p.transcribeDevice === 'webgpu' || p.transcribeDevice === 'wasm') state.transcribeDevice = p.transcribeDevice;
        if (typeof p.transcribeLang === 'string' && ['', 'ta', 'en', 'hi', 'ur', 'pnb', 'pa', 'mr', 'bn', 'te', 'kn', 'ml', 'gu', 'sd', 'ps', 'ar', 'ne', 'si'].indexOf(p.transcribeLang) >= 0) state.transcribeLang = p.transcribeLang;
        if (typeof p.ytMusicBackend === 'string' && /^https?:\/\//i.test(p.ytMusicBackend.trim())) state.ytMusicBackend = p.ytMusicBackend.trim().replace(/\/+$/, '');
        if (!Object.prototype.hasOwnProperty.call(p, 'ytMusicBackend')) state.ytMusicBackend = YTM_DEFAULT_BACKEND;
        if (p.filter === 'all' || p.filter === 'demos' || p.filter === 'uploads') state.filter = p.filter;
      }
    } catch (e) { /* ignore */ }
    // Shared-link override: ?backend=https://… connects whoever opens the
    // link (e.g. a deployed backend) with no setup; persisted like a typed URL.
    try {
      const q = new URLSearchParams(location.search).get('backend');
      if (q && /^https?:\/\//i.test(q.trim())) state.ytMusicBackend = q.trim().replace(/\/+$/, '');
    } catch (e) { /* ignore */ }
  }
  function savePrefs() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        paletteId: state.paletteId, manualPalette: state.manualPalette, volume: state.volume,
        muted: state.muted, showTranslation: state.showTranslation, filter: state.filter,
        autoFindLyrics: state.autoFindLyrics, autoTranscribe: state.autoTranscribe,
        transcribeModel: state.transcribeModel, transcribeDevice: state.transcribeDevice,
        transcribeLang: state.transcribeLang, ytMusicBackend: state.ytMusicBackend
      }));
    } catch (e) { /* ignore */ }
  }

  /* ── Palettes ── */
  function getPalette(id) { return PALETTES.find((p) => p.id === id) || PALETTES[0]; }
  function currentPalette() { return getPalette(state.paletteId); }

  function applyPalette(id, opts = {}) {
    const p = getPalette(id);
    if (!p) return;
    const root = document.documentElement.style;
    const map = { bg: p.bg, bg2: p.bg2, panel: p.panel, panel2: p.panel2, ink: p.ink, muted: p.muted, accent: p.accent, accent2: p.accent2, glowA: p.glowA, glowB: p.glowB, highlight: p.highlight };
    ['bg', 'bg2', 'panel', 'panel2', 'ink', 'muted', 'accent', 'accent2', 'glowA', 'glowB', 'highlight'].forEach((k) => {
      root.setProperty('--' + k, map[k]);
      root.setProperty('--' + k + '-rgb', hexToRgb(map[k]).join(', '));
    });
    const light = luminance(p.bg) > 0.45;
    const accentLight = luminance(p.accent) > 0.36;
    const onAccent = accentLight ? '#140E08' : '#FFF9F0';
    root.setProperty('--on-accent', onAccent);
    root.setProperty('--on-accent-rgb', hexToRgb(onAccent).join(', '));
    root.setProperty('--line', colorAlpha(p.ink, light ? 0.12 : 0.09));
    root.setProperty('--line-2', colorAlpha(p.ink, light ? 0.2 : 0.16));
    root.setProperty('--line-strong', colorAlpha(p.ink, light ? 0.34 : 0.28));
    root.setProperty('--shadow-color', light ? 'rgba(40, 28, 16, .24)' : 'rgba(0, 0, 0, .58)');
    document.body.classList.toggle('is-light', light);
    document.body.dataset.palette = p.id;
    state.paletteId = p.id;
    const meta = qs('meta[name="theme-color"]'); if (meta) meta.setAttribute('content', p.bg);
    const pillName = $('themePillName'); if (pillName) pillName.textContent = p.name;
    const sw = $('themeSwatch');
    if (sw) {
      sw.style.background = p.bg;
      const dots = sw.children;
      if (dots[0]) dots[0].style.background = p.glowA;
      if (dots[1]) dots[1].style.background = p.accent;
      if (dots[2]) dots[2].style.background = p.accent2;
    }
    qsa('.palette-card').forEach((c) => c.classList.toggle('is-active', c.dataset.id === p.id));
    state.lastUI.energy = 0; state.lastUI.wave = 0; state.lastUI.cover = 0;
    if (opts.persist !== false) savePrefs();
  }

  function renderPaletteLibrary() {
    const grid = $('paletteGrid');
    if (!grid) return;
    const cats = ['All', ...Array.from(new Set(PALETTES.map((p) => p.category)))];
    const catHost = $('paletteCats');
    catHost.innerHTML = cats.map((c) => {
      const n = c === 'All' ? PALETTES.length : PALETTES.filter((p) => p.category === c).length;
      return `<button class="cat-chip${c === state.paletteCat ? ' is-active' : ''}" data-cat="${esc(c)}" type="button">${esc(c)}<i>${n}</i></button>`;
    }).join('');
    const q = state.paletteQuery.trim().toLowerCase();
    const list = PALETTES.filter((p) => {
      if (state.paletteCat !== 'All' && p.category !== state.paletteCat) return false;
      if (!q) return true;
      return (p.name + ' ' + p.category + ' ' + p.mood + ' ' + p.id).toLowerCase().includes(q);
    });
    if (!list.length) {
      grid.innerHTML = `<div class="palette-empty"><b>No shade by that name</b>Try “monsoon”, “neon”, “pastel” or clear the search.</div>`;
    } else {
      grid.innerHTML = list.map((p) => {
        const onAccent = luminance(p.accent) > 0.36 ? '#140E08' : '#FFF9F0';
        const lightBg = luminance(p.bg) > 0.45 ? 'p-light' : '';
        return `<button class="palette-card ${lightBg}${p.id === state.paletteId ? ' is-active' : ''}" type="button" data-id="${esc(p.id)}" title="${esc(p.name)} — ${esc(p.mood)}"
          style="--p-bg:${p.bg};--p-bg2:${p.bg2};--p-panel:${p.panel};--p-panel2:${p.panel2};--p-ink:${p.ink};--p-muted:${p.muted};--p-accent:${p.accent};--p-accent-2:${p.accent2};--p-glow-a:${p.glowA};--p-glow-b:${p.glowB};--p-highlight:${p.highlight};--p-on-accent:${onAccent}">
          <span class="palette-preview"><span class="palette-dots"><i style="background:${p.accent}"></i><i style="background:${p.accent2}"></i><i style="background:${p.ink}"></i><i style="background:${p.glowA}"></i></span><span class="palette-sample">Aa</span><span class="palette-check"><svg><use href="#i-check"/></svg></span></span>
          <span class="palette-info"><span class="palette-name">${esc(p.name)}</span><span class="palette-mood">${esc(p.mood)} · ${esc(p.category)}</span></span>
        </button>`;
      }).join('');
    }
    $('paletteFoot').textContent = `Showing ${list.length} of ${PALETTES.length} curated palettes · press P for a surprise`;
    const badge = $('paletteCountBadge'); if (badge) badge.textContent = PALETTES.length + ' shades';
    const tabBadge = $('tabPaletteCount'); if (tabBadge) tabBadge.textContent = PALETTES.length;
  }

  function setPalette(id, opts = {}) {
    if (opts.manual !== false) { state.manualPalette = true; }
    applyPalette(id);
    if (opts.toast) {
      const p = getPalette(id);
      toast(`<b>${esc(p.name)}</b> · ${esc(p.mood)}`, 'palette');
    }
    if (state.modal === 'render' && !state.run) drawRenderPoster();
  }
  function randomPalette() {
    let id = state.paletteId, n = 0;
    while (id === state.paletteId && n++ < 20) id = PALETTES[Math.floor(Math.random() * PALETTES.length)].id;
    setPalette(id, { toast: true });
    if (state.tab === 'palette') {
      const el = qs(`.palette-card[data-id="${id}"]`);
      if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  /* ── Tracks from demo data ── */
  function inheritSections(lines) {
    let sec = '';
    lines.forEach((l) => { if (l.section) sec = l.section; l.sectionResolved = sec || 'Verse'; });
    return lines;
  }
  function demoTiming(track) {
    const spb = 60 / track.bpm;
    const intro = (track.introBars || 4) * 4 * spb;
    const step = (track.beatsPerLine || 8) * spb;
    track.lines.forEach((l, i) => { l.start = intro + i * step; l.end = l.start + step; });
    return (intro * 2) + track.lines.length * step; // intro + lines + outro (outro = intro/2)
  }
  function detectTrackLang(track, overrideCode) {
    const text = track.lines.map((l) => l.text).join('\n');
    let info = IT.detectLanguage ? IT.detectLanguage(text) : { code: overrideCode || track.lang || 'en', name: 'English', native: 'English', script: 'Latin', direction: 'ltr', family: '', font: 'Manrope', confidence: 0, scores: [], wordCount: 0, lineCount: 0, uniqueWords: 0, isMixed: false, romanized: false };
    const want = overrideCode || track.lang || info.code;
    const meta = IT.getLanguage ? IT.getLanguage(want) : null;
    if (meta) {
      info = Object.assign({}, info, {
        code: want, name: want === info.code ? info.name || meta.name : meta.name, native: want === info.code ? info.native || meta.native : meta.native,
        script: meta.script || info.script, direction: meta.direction || 'ltr', family: meta.family || info.family, font: meta.font || info.font,
        confidence: overrideCode ? (overrideCode === (IT.detectLanguage ? IT.detectLanguage(text).code : overrideCode) ? info.confidence : 1) : info.confidence
      });
      if (overrideCode) info.overridden = true;
    }
    if (overrideCode) info.code = overrideCode;
    if (!Array.isArray(info.scores)) info.scores = [];
    if (!Array.isArray(info.scriptProfile)) info.scriptProfile = [];
    return info;
  }
  function makeDemoTracks() {
    return DEMOS.map((d) => {
      const t = Object.assign({}, d, {
        isDemo: true, source: 'demo', year: d.year || 2026,
        lines: inheritSections(d.lines.map((l) => Object.assign({}, l, { lang: d.lang }))),
        audioUrl: null, analysis: null, coverImage: null, coverUrl: null, langOverride: null
      });
      t.langName = d.langName; t.nativeName = d.nativeName;
      t.duration = demoTiming(t);
      // Word-by-word karaoke timings for every demo line (synced to the song's own beat grid).
      if (WT.buildLinesWordTimings) WT.buildLinesWordTimings(t.lines, { bpm: t.bpm, lang: t.lang });
      t.langInfo = detectTrackLang(t);
      if (!MOTIFS.includes(t.motif)) t.motif = 'rain';
      return t;
    });
  }
  function trackDuration(t) {
    if (t && t.analysis && t.analysis.duration) return t.analysis.duration;
    if (t && t.lines && t.lines.length && t.bpm) return ((t.introBars || 4) * 4 + t.lines.length * (t.beatsPerLine || 8) + (t.outroBars || 2) * 4) * (60 / t.bpm);
    return t && t.duration ? t.duration : 0;
  }
  function activeTrack() { return state.tracks.find((t) => t.id === state.activeId) || null; }
  function lineLangInfo(code) { return IT.getLanguage ? IT.getLanguage(code) : null; }
  function isLikedKey(k) { if (global.isLikedKey) return global.isLikedKey(k); }

  /* ── Library rendering ── */
  function renderTrackList() {
    const host = $('trackList');
    if (!host) return;
    const all = state.tracks;
    const demos = all.filter((t) => t.isDemo).length;
    const uploads = all.length - demos;
    const cAll = $('countAll'), cDemos = $('countDemos'), cUploads = $('countUploads');
    if (cAll) cAll.textContent = all.length; if (cDemos) cDemos.textContent = demos; if (cUploads) cUploads.textContent = uploads;
    qsa('.filter-chip').forEach((c) => c.classList.toggle('is-active', c.dataset.filter === state.filter));
    const list = all.filter((t) => state.filter === 'all' || (state.filter === 'demos' ? t.isDemo : !t.isDemo));
    if (!list.length) {
      host.innerHTML = `<div class="library-empty">${state.filter === 'uploads' ? 'No imports yet.<br><b>Drop a song</b> or any audio file to begin.' : 'Nothing here yet.'}</div>`;
      return;
    }
    host.innerHTML = list.map((t) => {
      const li = (t.langInfo && lineLangInfo(t.lang)) || {};
      const isActive = t.id === state.activeId;
      const title = t.titleNative && t.titleNative !== t.title ? t.titleNative : t.title;
      const stack = FM.stackFor ? FM.stackFor(t.lang) : 'inherit';
      const isRtl = li.direction === 'rtl';
      const sub = esc(t.artist || 'Unknown artist') + '<span class="sep">·</span>' + esc(t.album || (t.isDemo ? 'Original' : 'Import'));
      return `<div class="track-card${isActive ? ' is-active' : ''}" role="button" tabindex="0" data-id="${esc(t.id)}" aria-label="${esc(t.title)} by ${esc(t.artist || 'Unknown artist')}">
        <span class="track-thumb"><canvas width="96" height="96" data-thumb="${esc(t.id)}"></canvas><span class="track-eq"><i></i><i></i><i></i></span></span>
        <span class="track-info"><span class="track-title" data-lang="${esc(t.lang || 'en')}" ${isRtl ? 'dir="rtl"' : ''} style="--title-font:${esc(stack)}">${esc(title)}</span><span class="track-sub">${sub}</span></span>
        <span class="track-meta"><span class="lang-chip">${esc((t.lang || 'en').toUpperCase())}</span><span class="track-dur">${fmtTime(trackDuration(t))}</span></span>
        <button class="track-like${isLikedKey(t.videoId ? 'ytm:' + t.videoId : 'loc:' + t.id) ? ' is-liked' : ''}" type="button" data-like="${esc(t.videoId ? 'ytm:' + t.videoId : 'loc:' + t.id)}" title="Like" aria-label="Like ${esc(t.title)}">♥</button>
        ${t.isDemo ? '' : `<button class="track-remove" type="button" data-remove="${esc(t.id)}" title="Remove import" aria-label="Remove ${esc(t.title)}"><svg><use href="#i-trash"/></svg></button>`}
      </div>`;
    }).join('');
    list.forEach((t) => {
      const cv = qs(`canvas[data-thumb="${CSS.escape(t.id)}"]`, host);
      if (cv) drawThumb(cv, t);
    });
  }
  function drawThumb(cv, t) {
    try {
      const c = cv.getContext('2d');
      const pal = t.isDemo ? getPalette(t.paletteId) : currentPalette();
      FM.drawArt(c, 0, 0, cv.width, cv.height, {
        palette: pal, motif: t.motif || MOTIFS[hashStr(t.id) % MOTIFS.length], title: t.title, titleNative: t.titleNative,
        artist: t.artist, lang: t.lang || 'en', image: t.coverImgEl || null, t: 0.6, radius: 24
      });
    } catch (e) { /* ignore */ }
  }

  /* ── Exports ── */
  global.SargamApp = global.SargamApp || {};
  global.SargamApp.applyPalette = applyPalette;
  global.SargamApp.setPalette = setPalette;
  global.SargamApp.randomPalette = randomPalette;
  global.SargamApp.renderPaletteLibrary = renderPaletteLibrary;
  global.SargamApp.renderTrackList = renderTrackList;
  global.SargamApp.drawThumb = drawThumb;
  global.SargamApp.makeDemoTracks = makeDemoTracks;
  global.SargamApp.trackDuration = trackDuration;
  global.SargamApp.activeTrack = activeTrack;
  global.SargamApp.loadPrefs = loadPrefs;
  global.SargamApp.savePrefs = savePrefs;
  global.SargamApp.currentPalette = currentPalette;
  global.SargamApp.getPalette = getPalette;
  global.SargamApp.state = state;
  global.SargamApp.PALETTES = PALETTES;
  global.SargamApp.DEMOS = DEMOS;
  global.SargamApp.LANGS = LANGS;
  global.SargamApp.IT = IT;
  global.SargamApp.AU = AU;
  global.SargamApp.SY = SY;
  global.SargamApp.FM = FM;
  global.SargamApp.WT = WT;
  global.SargamApp.LF = LF;
  global.SargamApp.TR = TR;
  global.SargamApp.YTM = YTM;
  global.SargamApp.audioEl = audioEl;
  global.SargamApp.inheritSections = inheritSections;
  global.SargamApp.detectTrackLang = detectTrackLang;

  // Also expose as individual globals for HTML onclick handlers
  global.applyPalette = applyPalette;
  global.setPalette = setPalette;
  global.randomPalette = randomPalette;
  global.renderPaletteLibrary = renderPaletteLibrary;
  global.renderTrackList = renderTrackList;
  global.drawThumb = drawThumb;
  global.makeDemoTracks = makeDemoTracks;
  global.trackDuration = trackDuration;
  global.activeTrack = activeTrack;
  global.loadPrefs = loadPrefs;
  global.savePrefs = savePrefs;
  global.currentPalette = currentPalette;
  global.getPalette = getPalette;
  global.state = state;
  global.inheritSections = inheritSections;
  global.detectTrackLang = detectTrackLang;

  if (typeof module !== 'undefined' && module.exports) module.exports = global.SargamApp;
})(typeof window !== 'undefined' ? window : globalThis);