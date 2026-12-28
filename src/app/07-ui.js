/* ═══ 07 · UI wiring: drawers, tabs, shortcuts, theme, focus, modals ═══ */
(function (global) {
  'use strict';
  // Get dependencies from SargamApp
  const SargamApp = global.SargamApp || {};
  const state = SargamApp.state;
  const audioEl = SargamApp.audioEl;
  const PALETTES = SargamApp.PALETTES;
  const DEMOS = SargamApp.DEMOS;
  const LANGS = SargamApp.LANGS;
  const IT = SargamApp.IT;
  const AU = SargamApp.AU;
  const SY = SargamApp.SY;
  const FM = SargamApp.FM;
  const SPEEDS = [1, 1.25, 1.5, 0.75];
  const MOTIFS = ['rain', 'moon', 'monsoon', 'stars', 'fields'];
  const EXPORT_BITRATES = { '1080p': 8000000, '720p': 4500000 };
  let audioCtx = null, sourceNode = null, analyser = null, freqData = null;
  let exportRenderer = null, exportCtx = null, coverCtx = null, ambientCtx = null, energyCtx = null;
  let waveSeeking = false;

  const $ = (id) => document.getElementById(id);
  const qs = (sel, root = document) => root.querySelector(sel);
  const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(sec) { sec = Math.max(0, Number(sec) || 0); const m = Math.floor(sec / 60), s = Math.floor(sec % 60); return m + ':' + pad2(s); }
  function fmtLrc(sec) { sec = Math.max(0, Number(sec) || 0); const m = Math.floor(sec / 60), s = Math.floor(sec % 60), cs = Math.floor((sec - Math.floor(sec)) * 100); return pad2(m) + ':' + pad2(s) + '.' + pad2(Math.min(99, cs)); }
  function fmtStamp(sec) { sec = Math.max(0, Number(sec) || 0); const m = Math.floor(sec / 60), s = sec % 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1); }
  function normText(s) { return String(s || '').toLowerCase().replace(/[\s\u200c\u200d.,!?;:'"“”‘’\-–—()]+/g, ' ').trim(); }
  function slugify(s) { return String(s || 'sargam').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-') || 'sargam'; }
  function hashStr(s) { let h = 2166136261; s = String(s || ''); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function raf() { return new Promise((r) => requestAnimationFrame(() => r())); }
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
  function hexToRgb(hex) { return FM.hexToRgb ? FM.hexToRgb(hex) : [0, 0, 0]; }
  function luminance(hex) { return FM.luminance ? FM.luminance(hex) : 0; }
  function colorAlpha(hex, a) { const c = hexToRgb(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + clamp(a, 0, 1) + ')'; }
  function lineLangInfo(code) { return IT.getLanguage ? IT.getLanguage(code) : null; }
  function trackDuration(t) { if (t && t.analysis && t.analysis.duration) return t.analysis.duration; if (t && t.lines && t.lines.length && t.bpm) return ((t.introBars || 4) * 4 + t.lines.length * (t.beatsPerLine || 8) + (t.outroBars || 2) * 4) * (60 / t.bpm); return t && t.duration ? t.duration : 0; }
  function activeTrack() { return state.tracks.find((t) => t.id === state.activeId) || null; }
  function currentPalette() { return SargamApp.currentPalette ? SargamApp.currentPalette() : (PALETTES.find((p) => p.id === state.paletteId) || PALETTES[0]); }
  function getPalette(id) { return PALETTES.find((p) => p.id === id) || PALETTES[0]; }
  function applyPalette(id, opts = {}) { if (SargamApp.applyPalette) SargamApp.applyPalette(id, opts); }
  function renderTrackList() { if (SargamApp.renderTrackList) SargamApp.renderTrackList(); }
  function drawThumb(cv, t) { if (SargamApp.drawThumb) SargamApp.drawThumb(cv, t); }
  function renderLyrics() { if (global.renderLyrics) global.renderLyrics(); }
  function findLineAt(t) { if (global.findLineAt) return global.findLineAt(t); }
  function setActiveLine(idx, force) { if (global.setActiveLine) global.setActiveLine(idx, force); }
  function positionLyrics(idx) { if (global.positionLyrics) global.positionLyrics(idx); }
  function updatePlayhead(time, dur) { if (global.updatePlayhead) global.updatePlayhead(time, dur); }
  function drawWave(time, dur) { if (global.drawWave) global.drawWave(time, dur); }
  function drawCover(time, dur) { if (global.drawCover) global.drawCover(time, dur); }
  function toast(html, icon = 'check', kind = '') { if (global.toast) global.toast(html, icon, kind); }
  function drawEnergyChart(time, dur) { if (global.drawEnergyChart) global.drawEnergyChart(time, dur); }
  function updateSectionNow(time) { if (global.updateSectionNow) global.updateSectionNow(time); }
  function closeDrawers() { if (global.closeDrawers) global.closeDrawers(); }
  function renderEditor(force) { if (global.renderEditor) global.renderEditor(force); }
  function renderDetectRow(det) { if (global.renderDetectRow) global.renderDetectRow(det); }
  function renderAnalysis() { if (global.renderAnalysis) global.renderAnalysis(); }
  function updateMetaForm() { if (global.updateMetaForm) global.updateMetaForm(); }
  function renderNowMeta() { if (global.renderNowMeta) global.renderNowMeta(); }
  function ensureAudioCtx() { if (global.ensureAudioCtx) return global.ensureAudioCtx(); }
  function ensureAudioGraph() { if (global.ensureAudioGraph) return global.ensureAudioGraph(); }
  function applyVolume(v, persist) { if (global.applyVolume) global.applyVolume(v, persist); }
  function totalDuration() { if (global.totalDuration) return global.totalDuration(); }
  function showEmptyStage() { if (global.showEmptyStage) global.showEmptyStage(); }
  function removeTrack(id, silent) { if (global.removeTrack) global.removeTrack(id, silent); }
  function selectTrack(id, opts) { if (global.selectTrack) return global.selectTrack(id, opts); }
  function sizeCanvas(cv, cssW, cssH, dpr) { if (global.sizeCanvas) return global.sizeCanvas(cv, cssW, cssH, dpr); }
  function confWording(c) { if (global.confWording) return global.confWording(c); }
  function drawThumbForTrack(t) { if (global.drawThumbForTrack) global.drawThumbForTrack(t); }
  function downloadBlob(blob, filename) { if (global.downloadBlob) global.downloadBlob(blob, filename); }
  function readFileText(file) { if (global.readFileText) return global.readFileText(file); }
  function importLyricsFile(file, silent) { if (global.importLyricsFile) return global.importLyricsFile(file, silent); }
  function inferSection(i, n) { if (global.inferSection) return global.inferSection(i, n); }
  function buildLinesFromParsed(parsed, track) { if (global.buildLinesFromParsed) return global.buildLinesFromParsed(parsed, track); }
  function toLRC(lines, track, includeMeta) { if (global.toLRC) return global.toLRC(lines, track, includeMeta); }
  function stripLyricMarkup(raw) { if (global.stripLyricMarkup) return global.stripLyricMarkup(raw); }
  function extractPlainEntries(raw) { if (global.extractPlainEntries) return global.extractPlainEntries(raw); }
  function autoTimeEntries(entries, track) { if (global.autoTimeEntries) return global.autoTimeEntries(entries, track); }
  function parseLyricsText(raw) { if (global.parseLyricsText) return global.parseLyricsText(raw); }
  function saveMetaFromForm() { if (global.saveMetaFromForm) global.saveMetaFromForm(); }
  function refreshAfterLyricsChange(parsedForMeta) { if (global.refreshAfterLyricsChange) global.refreshAfterLyricsChange(parsedForMeta); }
  function applyLyricsFromEditor(opts) { if (global.applyLyricsFromEditor) return global.applyLyricsFromEditor(opts); }
  function autoTimeEditor() { if (global.autoTimeEditor) global.autoTimeEditor(); }
  function stampLyricTime() { if (global.stampLyricTime) global.stampLyricTime(); }
  function saveLrcFile() { if (global.saveLrcFile) global.saveLrcFile(); }
  function parseSrtBlock(text) { if (global.parseSrtBlock) return global.parseSrtBlock(text); }
  function tsToSeconds(m, s, frac) { if (global.tsToSeconds) return global.tsToSeconds(m, s, frac); }
  function sectionFromBracket(content) { if (global.sectionFromBracket) return global.sectionFromBracket(content); }
  function findLyricsForActive(opts) { if (global.findLyricsForActive) return global.findLyricsForActive(opts); }
  function renderFindStatus() { if (global.renderFindStatus) global.renderFindStatus(); }
  function transcribeForActive(opts) { if (global.transcribeForActive) return global.transcribeForActive(opts); }
  function recordPlayed(t) { if (global.recordPlayed) global.recordPlayed(t); }
  function clearQueue() { if (global.clearQueue) global.clearQueue(); }
  function wireDiscover() { if (global.wireDiscover) global.wireDiscover(); }

  function ensureFocusOff() {
    // Topbar drawer buttons stay visible in focus mode; opening a drawer must leave focus mode first,
    // otherwise the drawer would be display:none while the scrim blocks the page.
    if (document.body.classList.contains('focus-mode') && !state.modal) toggleFocus();
  }
  function openDrawers() {
    ensureFocusOff();
    if (window.innerWidth <= 1320) { $('inspector').classList.add('is-open'); $('scrim').classList.add('is-open'); state.drawers.inspector = true; }
    if (window.innerWidth <= 900) { $('libraryPanel').classList.add('is-open'); $('scrim').classList.add('is-open'); state.drawers.library = true; }
  }
  function closeDrawers() {
    $('inspector').classList.remove('is-open'); $('libraryPanel').classList.remove('is-open'); $('scrim').classList.remove('is-open');
    state.drawers.inspector = false; state.drawers.library = false;
  }
  // Single implementation for both setTab() and toggleTab() (08-boot and imports call setTab).
  function setTab(name) {
    if (name !== 'analyze' && name !== 'lyrics' && name !== 'palette') name = 'analyze';
    state.tab = name;
    qsa('.tab-btn').forEach((b) => {
      const on = b.dataset.tab === name;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    qsa('.tab-panel').forEach((p) => {
      const on = p.id === 'tab-' + name;
      p.classList.toggle('is-active', on);
      p.hidden = !on;
    });
    if (name === 'palette') {
      state.paletteCat = 'All'; state.paletteQuery = '';
      const ps = $('paletteSearch'); if (ps && ps.value) ps.value = '';
      renderPaletteLibrary();
    }
    if (name === 'analyze') { state.lastUI.sections = 0; state.lastUI.energy = 0; drawEnergyChart(audioEl.currentTime || 0, state.duration); updateSectionNow(audioEl.currentTime || 0); }
    if (name === 'lyrics') { renderEditor(true); renderDetectRow(); }
  }
  function toggleTab(name) { setTab(name); }
  function setThemePillOpen(open) {
    const pill = $('btnTheme');
    if (pill) pill.classList.toggle('is-open', open);
    if (!open) state.paletteCat = 'All';
  }
  function openHelp() {
    if (state.run) return; // never interrupt an in-progress export
    if (state.modal === 'render') closeRender();
    state.modal = 'help';
    const m = $('helpModal');
    m.classList.add('is-open'); m.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
  }
  function closeHelp() {
    const m = $('helpModal');
    m.classList.remove('is-open'); m.setAttribute('aria-hidden', 'true');
    if (state.modal === 'help') state.modal = null;
    document.body.classList.remove('modal-open');
  }
  function toggleFocus() {
    if (state.modal) return; // never stack focus mode over an open modal
    const f = document.body.classList.toggle('focus-mode');
    const btn = $('btnFocus');
    const playBtn = $('btnPlay');
    if (f) { closeDrawers(); setThemePillOpen(false); }
    if (btn) {
      const old = btn.querySelector('svg'); if (old) old.remove();
      const ns = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      ns.setAttribute('viewBox', '0 0 24 24'); ns.innerHTML = f ? '<path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5"/>' : '<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>';
      btn.appendChild(ns);
      btn.classList.toggle('is-on', f);
      btn.setAttribute('aria-pressed', f ? 'true' : 'false');
      const label = f ? 'Exit focus mode (Esc)' : 'Focus mode (F)';
      btn.setAttribute('aria-label', f ? 'Exit focus mode' : 'Focus mode');
      btn.title = label;
    }
    if (f) { if (playBtn) playBtn.focus({ preventScroll: true }); }
    resizeVisualCanvases();
    drawCover(audioEl.currentTime || 0, state.duration);
    if (state.modal === 'render' && !state.run) drawRenderPoster();
  }
  function handleKey(e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT' || e.target.isContentEditable)) {
      if (e.key === 'Escape') { if (state.modal) { if (state.modal === 'help') closeHelp(); else if (state.modal === 'render') closeRender(); } else if (document.body.classList.contains('focus-mode')) toggleFocus(); else closeDrawers(); }
      return;
    }
    // While a render is running only Escape is honoured (it cancels the export via closeRender).
    if (state.run && e.key !== 'Escape') return;
    if (e.key === ' ') { e.preventDefault(); togglePlay(); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); if (e.shiftKey) playRelative(-1); else seek((audioEl.currentTime || 0) - 5); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); if (e.shiftKey) playRelative(1); else seek((audioEl.currentTime || 0) + 5); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); applyVolume(state.volume + 0.05); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); applyVolume(state.volume - 0.05); return; }
    if (e.key === 'm' || e.key === 'M') { toggleMute(); return; }
    if (e.key === 'f' || e.key === 'F') { toggleFocus(); return; }
    if (e.key === 'l' || e.key === 'L') { toggleTranslation(); return; }
    if (e.key === 'p' || e.key === 'P') { randomPalette(); return; }
    if (e.key === 'r' || e.key === 'R') { openRender(); return; }
    if (e.key === '?' || (e.key === '/' && e.shiftKey)) { openHelp(); return; }
    if (e.key === 'Escape') { if (state.modal === 'help') closeHelp(); else if (state.modal === 'render') closeRender(); else if (document.body.classList.contains('focus-mode')) toggleFocus(); else closeDrawers(); }
  }
  function toggleTranslation() {
    state.showTranslation = !state.showTranslation;
    document.body.classList.toggle('hide-translation', !state.showTranslation);
    const btn = $('btnTranslation');
    if (btn) { btn.classList.toggle('is-on', state.showTranslation); btn.setAttribute('aria-pressed', state.showTranslation ? 'true' : 'false'); }
    // CSS owns visibility: .lyric-line.is-active shows roman/translation, body.hide-translation hides
    // all of them (!important). Clear any stale inline display left by older builds so a line that
    // stops being active never keeps its translation stuck visible.
    qsa('#lyricsTrack .lyric-roman, #lyricsTrack .lyric-translation').forEach((el) => { el.style.display = ''; });
    if (state.modal === 'render' && !state.run) { state.exp.translate = state.showTranslation; drawRenderPoster(); syncExportUI(); }
    savePrefs();
  }

  /* ── Event wiring ── */
  function wireUI() {
    // Top bar
    $('btnLibrary')?.addEventListener('click', () => { if (window.innerWidth <= 900) { ensureFocusOff(); $('libraryPanel').classList.add('is-open'); $('scrim').classList.add('is-open'); state.drawers.library = true; } });
    $('btnInspector')?.addEventListener('click', () => { if (window.innerWidth <= 1320) { ensureFocusOff(); $('inspector').classList.add('is-open'); $('scrim').classList.add('is-open'); state.drawers.inspector = true; } });
    $('btnInspectorClose')?.addEventListener('click', closeDrawers);
    $('scrim')?.addEventListener('click', closeDrawers);
    $('btnHelp')?.addEventListener('click', openHelp);
    $('helpCloseBtn')?.addEventListener('click', closeHelp);
    $('btnFocus')?.addEventListener('click', toggleFocus);
    $('btnTranslation')?.addEventListener('click', toggleTranslation);
    $('btnRender')?.addEventListener('click', openRender);
    $('renderCloseBtn')?.addEventListener('click', closeRender);
    $('btnCancelRender')?.addEventListener('click', cancelExport);
    $('btnRenderAnother')?.addEventListener('click', renderAnother);
    $('btnDownloadAgain')?.addEventListener('click', downloadResultAgain);
    $('btnResultDone')?.addEventListener('click', closeRender);

    // Theme / palette
    $('btnTheme')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = !($('btnTheme')?.classList.contains('is-open'));
      setThemePillOpen(open);
      if (open) {
        setTab('palette');
        // At <=1320px the inspector is an off-canvas drawer: reveal it so the palette tab is visible.
        if (window.innerWidth <= 1320) {
          ensureFocusOff();
          $('inspector')?.classList.add('is-open');
          $('scrim')?.classList.add('is-open');
          state.drawers.inspector = true;
        }
      }
    });
    document.addEventListener('click', (e) => { if (!$('btnTheme')?.contains(e.target) && !e.target.closest('.tab-btn[data-tab="palette"]')) setThemePillOpen(false); });
    qsa('.filter-chip').forEach((c) => c.addEventListener('click', () => { state.filter = c.dataset.filter; renderTrackList(); savePrefs(); }));

    // Library drop
    const dz = $('dropzone');
    dz?.addEventListener('click', () => $('audioInput').click());
    dz?.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('is-drag'); });
    dz?.addEventListener('dragleave', () => dz.classList.remove('is-drag'));
    dz?.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('is-drag'); handleFiles(e.dataTransfer.files); });
    window.addEventListener('dragover', (e) => { e.preventDefault(); $('dropOverlay').classList.add('is-active'); });
    window.addEventListener('dragleave', () => $('dropOverlay').classList.remove('is-active'));
    window.addEventListener('drop', (e) => { e.preventDefault(); $('dropOverlay').classList.remove('is-active'); if (!state.exporting) handleFiles(e.dataTransfer.files); });
    $('audioInput')?.addEventListener('change', (e) => { if (e.target.files.length) handleFiles(e.target.files); e.target.value = ''; });
    $('lyricsInput')?.addEventListener('change', (e) => { if (e.target.files.length) importLyricsFile(e.target.files[0]); e.target.value = ''; });
    $('coverInput')?.addEventListener('change', (e) => { if (e.target.files.length && activeTrack()) attachCover(activeTrack(), e.target.files[0]); e.target.value = ''; });

    // Track list
    const tl = $('trackList');
    tl?.addEventListener('click', (e) => {
      const card = e.target.closest('.track-card'); if (card) { clearQueue(); selectTrack(card.dataset.id, { play: true }); }
      const rm = e.target.closest('.track-remove'); if (rm) { e.stopPropagation(); removeTrack(rm.dataset.remove); }
    });
    tl?.addEventListener('keydown', (e) => {
      const card = e.target.closest('.track-card'); if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); clearQueue(); selectTrack(card.dataset.id, { play: true }); }
    });

    // Transport
    $('btnPlay')?.addEventListener('click', togglePlay);
    $('btnPrev')?.addEventListener('click', () => playRelative(-1, { explicit: true }));
    $('btnNext')?.addEventListener('click', () => playRelative(1, { explicit: true }));
    $('btnShuffle')?.addEventListener('click', toggleShuffle);
    $('btnRepeat')?.addEventListener('click', cycleRepeat);
    $('btnSpeed')?.addEventListener('click', cycleSpeed);
    $('btnMute')?.addEventListener('click', toggleMute);
    const vol = $('volumeRange');
    vol?.addEventListener('input', () => applyVolume(vol.value));
    vol?.addEventListener('change', () => applyVolume(vol.value));

    // Scrubber
    const wrap = $('waveWrap'), wave = $('waveCanvas');
    function seekFromEvent(e) {
      if (!wrap || !wave) return;
      const r = wrap.getBoundingClientRect(), x = clamp(e.clientX - r.left, 0, r.width);
      seek((x / r.width) * totalDuration());
    }
    wrap?.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; waveSeeking = true; seekFromEvent(e); });
    window.addEventListener('pointermove', (e) => { if (!waveSeeking) return; seekFromEvent(e); const tip = $('waveTip'); if (tip) { tip.hidden = false; tip.classList.add('is-visible'); tip.textContent = fmtTime((e.clientX - wrap.getBoundingClientRect().left) / wrap.clientWidth * totalDuration()); tip.style.left = e.clientX - wrap.getBoundingClientRect().left + 'px'; } });
    window.addEventListener('pointerup', () => { if (!waveSeeking) return; waveSeeking = false; const tip = $('waveTip'); if (tip) { tip.classList.remove('is-visible'); setTimeout(() => { if (!waveSeeking) tip.hidden = true; }, 200); } });
    wave?.addEventListener('keydown', (e) => { const step = totalDuration() / 200 || 0.5; if (e.key === 'ArrowLeft') { e.preventDefault(); seek((audioEl.currentTime || 0) - step); } else if (e.key === 'ArrowRight') { e.preventDefault(); seek((audioEl.currentTime || 0) + step); } });

    // Inspector tabs
    qsa('.tab-btn').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

    // Palette grid
    const pg = $('paletteGrid');
    pg?.addEventListener('click', (e) => { const card = e.target.closest('.palette-card'); if (card) setPalette(card.dataset.id, { manual: true, toast: true }); });
    const pc = $('paletteCats');
    pc?.addEventListener('click', (e) => { const chip = e.target.closest('.cat-chip'); if (chip) { state.paletteCat = chip.dataset.cat; renderPaletteLibrary(); } });
    $('paletteSearch')?.addEventListener('input', (e) => { state.paletteQuery = e.target.value; renderPaletteLibrary(); });
    $('btnRandomPalette')?.addEventListener('click', randomPalette);

    // Lyrics editor
    $('btnStamp')?.addEventListener('click', stampLyricTime);
    $('btnApplyLyrics')?.addEventListener('click', () => applyLyricsFromEditor());
    $('btnAutoTime')?.addEventListener('click', autoTimeEditor);
    $('btnImportLyrics')?.addEventListener('click', () => $('lyricsInput').click());
    $('btnSaveLrc')?.addEventListener('click', saveLrcFile);
    $('lrcEditor')?.addEventListener('input', () => { state.editorDirty = true; });
    // Automatic lyrics finder
    $('btnFindLyrics')?.addEventListener('click', () => findLyricsForActive());
    $('btnEmptyFind')?.addEventListener('click', () => findLyricsForActive());
    $('chkAutoFind')?.addEventListener('change', (e) => {
      state.autoFindLyrics = !!e.target.checked;
      savePrefs();
      renderFindStatus();
      toast(state.autoFindLyrics
        ? 'Auto-find lyrics is <b>on</b> — new imports are looked up automatically when they arrive without lyrics.'
        : 'Auto-find lyrics is <b>off</b>. Use <b>Find lyrics</b> whenever you want a lookup.', 'sparkles');
    });
    // On-device transcription (Whisper) — buttons double as Cancel while running.
    $('btnTranscribe')?.addEventListener('click', () => transcribeForActive());
    $('btnEmptyTranscribe')?.addEventListener('click', () => transcribeForActive());
    $('selTranscribeModel')?.addEventListener('change', (e) => {
      state.transcribeModel = e.target.value === 'tiny' ? 'tiny' : 'base';
      savePrefs();
      renderFindStatus();
      toast(state.transcribeModel === 'tiny'
        ? 'Whisper <b>tiny</b> will be used next — faster, but less accurate on soft or fast singing.'
        : 'Whisper <b>base</b> will be used next — better for Tamil, Hindi and Urdu. It downloads once and stays cached in this browser.', 'mic');
    });
    $('selTranscribeLang')?.addEventListener('change', (e) => {
      const t = activeTrack();
      const v = e.target.value || null;
      state.transcribeLang = v || '';
      if (t) t.transcribeLang = v;
      savePrefs();
      renderFindStatus();
      const opt = e.target.selectedOptions && e.target.selectedOptions[0];
      toast(v
        ? 'Transcription language set to <b>' + esc(opt ? opt.textContent : v) + '</b>' + (t ? ' for this song (and remembered as your default).' : '.')
        : 'Transcription language set to <b>auto-detect</b> — Sargam guesses from the title/details only when confident.', 'mic');
    });
    $('chkAutoTranscribe')?.addEventListener('change', (e) => {
      state.autoTranscribe = !!e.target.checked;
      savePrefs();
      renderFindStatus();
      toast(state.autoTranscribe
        ? 'Auto-transcribe is <b>on</b> — imports that arrive without lyrics (and miss on LRCLIB) are transcribed on-device automatically.'
        : 'Auto-transcribe is <b>off</b>. Use <b>Transcribe</b> whenever you want Whisper to listen.', 'mic');
    });
    $('txtYtBackend')?.addEventListener('change', (e) => {
      const v = (e.target.value || '').trim().replace(/\/+$/, '');
      state.ytMusicBackend = v;
      e.target.value = v;
      savePrefs();
      renderFindStatus();
      toast(v
        ? 'YouTube Music lyrics backend set to <b>' + esc(v) + '</b> — tried after LRCLIB when you press Find lyrics.'
        : 'YouTube Music lyrics backend disabled.', 'globe');
    });
    wireDiscover();
    renderFindStatus();
    $('btnSaveMeta')?.addEventListener('click', saveMetaFromForm);
    $('metaDetails')?.addEventListener('toggle', () => { const c = $('metaDetails'); c.classList.toggle('is-open', c.open); });

    // Export settings
    qsa('#aspectSeg button').forEach((b) => b.addEventListener('click', () => { state.exp.aspect = b.dataset.aspect; syncExportUI(); drawRenderPoster(); }));
    qsa('#qualitySeg button').forEach((b) => b.addEventListener('click', () => { state.exp.quality = b.dataset.quality; syncExportUI(); }));
    qsa('#fpsSeg button').forEach((b) => b.addEventListener('click', () => { state.exp.fps = Number(b.dataset.fps); syncExportUI(); }));
    qsa('#lengthSeg button').forEach((b) => b.addEventListener('click', () => { state.exp.length = b.dataset.length; syncExportUI(); }));
    $('renderTranslate')?.addEventListener('change', (e) => { state.exp.translate = e.target.checked; drawRenderPoster(); });

    $('btnStartRender')?.addEventListener('click', startExport);

    // Keyboard
    document.addEventListener('keydown', handleKey);

    // Audio events
    audioEl.addEventListener('play', () => { updateTransportButtons(); recordPlayed(activeTrack()); });
    audioEl.addEventListener('pause', () => { updateTransportButtons(); });
    audioEl.addEventListener('ended', onTrackEnded);
    audioEl.addEventListener('timeupdate', () => {
      if (state.exporting) { renderExportFrame(audioEl.currentTime || 0, audioEl.duration || totalDuration()); return; }
      if (state.run) return;
      updatePlayhead(audioEl.currentTime || 0, audioEl.duration || totalDuration());
      drawWave(audioEl.currentTime || 0, audioEl.duration || totalDuration());
      drawCover(audioEl.currentTime || 0, audioEl.duration || totalDuration());
      if (state.tab === 'analyze') drawEnergyChart(audioEl.currentTime || 0, state.duration);
    });
    audioEl.addEventListener('error', (e) => { console.warn('Audio error', e); toast('Playback error — the file may be corrupted or unsupported.', 'alert', 'error'); });

    // Resize
    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        // Drop drawer state when growing past the breakpoint where it is off-canvas, so it does not
        // pop open unexpectedly when the window shrinks again.
        if (window.innerWidth > 1320 && (state.drawers.inspector || state.drawers.library || $('scrim')?.classList.contains('is-open'))) closeDrawers();
        else if (window.innerWidth > 900 && state.drawers.library) {
          $('libraryPanel')?.classList.remove('is-open'); state.drawers.library = false;
          if (!state.drawers.inspector) $('scrim')?.classList.remove('is-open');
        }
        resizeVisualCanvases(); drawCover(audioEl.currentTime || 0, state.duration); drawWave(audioEl.currentTime || 0, totalDuration()); if (state.modal === 'render' && !state.run) drawRenderPoster(); if (state.tab === 'analyze') drawEnergyChart(audioEl.currentTime || 0, state.duration);
      }, 60);
    });

    // Visibility
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state.run) {
        toast('Tab hidden — the render may freeze. Please keep this tab visible.', 'alert', 'error');
      }
    });
  }

  // Need to get these from other modules
  function togglePlay() { if (global.togglePlay) global.togglePlay(); }
  function playRelative(step, opts) { if (global.playRelative) return global.playRelative(step, opts); }
  function onTrackEnded() { if (global.onTrackEnded) global.onTrackEnded(); }
  function cycleRepeat() { if (global.cycleRepeat) global.cycleRepeat(); }
  function toggleShuffle() { if (global.toggleShuffle) global.toggleShuffle(); }
  function cycleSpeed() { if (global.cycleSpeed) global.cycleSpeed(); }
  function toggleMute() { if (global.toggleMute) global.toggleMute(); }
  function applyVolume(v, persist) { if (global.applyVolume) global.applyVolume(v, persist); }
  function seek(t) { if (global.seek) global.seek(t); }
  function updateTransportButtons() { if (global.updateTransportButtons) global.updateTransportButtons(); }
  function randomPalette() { if (global.randomPalette) global.randomPalette(); }
  function setPalette(id, opts) { if (global.setPalette) global.setPalette(id, opts); }
  function renderPaletteLibrary() { if (global.renderPaletteLibrary) global.renderPaletteLibrary(); }
  function savePrefs() { if (global.savePrefs) global.savePrefs(); }
  function handleFiles(files) { if (global.handleFiles) global.handleFiles(files); }
  function selectTrack(id, opts) { if (global.selectTrack) return global.selectTrack(id, opts); }
  function removeTrack(id, silent) { if (global.removeTrack) global.removeTrack(id, silent); }
  function attachCover(track, file) { if (global.attachCover) global.attachCover(track, file); }
  function importLyricsFile(file, silent) { if (global.importLyricsFile) return global.importLyricsFile(file, silent); }
  function stampLyricTime() { if (global.stampLyricTime) global.stampLyricTime(); }
  function applyLyricsFromEditor(opts) { if (global.applyLyricsFromEditor) return global.applyLyricsFromEditor(opts); }
  function autoTimeEditor() { if (global.autoTimeEditor) global.autoTimeEditor(); }
  function saveLrcFile() { if (global.saveLrcFile) global.saveLrcFile(); }
  function saveMetaFromForm() { if (global.saveMetaFromForm) global.saveMetaFromForm(); }
  function openRender() { if (global.openRender) global.openRender(); }
  function closeRender() { if (global.closeRender) global.closeRender(); }
  function cancelExport() { if (global.cancelExport) global.cancelExport(); }
  function renderAnother() { if (global.renderAnother) global.renderAnother(); }
  function downloadResultAgain() { if (global.downloadResultAgain) global.downloadResultAgain(); }
  function syncExportUI() { if (global.syncExportUI) global.syncExportUI(); }
  function drawRenderPoster() { if (global.drawRenderPoster) global.drawRenderPoster(); }
  function drawWave(time, dur) { if (global.drawWave) global.drawWave(time, dur); }
  function drawCover(time, dur) { if (global.drawCover) global.drawCover(time, dur); }
  function updatePlayhead(time, dur) { if (global.updatePlayhead) global.updatePlayhead(time, dur); }
  function drawEnergyChart(time, dur) { if (global.drawEnergyChart) global.drawEnergyChart(time, dur); }
  function updateSectionNow(time) { if (global.updateSectionNow) global.updateSectionNow(time); }
  function renderEditor(force) { if (global.renderEditor) global.renderEditor(force); }
  function renderDetectRow(det) { if (global.renderDetectRow) global.renderDetectRow(det); }
  function resizeVisualCanvases() { if (global.resizeVisualCanvases) global.resizeVisualCanvases(); }
  function totalDuration() { if (global.totalDuration) return global.totalDuration(); }
  function renderExportFrame(time, dur) { if (global.renderExportFrame) global.renderExportFrame(time, dur); }

  /* ── Exports ── */
  global.SargamApp = global.SargamApp || {};
  global.SargamApp.wireUI = wireUI;
  global.SargamApp.setTab = setTab;
  global.SargamApp.openDrawers = openDrawers;
  global.SargamApp.closeDrawers = closeDrawers;
  global.SargamApp.toggleTab = toggleTab;
  global.SargamApp.setThemePillOpen = setThemePillOpen;
  global.SargamApp.openHelp = openHelp;
  global.SargamApp.closeHelp = closeHelp;
  global.SargamApp.toggleFocus = toggleFocus;
  global.SargamApp.handleKey = handleKey;
  global.SargamApp.toggleTranslation = toggleTranslation;

  // Also expose as individual globals for HTML onclick handlers
  global.wireUI = wireUI;
  global.setTab = setTab;
  global.openDrawers = openDrawers;
  global.closeDrawers = closeDrawers;
  global.toggleTab = toggleTab;
  global.setThemePillOpen = setThemePillOpen;
  global.openHelp = openHelp;
  global.closeHelp = closeHelp;
  global.toggleFocus = toggleFocus;
  global.handleKey = handleKey;
  global.toggleTranslation = toggleTranslation;

  if (typeof module !== 'undefined' && module.exports) module.exports = global.SargamApp;
})(typeof window !== 'undefined' ? window : globalThis);