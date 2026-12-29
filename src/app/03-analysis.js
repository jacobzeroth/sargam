/* ═══ 03 · Track loading, now-playing chrome, analysis & language UI ═══ */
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
  function raf() { return new Promise((r) => { let done = false; const fin = () => { if (done) return; done = true; r(); }; try { requestAnimationFrame(fin); } catch (e) {} setTimeout(fin, 70); }); }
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
  function startAudio(reason) {
    if (SargamApp.startAudio) return SargamApp.startAudio(reason);
    ensureAudioGraph();
    return audioEl.play().catch(() => {});
  }
  function applyVolume(v, persist) { if (global.applyVolume) global.applyVolume(v, persist); }
  function totalDuration() { if (global.totalDuration) return global.totalDuration(); }
  function showEmptyStage() { if (global.showEmptyStage) global.showEmptyStage(); }
  function removeTrack(id, silent) { if (global.removeTrack) global.removeTrack(id, silent); }
  function selectTrack(id, opts) { if (global.selectTrack) return global.selectTrack(id, opts); }
  function sizeCanvas(cv, cssW, cssH, dpr) { if (global.sizeCanvas) return global.sizeCanvas(cv, cssW, cssH, dpr); }
  function confWording(c) { if (global.confWording) return global.confWording(c); }

  function showLoading(on, text, sub) {
    const el = $('stageLoading');
    if (!el) return;
    el.hidden = !on;
    state.loading = !!on;
    if (on) {
      if (text) $('stageLoadingText').textContent = text;
      const sm = qs('small', el);
      if (sm && sub) sm.textContent = sub;
    }
  }
  function waitForAudioReady(timeout = 5000) {
    return new Promise((resolve) => {
      if (audioEl.readyState >= 1) return resolve();
      let done = false;
      const finish = () => { if (done) return; done = true; audioEl.removeEventListener('loadedmetadata', finish); audioEl.removeEventListener('canplay', finish); audioEl.removeEventListener('error', finish); resolve(); };
      audioEl.addEventListener('loadedmetadata', finish, { once: true });
      audioEl.addEventListener('canplay', finish, { once: true });
      audioEl.addEventListener('error', finish, { once: true });
      setTimeout(finish, timeout);
    });
  }
  async function decodeUploadedTrack(track) {
    const ctx = ensureAudioCtx();
    if (!ctx) throw new Error('Web Audio is not available in this browser.');
    let buf;
    if (track.file) {
      buf = await track.file.arrayBuffer();
    } else if (track.audioUrl) {
      // Streamed tracks (YouTube Music via the backend /audio proxy): fetch
      // the audio for analysis. The proxy serves CORS + Range, so this and
      // the WebAudio playback graph both work on the remote URL.
      const res = await fetch(track.audioUrl);
      if (!res.ok) throw new Error('Could not load audio (HTTP ' + res.status + ')');
      buf = await res.arrayBuffer();
    } else {
      throw new Error('No audio source for this track.');
    }
    return await new Promise((resolve, reject) => {
      const p = ctx.decodeAudioData(buf, resolve, reject);
      if (p && p.then) p.then(resolve).catch(reject);
    });
  }

  async function selectTrack(id, opts = {}) {
    const track = state.tracks.find((t) => t.id === id);
    if (!track) return;
    if (state.exporting) { toast('A render is in progress — cancel it before switching songs', 'alert', 'error'); return; }
    if (state.activeId === id && track.ready) {
      if (opts.play && audioEl.paused) startAudio('select');
      if (window.innerWidth <= 1320) closeDrawers();
      return;
    }
    const token = ++state.loadingToken;
    audioEl.pause();
    state.activeId = id;
    if (!state.manualPalette && track.isDemo && track.paletteId) applyPalette(track.paletteId, { persist: false });
    state.lines = track.lines || [];
    state.analysis = track.analysis || null;
    state.langInfo = track.langInfo || null;
    state.duration = trackDuration(track);
    state.editorDirty = false;
    state.lastUI.active = -2; state.lastUI.wave = 0; state.lastUI.energy = 0; state.lastUI.cover = 0; state.lastUI.sections = 0;
    renderTrackList();
    renderNowMeta();
    renderLyrics();
    renderEditor(true);
    renderDetectRow();
    renderAnalysis();
    updateMetaForm();
    if (window.innerWidth <= 1320) closeDrawers();

    if (track.ready && track.audioUrl) {
      // Cached fast path: also runs when this click supersedes an in-flight load for another
      // track. The stale load bails out on its token check without touching the overlay, so
      // this path must clear the loading state it inherited.
      if (audioEl.dataset.trackId !== id) {
        audioEl.src = track.audioUrl; audioEl.dataset.trackId = id; audioEl.load();
        await waitForAudioReady(3000);
        if (token !== state.loadingToken) return;
      } else if (audioEl.currentTime > 1) { try { audioEl.currentTime = 0; } catch (e) {} }
      if (token !== state.loadingToken) return;
      if (state.loading) showLoading(false);
      audioEl.playbackRate = SPEEDS[state.speedIdx]; applyVolume(state.volume, false); audioEl.muted = state.muted;
      state.duration = trackDuration(track);
      renderAnalysis(); drawWave(0, state.duration); drawCover(0, state.duration);
      if (opts.play) startAudio('select');
      return;
    }

    if (track.source === 'ytmusic' && track.audioUrl && !track.ready) {
      // Streamed tracks: start playback immediately and analyse in the
      // background — fetching + decoding a whole remote file before the
      // first note would make Play feel broken (tens of seconds).
      audioEl.src = track.audioUrl; audioEl.dataset.trackId = id; audioEl.load();
      state.duration = trackDuration(track);
      if (opts.play) startAudio('select');
      async function runBgAnalysis() {
        try {
          const buf = await decodeUploadedTrack(track);
          const an = AU.analyzeBuffer(buf);
          track.analysis = an;
          track.duration = (an && an.duration) || track.duration;
          track.ready = true;
          if (state.activeId === id) {
            state.analysis = an;
            state.duration = track.duration;
            renderAnalysis(); drawWave(audioEl.currentTime || 0, state.duration); drawCover(audioEl.currentTime || 0, state.duration);
          }
          renderTrackList();
        } catch (e) {
          console.warn('Background analysis failed', e);
          track.ready = true; // playback continues; analysis simply stays empty
        }
        // Playback started before analysis finished, so the usual
        // post-select lyrics lookup may have been skipped — run it now.
        if (global.maybeFindLyrics) { try { global.maybeFindLyrics(track); } catch (e) { /* ignore */ } }
      }
      runBgAnalysis();
      return;
    }
    showLoading(true, track.isDemo ? `Composing “${track.title}”…` : `Listening to “${track.title}”…`, track.isDemo ? 'Synthesising original audio & listening for tempo, key and mood' : 'Decoding audio on-device & measuring tempo, key and mood');
    await raf(); await sleep(40);
    try {
      if (track.isDemo) {
        await raf();
        const pcm = SY.renderPCM({
          id: track.id, bpm: track.bpm, rootPc: track.rootPc, mode: track.mode,
          introBars: track.introBars, beatsPerLine: track.beatsPerLine, outroBars: track.outroBars,
          lines: track.lines, lang: track.lang, title: track.title, artist: track.artist
        }, { sampleRate: 44100 });
        if (token !== state.loadingToken) { // still cache for later
          finishDemoAudio(track, pcm);
          return;
        }
        finishDemoAudio(track, pcm);
      } else {
        const buf = await decodeUploadedTrack(track);
        const an = AU.analyzeBuffer(buf);
        if (token !== state.loadingToken) { track.analysis = an; track.duration = an && an.duration || track.duration; track.ready = true; return; }
        track.analysis = an;
        track.duration = an && an.duration || track.duration;
        if (track._plainSource) {
          const parsed = parseLyricsText(track._plainSource);
          track.lines = buildLinesFromParsed(parsed, track);
          track.langInfo = detectTrackLang(track, track.langOverride || null);
          track.lang = track.langInfo.code; track.langName = track.langInfo.name; track.nativeName = track.langInfo.native;
        }
      }
      if (token !== state.loadingToken) return;
      state.analysis = track.analysis;
      state.duration = (track.analysis && track.analysis.duration) || trackDuration(track);
      audioEl.src = track.audioUrl; audioEl.dataset.trackId = track.id; audioEl.load();
      await waitForAudioReady(5000);
      if (token !== state.loadingToken) return;
      audioEl.playbackRate = SPEEDS[state.speedIdx]; applyVolume(state.volume, false); audioEl.muted = state.muted;
      track.ready = true;
      showLoading(false);
      renderTrackList();
      renderNowMeta();
      renderLyrics();
      renderEditor(true);
      renderDetectRow();
      renderAnalysis();
      updateMetaForm();
      try { audioEl.currentTime = 0; } catch (e) {}
      drawWave(0, state.duration); drawCover(0, state.duration);
      if (opts.play) startAudio('select');
    } catch (err) {
      console.warn('Track load failed', err);
      if (token !== state.loadingToken) {
        // Superseded by a newer selection: don't leave a broken import sitting in the library.
        if (!track.isDemo && !track.ready && state.activeId !== track.id) { try { removeTrack(track.id, true); } catch (e) { /* ignore */ } }
        return;
      }
      showLoading(false);
      toast(`<b>Couldn't load that track.</b> ${esc(err && err.message ? err.message : 'Try another audio file.')}`, 'alert', 'error');
      if (!track.isDemo) { removeTrack(track.id, true); }
      renderAnalysis();
    }
  }
  function finishDemoAudio(track, pcm) {
    const bytes = SY.wavBytes(pcm.left, pcm.right, pcm.sampleRate);
    const blob = new Blob([bytes], { type: 'audio/wav' });
    track.audioUrl = URL.createObjectURL(blob);
    track.audioBytes = bytes.length;
    track.analysis = AU.analyzeBuffer({
      sampleRate: pcm.sampleRate, numberOfChannels: 2, length: pcm.left.length, duration: pcm.duration,
      getChannelData(ch) { return ch === 1 ? pcm.right : pcm.left; }
    });
    track.ready = true;
    track.duration = pcm.duration;
  }

  function renderNowMeta() {
    const t = activeTrack();
    if (!t) return;
    const li = lineLangInfo(t.lang) || {};
    const nativeTitle = t.titleNative && t.titleNative !== t.title && t.lang !== 'en';
    const titleEl = $('nowTitle');
    titleEl.textContent = nativeTitle ? t.titleNative : t.title;
    titleEl.title = t.titleNative && nativeTitle ? t.title + ' · ' + t.titleNative : t.title;
    titleEl.classList.toggle('native', !!nativeTitle);
    titleEl.dir = li.direction === 'rtl' ? 'rtl' : 'ltr';
    titleEl.style.setProperty('--title-font', FM.stackFor ? FM.stackFor(t.lang) : 'inherit');
    $('nowArtist').innerHTML = `${esc(t.artist || 'Unknown artist')} <span>·</span> ${esc(t.album || 'Single')}`;
    $('nowLangBadge').textContent = String(t.lang || 'EN').toUpperCase();
    $('stageMood').textContent = t.moodLine || (t.analysis && t.analysis.moodNote) || [t.mood, t.genre].filter(Boolean).join(' · ') || 'Now playing';
    $('renderSub').textContent = `${t.title} · ${t.artist || 'Unknown artist'}`;
    $('coverCaption').textContent = t.isDemo ? 'Live visualiser · ' + (t.genre || 'Original') : 'Live visualiser';
    $('coverBadge').textContent = 'LIVE';
    document.title = `${t.title} — Sargam Lyric Film Studio`;
  }

  /* ── Analysis panel ── */
  function analysisSkeleton() {
    return `<div class="analysis-skeleton"><div class="skel hero"></div><div class="skel grid"></div><div class="skel big"></div><div class="skel grid"></div></div>`;
  }
  function renderAnalysis() {
    const host = $('analysisContent');
    if (!host) return;
    const t = activeTrack();
    if (!t) { host.innerHTML = `<div class="analysis-error">No song selected yet.</div>`; return; }
    if (state.loading || !state.analysis) { host.innerHTML = analysisSkeleton(); return; }
    const a = state.analysis, p = currentPalette();
    const energy = clamp(Number(a.energy) || 0, 0, 100);
    const C = 2 * Math.PI * 30, off = C * (1 - energy / 100);
    const bpm = Math.round(Number(a.bpm) || 0);
    const bpmConf = clamp(Number(a.bpmConfidence) || 0, 0, 1);
    const keyConf = clamp(Number(a.keyConfidence) || 0, 0, 1);
    const keyFit = clamp(Number(a.stats && a.stats.keyCorrelation) || 0, 0, 1);
    const keyName = String(a.key || '—').replace(/^A#/, 'Bb').replace(/^D#/, 'Eb').replace(/^G#/, 'Ab').replace(/^C#/, 'Db');
    const loud = Number.isFinite(a.loudnessDb) ? a.loudnessDb : -60;
    const peak = Number.isFinite(a.peakDb) ? a.peakDb : -60;
    const dyn = clamp(Number(a.dynamicRangeDb) || 0, 0, 60);
    const det = state.langInfo || (IT.detectLanguage ? IT.detectLanguage((t.lines || []).map((l) => l.text).join('\n')) : null) || { code: t.lang, name: t.langName || 'English', native: t.nativeName || 'English', script: 'Latin', direction: 'ltr', scores: [], confidence: 0 };
    const scores = (det.scores || []).filter((s) => s && s.share > 0.02).slice(0, 4);
    const langMeta = lineLangInfo(det.code) || {};
    const rtl = (det.direction || langMeta.direction) === 'rtl';
    const wordCount = det.wordCount != null ? det.wordCount : (t.lines || []).reduce((n, l) => n + String(l.text || '').trim().split(/\s+/).filter(Boolean).length, 0);
    const lineCount = (t.lines || []).length;
    const uniqueWords = det.uniqueWords != null ? det.uniqueWords : new Set((t.lines || []).flatMap((l) => String(l.text || '').toLowerCase().split(/\s+/).filter(Boolean))).size;
    const conf = Math.round(clamp(Number(confWording(det.confidence)) || 0, 0, 1) * 100);
    const secs = Array.isArray(a.sections) ? a.sections : [];
    const secChips = secs.map((s, i) => `<button class="section-chip" type="button" data-start="${s.start}" data-sec="${i}" title="Jump to ${esc(s.label)} · energy ${Math.round(s.energy || 0)}"><i></i>${esc(s.label)} <small>${fmtTime(s.start)}</small></button>`).join('');
    const bars = scores.length > 1 ? `<div class="dna-bars">${scores.map((s) => `<div class="dna-bar"><span class="dna-bar-name">${esc(s.name)}${s.native && s.native !== s.name ? ' · ' + esc(s.native) : ''}</span><span class="dna-bar-track"><i style="width:${Math.round(clamp(s.share, 0, 1) * 100)}%"></i></span><span class="dna-bar-val">${Math.round(clamp(s.share, 0, 1) * 100)}%</span></div>`).join('')}</div>` : '';
    host.innerHTML = `
      <div class="mood-hero">
        <div class="mood-info">
          <div class="mood-label"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2"><use href="#i-sparkles"/></svg> Detected mood</div>
          <p class="mood-word">${esc(a.mood || 'Dreamy')}</p>
          <p class="mood-note">${esc(a.moodNote || t.moodLine || 'A measured blend of tempo, key and loudness')}</p>
        </div>
        <div class="energy-ring" title="Perceived energy ${Math.round(energy)} / 100">
          <svg viewBox="0 0 74 74"><circle class="ring-bg" cx="37" cy="37" r="30"/><circle class="ring-fg" cx="37" cy="37" r="30" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"/></svg>
          <div class="energy-ring-label"><b>${Math.round(energy)}</b><small>Energy</small></div>
        </div>
      </div>
      <div class="metric-grid">
        <div class="metric-card"><div class="metric-top"><span class="metric-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><use href="#i-activity"/></svg></span><span class="metric-label">Tempo</span></div><div class="metric-value">${bpm || '—'}<small>BPM</small></div><div class="metric-sub">${Math.round(bpmConf * 100)}% beat confidence</div><div class="metric-bar"><i style="width:${Math.round(bpmConf * 100)}%"></i></div></div>
        <div class="metric-card"><div class="metric-top"><span class="metric-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><use href="#i-mic"/></svg></span><span class="metric-label">Key</span></div><div class="metric-value" style="font-size:20px">${esc(keyName)}</div><div class="metric-sub key-src" style="white-space:normal;overflow:visible;text-overflow:clip;line-height:1.3" title="Krumhansl profile fit ${Math.round(keyFit * 100)}% · margin confidence ${Math.round(keyConf * 100)}% · Camelot ${esc(a.keyCamelot || '—')}">${a.keyCamelot ? '<span style="white-space:nowrap">Camelot ' + esc(a.keyCamelot) + ' ·</span> <span style="white-space:nowrap">' + Math.round(keyFit * 100) + '% match</span>' : Math.round(keyFit * 100) + '% match'}</div><div class="metric-bar"><i style="width:${Math.round(keyFit * 100)}%"></i></div></div>
        <div class="metric-card"><div class="metric-top"><span class="metric-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><use href="#i-volume"/></svg></span><span class="metric-label">Loudness</span></div><div class="metric-value">${loud.toFixed(1)}<small>dB RMS</small></div><div class="metric-sub">Peak ${peak.toFixed(1)} dBFS</div><div class="metric-bar"><i style="width:${Math.round(clamp((loud + 36) / 30, 0, 1) * 100)}%"></i></div></div>
        <div class="metric-card"><div class="metric-top"><span class="metric-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><use href="#i-wave"/></svg></span><span class="metric-label">Dynamics</span></div><div class="metric-value">${dyn.toFixed(1)}<small>dB range</small></div><div class="metric-sub">${dyn > 8 ? 'Lush, breathing mix' : dyn > 4 ? 'Balanced movement' : 'Dense, steady mix'}</div><div class="metric-bar"><i style="width:${Math.round(clamp(dyn / 20, 0, 1) * 100)}%"></i></div></div>
      </div>
      <div class="card">
        <div class="card-head"><h3 class="card-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><use href="#i-activity"/></svg>Energy flow</h3><span class="card-aside">tap to seek</span></div>
        <div class="energy-chart-wrap"><canvas id="energyCanvas" tabindex="0" aria-label="Energy over time — tap or drag to seek"></canvas></div>
        <div class="energy-legend"><span><i style="background:var(--accent)"></i>Full mix</span><span><i style="background:var(--accent2)"></i>Bass</span><span><i style="background:rgba(var(--ink-rgb),.35)"></i>Structure</span></div>
        <div class="section-chips">${secChips || '<span class="detect-hint">No sections detected for this clip.</span>'}</div>
      </div>
      <div class="dna-card">
        <div class="dna-head">
          <div class="dna-title">
            <p class="dna-name">${esc(det.name || 'English')}${det.native && det.native !== det.name ? `<span class="dna-native" dir="${rtl ? 'rtl' : 'ltr'}" style="--dna-font:${esc(FM.stackFor ? FM.stackFor(det.code) : 'inherit')}">${esc(det.native)}</span>` : ''}</p>
            <p class="dna-meta">${esc(det.script || 'Latin')} script${det.family ? ' · ' + esc(det.family) : ''} · ${conf}% confident${lineCount ? '' : ' · add lyrics for more'}</p>
          </div>
          <div class="dna-badges">
            <span class="dna-badge ${rtl ? 'rtl' : ''}">${rtl ? 'RTL · right to left' : 'LTR · left to right'}</span>
            ${det.romanized ? '<span class="dna-badge soft">Romanized</span>' : ''}
            ${det.isMixed ? '<span class="dna-badge soft">Mixed language</span>' : ''}
            ${det.overridden ? '<span class="dna-badge soft">Manual override</span>' : ''}
          </div>
        </div>
        ${bars}
        <div class="dna-stats">
          <div class="dna-stat"><b>${wordCount}</b><small>Words</small></div>
          <div class="dna-stat"><b>${lineCount}</b><small>Lines</small></div>
          <div class="dna-stat"><b>${uniqueWords}</b><small>Unique</small></div>
        </div>
      </div>
      <p class="analysis-foot"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><use href="#i-lock"/></svg><span>Measured locally from the waveform — tempo, key, sections, mood and language never leave your browser.</span></p>`;
    wireAnalysisEvents(host);
    state.lastUI.energy = 0; state.lastUI.sections = 0;
    drawEnergyChart(audioEl.currentTime || 0, state.duration || a.duration || 1);
    updateSectionNow(audioEl.currentTime || 0);
  }
  function confWording(c) { return typeof c === 'number' && isFinite(c) ? c : 0; }

  // "Tap to seek": section chips + the energy chart seek the playhead (delegated once per host).
  function wireAnalysisEvents(host) {
    if (!host || host.dataset.wired === '1') return;
    host.dataset.wired = '1';
    const canSeek = () => !state.exporting && !state.loading && !!activeTrack() && !!totalDuration();
    const doSeek = (t) => {
      if (!canSeek()) return false;
      const dur = totalDuration();
      const at = clamp(Number(t) || 0, 0, Math.max(0, dur - 0.03));
      if (SargamApp.seek) SargamApp.seek(at);
      state.lastUI.energy = 0; state.lastUI.sections = -2;
      updateSectionNow(at);
      return true;
    };
    host.addEventListener('click', (e) => {
      const chip = e.target && e.target.closest ? e.target.closest('.section-chip') : null;
      if (!chip) return;
      doSeek((Number(chip.dataset.start) || 0) + 0.01);
    });
    let chartDrag = false;
    const chartSeek = (e) => {
      const cv = $('energyCanvas');
      if (!cv || !e) return;
      const r = cv.getBoundingClientRect();
      const x = clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
      const dur = totalDuration() || (state.analysis && state.analysis.duration) || 0;
      if (dur > 0) doSeek(x * dur);
    };
    host.addEventListener('pointerdown', (e) => {
      const cv = e.target && e.target.closest ? e.target.closest('#energyCanvas') : null;
      if (!cv || (e.pointerType === 'mouse' && e.button !== 0)) return;
      chartDrag = true;
      try { cv.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      chartSeek(e);
    });
    host.addEventListener('pointermove', (e) => { if (chartDrag) chartSeek(e); });
    const stop = () => { chartDrag = false; };
    host.addEventListener('pointerup', stop);
    host.addEventListener('pointercancel', stop);
    host.addEventListener('keydown', (e) => {
      const cv = e.target && e.target.id === 'energyCanvas' ? e.target : null;
      if (!cv || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      e.stopPropagation();
      const cur = audioEl.currentTime || 0;
      doSeek(cur + (e.key === 'ArrowRight' ? 5 : -5));
    });
  }

  function drawEnergyChart(time, dur) {
    const cv = $('energyCanvas');
    if (!cv) return;
    const an = state.analysis;
    if (!an) return;
    const wrap = cv.parentElement;
    const w = wrap ? wrap.clientWidth : 0, h = wrap ? wrap.clientHeight : 0;
    if (!w || !h) return;
    const dpr = sizeCanvas(cv, w, h, Math.min(window.devicePixelRatio || 1, 2));
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const p = currentPalette();
    const data = (an.energyCurve || []).filter((d) => d && isFinite(d.t));
    const total = dur || an.duration || 1;
    const padT = 7, padB = 5, plotH = h - padT - padB;
    // grid
    ctx.strokeStyle = colorAlpha(p.ink, 0.07); ctx.lineWidth = 1;
    for (let g = 0; g < 3; g++) { const gy = padT + (plotH * g) / 2; ctx.beginPath(); ctx.moveTo(0, gy + 0.5); ctx.lineTo(w, gy + 0.5); ctx.stroke(); }
    if (data.length < 2) return;
    const X = (t) => clamp(t / total, 0, 1) * w;
    const Y = (v) => padT + (1 - clamp(v, 0, 1)) * plotH;
    // section shading
    (an.sections || []).forEach((s, i) => {
      if (i % 2 === 0) { ctx.fillStyle = colorAlpha(p.ink, 0.028); ctx.fillRect(X(s.start), 0, X(s.end) - X(s.start), h); }
      ctx.fillStyle = colorAlpha(p.ink, 0.14); ctx.fillRect(X(s.start), 0, 1, h);
    });
    // area + line
    ctx.beginPath();
    data.forEach((d, i) => { const x = X(d.t), y = Y(d.v); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
    const linePath = new Path2D(); ctx.save();
    // fill
    ctx.lineTo(X(data[data.length - 1].t), h - padB); ctx.lineTo(X(data[0].t), h - padB); ctx.closePath();
    const g = ctx.createLinearGradient(0, padT, 0, h - padB);
    g.addColorStop(0, colorAlpha(p.accent, 0.42)); g.addColorStop(1, colorAlpha(p.accent, 0.02));
    ctx.fillStyle = g; ctx.fill(); ctx.restore();
    // full mix line
    ctx.beginPath();
    data.forEach((d, i) => { const x = X(d.t), y = Y(d.v); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
    ctx.strokeStyle = p.accent; ctx.lineWidth = 1.8; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.shadowColor = colorAlpha(p.accent, 0.5); ctx.shadowBlur = 8; ctx.stroke(); ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
    // bass line
    ctx.beginPath();
    data.forEach((d, i) => { const x = X(d.t), y = Y(d.bass != null ? d.bass : d.v); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
    ctx.strokeStyle = colorAlpha(p.accent2, 0.7); ctx.lineWidth = 1.2; ctx.stroke();
    // playhead
    const px = X(time);
    if (px > 0.5) {
      ctx.strokeStyle = colorAlpha(p.highlight, 0.75); ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(px, 2); ctx.lineTo(px, h - 2); ctx.stroke();
      // interpolate v
      let v = data[0].v;
      for (let i = 1; i < data.length; i++) { if (data[i].t >= time) { const a0 = data[i - 1], a1 = data[i]; const fr = clamp((time - a0.t) / Math.max(0.001, a1.t - a0.t), 0, 1); v = a0.v + (a1.v - a0.v) * fr; break; } v = data[i].v; }
      ctx.fillStyle = p.highlight; ctx.shadowColor = colorAlpha(p.accent, 0.9); ctx.shadowBlur = 8;
      ctx.beginPath(); ctx.arc(px, Y(v), 3.2, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
    }
  }
  function updateSectionNow(time) {
    const chips = qsa('#analysisContent .section-chip');
    if (!chips.length) return;
    const t = Number(time) || 0;
    let idx = -1;
    chips.forEach((c, i) => {
      const a = Number(c.dataset.start), b = i + 1 < chips.length ? Number(chips[i + 1].dataset.start) : Infinity;
      if (t >= a - 1e-6 && t < b) idx = i;
    });
    // state.lastUI.sections is reset to 0 by other modules (setTab/seek) which collides with a
    // real idx of 0 — only trust it when the DOM already mirrors that index.
    if (idx === state.lastUI.sections && chips.every((c, i) => c.classList.contains('is-now') === (i === idx))) return;
    state.lastUI.sections = idx;
    chips.forEach((c, i) => c.classList.toggle('is-now', i === idx));
  }

  /* ── Detection pills & metadata form ── */
  function renderDetectRow(det) {
    if (global.renderFindStatus) global.renderFindStatus();
    const host = $('editorDetectRow');
    if (!host) return;
    let info = det || state.langInfo;
    if (!det && state.editorDirty) {
      const text = stripLyricMarkup($('lrcEditor').value);
      if (text.trim() && IT.detectLanguage) info = IT.detectLanguage(text);
    }
    const t = activeTrack();
    if (!info || !((t && t.lines && t.lines.length) || (info && info.wordCount))) {
      host.innerHTML = `<span class="detect-pill">Awaiting words</span><span class="detect-hint">Language, script and direction are detected live as you type.</span>`;
      return;
    }
    const code = info.code || 'en';
    const meta = lineLangInfo(code) || {};
    const rtl = (info.direction || meta.direction) === 'rtl';
    const conf = Math.round(clamp(Number(info.confidence) || 0, 0, 1) * 100);
    const parts = [];
    parts.push(`<span class="detect-pill accent">${esc(info.name || meta.name || code)}${info.native && info.native !== info.name ? ' · ' + esc(info.native) : ''}${conf ? ' <b>' + conf + '%</b>' : ''}</span>`);
    if (info.script) parts.push(`<span class="detect-pill">${esc(info.script)} script</span>`);
    parts.push(`<span class="detect-pill">${rtl ? 'RTL' : 'LTR'}</span>`);
    if (info.romanized) parts.push(`<span class="detect-pill">Romanized</span>`);
    if (info.isMixed) parts.push(`<span class="detect-pill">Code-mixed</span>`);
    if (info.overridden) parts.push(`<span class="detect-pill">Manual</span>`);
    parts.push(`<span class="detect-hint">${info.romanized ? 'Latin-script lyrics detected as ' + esc(info.name || code) + ' — native script fonts will still render if you paste native text.' : 'Detected from the lyrics. You can override the language under Track details.'}</span>`);
    host.innerHTML = parts.join('');
  }
  function populateLangSelect() {
    const sel = $('metaLang');
    if (!sel) return;
    sel.innerHTML = LANGS.map((l) => `<option value="${esc(l.code)}">${esc(l.name)} — ${esc(l.native || '')}</option>`).join('');
    if (!LANGS.some((l) => l.code === 'en')) sel.innerHTML = '<option value="en">English</option>';
  }
  function updateMetaForm() {
    const t = activeTrack();
    if (!t) return;
    $('metaTitle').value = t.title || '';
    $('metaArtist').value = t.artist || '';
    $('metaAlbum').value = t.album || '';
    const sel = $('metaLang');
    if (sel && !qsa('option', sel).some((o) => o.value === t.lang)) {
      sel.insertAdjacentHTML('beforeend', `<option value="${esc(t.lang)}">${esc(t.langName || t.lang)}</option>`);
    }
    if (sel) sel.value = t.lang || 'en';
  }

  /* ── Exports ── */
  global.SargamApp = global.SargamApp || {};
  global.SargamApp.selectTrack = selectTrack;
  global.SargamApp.renderNowMeta = renderNowMeta;
  global.SargamApp.renderAnalysis = renderAnalysis;
  global.SargamApp.drawEnergyChart = drawEnergyChart;
  global.SargamApp.updateSectionNow = updateSectionNow;
  global.SargamApp.renderDetectRow = renderDetectRow;
  global.SargamApp.populateLangSelect = populateLangSelect;
  global.SargamApp.updateMetaForm = updateMetaForm;
  global.SargamApp.showLoading = showLoading;
  global.SargamApp.waitForAudioReady = waitForAudioReady;
  global.SargamApp.decodeUploadedTrack = decodeUploadedTrack;
  global.SargamApp.finishDemoAudio = finishDemoAudio;
  global.SargamApp.confWording = confWording;
  global.SargamApp.analysisSkeleton = analysisSkeleton;

  // Also expose as individual globals for HTML onclick handlers
  global.selectTrack = selectTrack;
  global.renderNowMeta = renderNowMeta;
  global.renderAnalysis = renderAnalysis;
  global.drawEnergyChart = drawEnergyChart;
  global.updateSectionNow = updateSectionNow;
  global.renderDetectRow = renderDetectRow;
  global.populateLangSelect = populateLangSelect;
  global.updateMetaForm = updateMetaForm;
  global.showLoading = showLoading;
  global.waitForAudioReady = waitForAudioReady;
  global.decodeUploadedTrack = decodeUploadedTrack;
  global.finishDemoAudio = finishDemoAudio;
  global.confWording = confWording;
  global.analysisSkeleton = analysisSkeleton;

  if (typeof module !== 'undefined' && module.exports) module.exports = global.SargamApp;
})(typeof window !== 'undefined' ? window : globalThis);