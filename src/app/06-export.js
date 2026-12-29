/* ═══ 06 · Lyric film export studio (Canvas + MediaRecorder) ═══ */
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
  let exportStarting = false, translateTouched = false;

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
  function startAudio(reason) { if (SargamApp.startAudio) return SargamApp.startAudio(reason); ensureAudioGraph(); return audioEl.play().catch(() => {}); }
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

  let recSupportCache;
  function detectRecorderSupport() {
    if (recSupportCache !== undefined) return recSupportCache;
    recSupportCache = null;
    if (typeof MediaRecorder === 'undefined') return recSupportCache;
    const cands = [
      { mime: 'video/webm;codecs=vp9,opus', ext: 'webm', label: 'WebM · VP9', base: 'video/webm' },
      { mime: 'video/webm;codecs=vp8,opus', ext: 'webm', label: 'WebM · VP8', base: 'video/webm' },
      { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4', label: 'MP4 · H.264', base: 'video/mp4' },
      { mime: 'video/mp4', ext: 'mp4', label: 'MP4', base: 'video/mp4' },
      { mime: 'video/webm', ext: 'webm', label: 'WebM', base: 'video/webm' }
    ];
    for (const c of cands) {
      try { if (MediaRecorder.isTypeSupported(c.mime)) { recSupportCache = c; return c; } } catch (e) { /* ignore */ }
    }
    return recSupportCache;
  }
  function exportDims() {
    const q = state.exp.quality, a = state.exp.aspect;
    let short = q === '1080p' ? 1080 : 720;
    if (a === '16:9') return { w: q === '1080p' ? 1920 : 1280, h: short };
    if (a === '9:16') return { w: short, h: q === '1080p' ? 1920 : 1280 };
    return { w: short, h: short };
  }
  function exportTimeInfo() {
    const dur = totalDuration() || 1;
    if (state.exp.length === 'clip15') {
      const firstStart = state.lines.length ? state.lines[0].start : 0;
      const startAt = clamp(firstStart - 1.2, 0, Math.max(0, dur - 15));
      return { startAt, target: Math.max(1, Math.min(15, dur - startAt)) };
    }
    return { startAt: 0, target: dur };
  }
  function currentFilmState(translate) {
    const t = activeTrack();
    return {
      track: t, lines: state.lines || [], palette: currentPalette(), motif: (t && t.motif) || 'rain',
      coverImage: (t && t.coverImgEl) || null, audio: state.audioFrame, duration: totalDuration() || 30,
      showTranslation: translate !== false, showRoman: translate !== false
    };
  }
  function ensureExportRenderer(w, h) {
    if (!exportRenderer) exportRenderer = new FM.FilmRenderer($('exportCanvas'));
    if (exportRenderer.W !== w || exportRenderer.H !== h || $('exportCanvas').width !== w || $('exportCanvas').height !== h) exportRenderer.resize(w, h);
    return exportRenderer;
  }
  function drawRenderPoster() {
    const t = activeTrack(), cv = $('exportCanvas');
    if (!t || !cv || state.run) return;
    const dims = exportDims();
    const r = ensureExportRenderer(dims.w, dims.h);
    const dur = totalDuration() || 30;
    const firstStart = state.lines.length ? state.lines[0].start : 2;
    let time = audioEl.currentTime || 0;
    if (!(time > 0.6 && time < dur - 0.3)) time = Math.max(0.45, Math.min(firstStart * 0.45, 2.4));
    try { r.renderFrame(time, currentFilmState(state.exp.translate)); } catch (e) { console.warn('Poster failed', e); }
  }
  function syncExportUI() {
    const e = state.exp, dims = exportDims();
    const sup = detectRecorderSupport();
    qsa('#aspectSeg button').forEach((b) => b.classList.toggle('is-active', b.dataset.aspect === e.aspect));
    qsa('#qualitySeg button').forEach((b) => b.classList.toggle('is-active', b.dataset.quality === e.quality));
    qsa('#fpsSeg button').forEach((b) => b.classList.toggle('is-active', Number(b.dataset.fps) === e.fps));
    qsa('#lengthSeg button').forEach((b) => b.classList.toggle('is-active', b.dataset.length === e.length));
    const pf = $('previewFrame'); if (pf) pf.dataset.aspect = e.aspect;
    $('renderTranslate').checked = !!e.translate;
    const dur = totalDuration() || 0;
    const ti = exportTimeInfo();
    $('fullLenBadge').textContent = fmtTime(dur) || '—';
    const cap = $('previewCaption');
    if (cap) cap.textContent = `${dims.w} × ${dims.h} · ${e.fps} fps · ${sup ? sup.label : 'Recorder unavailable'}`;
    const vBit = Math.round(EXPORT_BITRATES[e.quality] * (e.fps === 60 ? 1.35 : 1) * (e.aspect === '9:16' ? 0.92 : 1));
    const est = ((vBit + 192000) * ti.target) / 8;
    const sum = $('renderSummary');
    // Each song gets its own camera move (keyframed zoom / pan / roll) — surface which one will be rendered.
    let camStyle = '';
    try { const tr = activeTrack(); if (tr && FM.buildCameraPlan) camStyle = FM.buildCameraPlan(tr, dur || 30).style || ''; } catch (err) { camStyle = ''; }
    const camChip = camStyle ? `<span title="Per-song camera keyframes generated from tempo, sections and energy"><i></i>Camera · ${esc(camStyle)}</span>` : '';
    if (sum) sum.innerHTML = `<span><i></i><b>${dims.w}×${dims.h}</b></span><span><i></i>${e.fps} fps</span><span><i></i>${fmtTime(ti.target)} ${e.length === 'clip15' ? 'teaser' : 'film'}</span>${camChip}<span><i></i>≈ ${fmtBytes(est)}</span><span><i></i>${sup ? esc(sup.label) : 'Unsupported'}</span><span><i></i>192 kbps audio</span>`;
    const note = $('renderNote');
    if (note) note.textContent = `Real-time capture takes about ${fmtTime(ti.target)}. Keep this tab visible while the film renders.`;
    const btn = $('btnStartRender');
    if (btn) {
      if (!sup) { btn.disabled = true; btn.querySelector('span').textContent = 'Recording not supported here'; }
      else { btn.disabled = !activeTrack() || state.loading; btn.querySelector('span').textContent = 'Start render'; }
    }
    // Quality/aspect changes alter the output dimensions — keep the poster canvas in sync
    // even when the caller only re-syncs the settings UI (e.g. switching 1080p → 720p).
    const cv = $('exportCanvas');
    if (!state.run && state.modal === 'render' && cv && activeTrack() && (cv.width !== dims.w || cv.height !== dims.h)) {
      try { drawRenderPoster(); } catch (e) { /* ignore */ }
    }
  }
  function openRender() {
    if (state.exporting) return;
    const t = activeTrack();
    if (!t) { toast('Load or import a song first, then render its lyric film.', 'alert', 'error'); return; }
    if (state.loading) { toast('The song is still being analysed — one moment…'); return; }
    if (state.modal === 'help') closeHelp();
    state.modal = 'render';
    const modal = $('renderModal');
    $('renderSub').textContent = `${t.title} · ${t.artist || 'Unknown artist'}`;
    $('renderSettings').hidden = false; $('renderProgress').hidden = true; $('renderResult').hidden = true; $('renderError').hidden = true;
    $('recBadge').hidden = true;
    const vid = $('renderResultVideo'); vid.pause(); vid.hidden = true; vid.removeAttribute('src'); vid.load && vid.load();
    $('previewFrame').classList.remove('is-result');
    $('exportCanvas').style.visibility = 'visible';
    if (!translateTouched) state.exp.translate = state.showTranslation;
    syncExportUI();
    modal.classList.add('is-open'); modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    drawRenderPoster();
    setTimeout(() => { try { qs('.modal', modal).focus({ preventScroll: true }); } catch (e) {} }, 60);
    ensureAudioGraph();
  }
  function clearRenderResult() {
    if (state.renderResult) { try { URL.revokeObjectURL(state.renderResult.url); } catch (e) {} state.renderResult = null; }
    const vid = $('renderResultVideo');
    if (vid) {
      try { vid.pause(); } catch (e) {}
      vid.hidden = true;
      vid.removeAttribute('src');
      try { if (vid.load) vid.load(); } catch (e) {}
    }
    const fr = $('previewFrame'); if (fr) fr.classList.remove('is-result');
  }
  function closeRender() {
    if (state.run) cancelExport();
    const modal = $('renderModal');
    modal.classList.remove('is-open'); modal.setAttribute('aria-hidden', 'true');
    if (state.modal === 'render') state.modal = null;
    document.body.classList.remove('modal-open');
    clearRenderResult();
  }
  function renderAnother() {
    if (state.run) return;
    clearRenderResult();
    $('renderResult').hidden = true; $('renderProgress').hidden = true; $('renderError').hidden = true; $('renderSettings').hidden = false;
    $('recBadge').hidden = true; $('exportCanvas').style.visibility = 'visible';
    syncExportUI(); drawRenderPoster();
  }
  function setProgress(pct, timeInClip, target, phase) {
    const p = clamp(pct, 0, 100);
    $('progressPct').textContent = Math.round(p) + '%';
    $('progressFill').style.width = p.toFixed(1) + '%';
    $('progressTime').textContent = fmtTime(Math.min(target, timeInClip)) + ' / ' + fmtTime(target);
    $('progressPhase').textContent = phase;
    $('recTime').textContent = fmtTime(Math.min(target, timeInClip));
  }
  function showRenderError(message) {
    const el = $('renderError');
    el.innerHTML = `<b>Render couldn't start</b>${esc(message)}`;
    el.hidden = false;
    $('renderSettings').hidden = false; $('renderProgress').hidden = true; $('renderResult').hidden = true;
    $('recBadge').hidden = true; $('exportCanvas').style.visibility = 'visible';
    $('previewFrame').classList.remove('is-result');
    syncExportUI(); drawRenderPoster();
  }
  function triggerDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.rel = 'noopener'; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(() => { try { a.remove(); } catch (e) {} }, 4000);
  }
  function exportCleanupNodes(run) {
    try { const sn = activeSourceNode(); if (sn && run.dest) sn.disconnect(run.dest); } catch (e) {}
    try { if (run.videoStream) run.videoStream.getTracks().forEach((tr) => tr.stop()); } catch (e) {}
    try { if (run.dest && run.dest.stream) run.dest.stream.getTracks().forEach((tr) => tr.stop()); } catch (e) {}
    try { if (run.recorder && run.recorder.state !== 'inactive') run.recorder.stop(); } catch (e) {}
  }

  async function startExport() {
    if (state.run || exportStarting) return;
    exportStarting = true;
    try { return await startExportInner(); } finally { exportStarting = false; }
  }
  async function startExportInner() {
    if (state.run) return;
    // Stop any in-flight lyrics lookup/transcription so nothing mutates track
    // lines mid-render (their token checks also discard any late results).
    try { if (state.transcribing && SargamApp.cancelTranscribe) SargamApp.cancelTranscribe(); } catch (e) { /* ignore */ }
    try {
      if (state.finding) {
        const ft = state.tracks.find((x) => x.id === state.finding.trackId);
        if (ft) ft._findToken = (ft._findToken || 0) + 1;
        state.finding = null;
      }
    } catch (e) { /* ignore */ }
    const t = activeTrack();
    if (!t || !t.ready) { toast('Wait for the song to finish loading, then try again.', 'alert', 'error'); return; }
    const sup = detectRecorderSupport();
    const cv = $('exportCanvas');
    if (!sup || !cv || typeof cv.captureStream !== 'function') {
      showRenderError('Video recording (MediaRecorder + canvas capture) is not supported in this browser. Please use a recent Chrome or Edge on desktop for lyric film export.');
      return;
    }
    const ctx = ensureAudioCtx();
    const srcNode = activeSourceNode();
    if (!ctx || !srcNode) { showRenderError('Web Audio could not be started, so the film has no sound to record.'); return; }
    try { if (ctx.state === 'suspended') await ctx.resume(); } catch (e) {}
    const dims = exportDims(), W = dims.w, H = dims.h, fps = state.exp.fps;
    const prev = { time: audioEl.currentTime || 0, playing: !audioEl.paused, volume: state.volume, muted: state.muted };
    audioEl.pause();
    audioEl.volume = 1; audioEl.muted = false; audioEl.playbackRate = 1;
    let dest, videoStream, combined, recorder;
    try {
      dest = ctx.createMediaStreamDestination();
      srcNode.connect(dest);
      ensureExportRenderer(W, H);
      videoStream = cv.captureStream(fps);
      combined = new MediaStream([].concat(videoStream.getVideoTracks(), dest.stream.getAudioTracks()));
      const vBit = Math.round(EXPORT_BITRATES[state.exp.quality] * (fps === 60 ? 1.35 : 1) * (state.exp.aspect === '9:16' ? 0.92 : 1));
      recorder = new MediaRecorder(combined, { mimeType: sup.mime, videoBitsPerSecond: vBit, audioBitsPerSecond: 192000 });
    } catch (err) {
      console.warn('Recorder init failed', err);
      try { if (srcNode && dest) srcNode.disconnect(dest); } catch (e) {}
      try { if (videoStream) videoStream.getTracks().forEach((tr) => tr.stop()); } catch (e) {}
      try { if (dest && dest.stream) dest.stream.getTracks().forEach((tr) => tr.stop()); } catch (e) {}
      audioEl.playbackRate = SPEEDS[state.speedIdx]; audioEl.muted = state.muted; applyVolume(state.volume, false);
      showRenderError('The recorder could not be initialised (' + (err && err.message ? err.message : 'unknown error') + '). Try 720p 30 fps, or a different browser.');
      return;
    }
    const ti = exportTimeInfo();
    const run = { recorder, dest, videoStream, combined, sup, W, H, fps, startAt: ti.startAt, target: ti.target, chunks: [], cancelled: false, finalized: false, stopRequested: false, started: false, startedAt: 0, prev, stopTimer: null, lastUi: 0, failReason: '', drawErr: false };
    state.run = run; state.exporting = true;
    recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size) run.chunks.push(ev.data); };
    recorder.onerror = (ev) => { console.warn('MediaRecorder error', ev); run.failReason = 'The recorder stopped unexpectedly.'; abortRun(run); };
    recorder.onstop = () => { if (!run.cancelled && !run.failReason) finalizeRun(run); else finalizeRun(run); };
    $('renderSettings').hidden = true; $('renderResult').hidden = true; $('renderError').hidden = true; $('renderProgress').hidden = false;
    $('renderResultVideo').hidden = true; $('previewFrame').classList.remove('is-result');
    $('exportCanvas').style.visibility = 'visible';
    $('recBadge').hidden = false;
    setProgress(0, 0, run.target, 'Warming up the projector…');
    try {
      try { audioEl.currentTime = run.startAt; } catch (e) {}
      await new Promise((res) => {
        if (Math.abs((audioEl.currentTime || 0) - run.startAt) < 0.06) return res();
        const done = () => { audioEl.removeEventListener('seeked', done); res(); };
        audioEl.addEventListener('seeked', done); setTimeout(done, 600);
      });
      if (run.finalized || run.cancelled) { if (!run.finalized) finalizeRun(run); return; }
      recorder.start(400);
      run.started = true;
      run.startedAt = performance.now();
      ensureAudioGraph();
      await audioEl.play();
      if (run.finalized || run.cancelled || state.run !== run) return;
      run.stopTimer = setTimeout(() => { if (state.run === run && !run.finalized) requestStop(run); }, (run.target * 1.4 + 7) * 1000);
    } catch (err) {
      if (run.cancelled) { if (!run.finalized) finalizeRun(run); return; }
      console.warn('Render start failed', err);
      run.failReason = 'Playback could not start (' + (err && err.message ? err.message : 'blocked') + ').';
      abortRun(run);
    }
  }
  function requestStop(run) {
    if (!run || run.stopRequested || run.finalized) return;
    run.stopRequested = true;
    if (run.stopTimer) clearTimeout(run.stopTimer);
    try {
      if (run.recorder && run.recorder.state !== 'inactive') run.recorder.stop();
      else finalizeRun(run);
    } catch (e) { finalizeRun(run); }
  }
  function abortRun(run) {
    if (!run || run.finalized) return;
    if (run.stopTimer) clearTimeout(run.stopTimer);
    try { if (run.recorder && run.recorder.state !== 'inactive') { run.stopRequested = true; run.recorder.onstop = () => finalizeRun(run); run.recorder.stop(); return; } } catch (e) {}
    finalizeRun(run);
  }
  function cancelExport() {
    const run = state.run;
    if (!run || run.finalized) return;
    run.cancelled = true;
    requestStop(run);
  }
  function restoreAfterExport(run) {
    audioEl.pause();
    audioEl.playbackRate = SPEEDS[state.speedIdx];
    state.muted = run.prev.muted; audioEl.muted = state.muted;
    document.body.classList.toggle('is-muted', state.muted);
    applyVolume(run.prev.volume, false);
    try { audioEl.currentTime = run.cancelled ? run.prev.time : 0; } catch (e) {}
  }
  function finalizeRun(run) {
    if (!run || run.finalized) return;
    run.finalized = true;
    if (run.stopTimer) clearTimeout(run.stopTimer);
    exportCleanupNodes(run);
    if (state.run === run) { state.run = null; state.exporting = false; }
    restoreAfterExport(run);
    $('recBadge').hidden = true;
    $('renderProgress').hidden = true;
    state.lastUI.active = -2; state.lastUI.cover = 0; state.lastUI.wave = 0;
    if (run.cancelled) {
      $('renderSettings').hidden = false; $('renderResult').hidden = true; $('renderError').hidden = true;
      $('exportCanvas').style.visibility = 'visible'; $('previewFrame').classList.remove('is-result');
      syncExportUI(); drawRenderPoster();
      toast('Render cancelled — back to the music', 'check');
      if (run.prev.playing) startAudio('auto');
      return;
    }
    if (run.failReason) {
      $('renderError').hidden = false;
      $('renderError').innerHTML = `<b>Render interrupted</b>${esc(run.failReason)} Keep this tab visible and try again.`;
      $('renderSettings').hidden = false; $('renderResult').hidden = true;
      $('exportCanvas').style.visibility = 'visible'; $('previewFrame').classList.remove('is-result');
      syncExportUI(); drawRenderPoster();
      return;
    }
    if (!run.chunks.length) {
      $('renderError').hidden = false;
      $('renderError').innerHTML = '<b>Nothing was recorded</b>The browser returned an empty video. Try another format or a shorter teaser.';
      $('renderSettings').hidden = false; $('renderResult').hidden = true;
      syncExportUI(); drawRenderPoster();
      return;
    }
    const blob = new Blob(run.chunks, { type: run.sup.base });
    if (blob.size < 1500) {
      $('renderError').hidden = false;
      $('renderError').innerHTML = '<b>The recording came out empty</b>Try a different quality or allow the song to play for a few seconds before rendering.';
      $('renderSettings').hidden = false; $('renderResult').hidden = true;
      syncExportUI(); drawRenderPoster();
      return;
    }
    const t = activeTrack();
    const filename = `${slugify(t ? t.title : 'sargam')}-lyric-video-${state.exp.aspect.replace(':', 'x')}.${run.sup.ext}`;
    const url = URL.createObjectURL(blob);
    if (state.renderResult) { try { URL.revokeObjectURL(state.renderResult.url); } catch (e) {} }
    state.renderResult = { blob, url, filename };
    triggerDownload(url, filename);
    // result view
    $('renderResultVideo').src = url;
    $('renderResultVideo').hidden = false;
    $('previewFrame').classList.add('is-result');
    $('renderResult').hidden = false;
    $('renderSettings').hidden = true; $('renderProgress').hidden = true; $('renderError').hidden = true;
    $('resultFileName').textContent = filename;
    $('resultFileMeta').textContent = `${run.W} × ${run.H} · ${fmtTime(run.target)} · ${run.fps} fps · ${fmtBytes(blob.size)} · ${run.sup.label.replace(' · ', ' ')}`;
    toast(`<b>Your lyric film is ready</b> — ${esc(filename)}`, 'film');
  }
  function downloadResultAgain() {
    const r = state.renderResult;
    if (!r) return;
    triggerDownload(r.url, r.filename);
    toast('Downloading <b>' + esc(r.filename) + '</b> again', 'film');
  }

  /* Called every animation frame from the main tick while a render is active */
  function renderExportFrame(time, dur) {
    const run = state.run;
    if (!run || !run.started || run.finalized) return;
    if (run.cancelled) return;
    if (!run.startedAt) return;
    const t = clamp(time, 0, Math.max(0.01, dur - 0.02));
    if (exportRenderer) {
      try { exportRenderer.renderFrame(t, currentFilmState(state.exp.translate)); } catch (e) { if (!run.drawErr) { console.warn('Frame draw failed', e); run.drawErr = true; } }
    }
    const inClip = clamp(time - run.startAt, 0, run.target);
    const now = performance.now();
    if (now - run.lastUi > 90) {
      run.lastUi = now;
      const pct = clamp(inClip / Math.max(0.01, run.target), 0, 1) * 100;
      const phase = pct < 6 ? 'Rolling cameras…' : pct < 88 ? 'Painting frames & mixing audio…' : 'Finalising your film…';
      setProgress(pct, inClip, run.target, phase);
    }
    if (time >= run.startAt + run.target - 0.05 || audioEl.ended) {
      setProgress(100, run.target, run.target, 'Sealing the reel…');
      requestStop(run);
    }
  }
  function fmtBytes(n) {
    if (!n) return '0 MB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    return Math.max(1, Math.round(n / 1024)) + ' KB';
  }
  function closeHelp() { if (global.closeHelp) global.closeHelp(); }
  function setTab(name) { if (global.setTab) global.setTab(name); }
  // The single MediaElementSource lives in 02-player; fetch it through the accessor.
  function activeSourceNode() {
    const app = global.SargamApp;
    return (app && typeof app.getSourceNode === 'function' && app.getSourceNode()) || sourceNode;
  }

  /* ── Export studio wiring owned by this module ── */
  // Remember an explicit studio choice so reopening the modal keeps it (the global
  // translation toggle only seeds the checkbox until the user touches it here).
  function onTranslateChange(e) {
    translateTouched = true;
    state.exp.translate = !!(e && e.target && e.target.checked);
    drawRenderPoster();
  }
  const translateInput = $('renderTranslate');
  if (translateInput) translateInput.addEventListener('change', onTranslateChange);

  // While the studio is open (or a capture is winding down) keep global playback
  // shortcuts (Space, arrows, R/M/F/L/P) from reaching the app behind the modal.
  function guardStudioKeys(e) {
    if (state.modal !== 'render' && !state.exporting) return;
    if (!e || e.key === 'Escape' || e.key === 'Tab') return;
    e.stopPropagation();
  }
  document.addEventListener('keydown', guardStudioKeys, true);

  /* ── Exports ── */
  global.SargamApp = global.SargamApp || {};
  global.SargamApp.detectRecorderSupport = detectRecorderSupport;
  global.SargamApp.exportDims = exportDims;
  global.SargamApp.exportTimeInfo = exportTimeInfo;
  global.SargamApp.currentFilmState = currentFilmState;
  global.SargamApp.ensureExportRenderer = ensureExportRenderer;
  global.SargamApp.drawRenderPoster = drawRenderPoster;
  global.SargamApp.syncExportUI = syncExportUI;
  global.SargamApp.openRender = openRender;
  global.SargamApp.closeRender = closeRender;
  global.SargamApp.renderAnother = renderAnother;
  global.SargamApp.setProgress = setProgress;
  global.SargamApp.showRenderError = showRenderError;
  global.SargamApp.triggerDownload = triggerDownload;
  global.SargamApp.exportCleanupNodes = exportCleanupNodes;
  global.SargamApp.startExport = startExport;
  global.SargamApp.clearRenderResult = clearRenderResult;
  global.SargamApp.requestStop = requestStop;
  global.SargamApp.abortRun = abortRun;
  global.SargamApp.cancelExport = cancelExport;
  global.SargamApp.restoreAfterExport = restoreAfterExport;
  global.SargamApp.finalizeRun = finalizeRun;
  global.SargamApp.downloadResultAgain = downloadResultAgain;
  global.SargamApp.renderExportFrame = renderExportFrame;

  // Also expose as individual globals for HTML onclick handlers
  global.detectRecorderSupport = detectRecorderSupport;
  global.exportDims = exportDims;
  global.exportTimeInfo = exportTimeInfo;
  global.currentFilmState = currentFilmState;
  global.ensureExportRenderer = ensureExportRenderer;
  global.drawRenderPoster = drawRenderPoster;
  global.syncExportUI = syncExportUI;
  global.openRender = openRender;
  global.closeRender = closeRender;
  global.renderAnother = renderAnother;
  global.setProgress = setProgress;
  global.showRenderError = showRenderError;
  global.triggerDownload = triggerDownload;
  global.exportCleanupNodes = exportCleanupNodes;
  global.startExport = startExport;
  global.clearRenderResult = clearRenderResult;
  global.requestStop = requestStop;
  global.abortRun = abortRun;
  global.cancelExport = cancelExport;
  global.restoreAfterExport = restoreAfterExport;
  global.finalizeRun = finalizeRun;
  global.downloadResultAgain = downloadResultAgain;
  global.renderExportFrame = renderExportFrame;

  if (typeof module !== 'undefined' && module.exports) module.exports = global.SargamApp;
})(typeof window !== 'undefined' ? window : globalThis);