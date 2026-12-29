/* ═══ 02 · Audio graph, transport, playhead, visual canvases ═══ */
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
  const WT = SargamApp.WT || global.SargamWords || {};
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
  function playQueueAt(i, dir) { if (SargamApp.playQueueAt) return SargamApp.playQueueAt(i, dir); }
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

  const ICONS = {
    palette: '<path d="M12 3.2a8.8 8.8 0 1 0 0 17.6c1.5 0 2.2-.9 2.2-1.9 0-1.6-1.4-1.9-1.4-3 0-.9.7-1.5 1.8-1.5h2.1a4.1 4.1 0 0 0 4.1-4.1c0-4-4-7.1-8.8-7.1z"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
    alert: '<path d="M12 4l9 15.5H3z"/><path d="M12 10v4.5"/>',
    film: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7.5 5v14M16.5 5v14"/>'
  };

  /* ── WebAudio graph ── */
  function ensureAudioCtx() {
    if (audioCtx) return audioCtx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      audioCtx = new AC();
      sourceNode = audioCtx.createMediaElementSource(audioEl);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.8;
      freqData = new Uint8Array(analyser.frequencyBinCount);
      sourceNode.connect(analyser);
      analyser.connect(audioCtx.destination);
    } catch (e) { console.warn('Audio graph failed', e); }
    return audioCtx;
  }
  function ensureAudioGraph() {
    const ctx = ensureAudioCtx();
    if (ctx && ctx.state === 'suspended') { ctx.resume().catch(() => {}); }
    return ctx;
  }

  /* ── Starting playback (autoplay-policy safe) ──
     Browsers only let an audio element start with sound from inside a user gesture.
     Work that finishes after the tap (composing a demo, analysing an import, auto-
     advance, repeat-one) can therefore be refused with NotAllowedError, and a tap
     that interrupts a pending play() rejects with AbortError. startAudio() is the
     single entry point for playback: it tries play(), ignores AbortError, and on
     NotAllowedError arms the next real tap anywhere on the page to start playback
     instead of failing silently or mislabelling every rejection as "blocked". */
  let pendingGesturePlay = false;
  let playSeq = 0, pendingPlaySeq = 0;
  const ARM_MESSAGES = {
    select: '<b>Track ready.</b> Tap anywhere to start playback.',
    auto: '<b>Tap anywhere to keep the music playing.</b>',
    user: '<b>Tap once more to start playback.</b>'
  };
  function armGesturePlay(reason) {
    const already = pendingGesturePlay;
    pendingGesturePlay = true;
    if (document.body) document.body.classList.add('needs-tap');
    if (!already || reason === 'select') toast(ARM_MESSAGES[reason] || ARM_MESSAGES.user, 'info');
  }
  function clearGesturePlay() {
    if (!pendingGesturePlay) return;
    pendingGesturePlay = false;
    if (document.body) document.body.classList.remove('needs-tap');
  }
  function startAudio(reason) {
    const t = activeTrack();
    if (!t || (!t.audioUrl && !audioEl.src)) return Promise.resolve(false);
    ensureAudioGraph();
    let p;
    const seq = ++playSeq; pendingPlaySeq = seq;
    try { p = audioEl.play(); } catch (err) { p = Promise.reject(err); }
    return Promise.resolve(p).then(() => {
      if (pendingPlaySeq === seq) pendingPlaySeq = 0;
      clearGesturePlay();
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return true;
    }).catch((err) => {
      if (pendingPlaySeq === seq) pendingPlaySeq = 0;
      const name = (err && err.name) || '';
      if (name === 'AbortError') return false; // superseded by pause() or a new load — not a failure
      if (name === 'NotAllowedError') { armGesturePlay(reason); return false; }
      console.warn('Playback failed', err);
      toast("<b>Couldn't play this audio.</b> " + (name === 'NotSupportedError' ? 'This browser cannot play the file.' : 'Pause and press play again, or reload the track.'), 'alert', 'error');
      return false;
    });
  }
  function onGesturePlay(e) {
    if (!pendingGesturePlay) return;
    const tgt = e.target;
    // Controls that run their own playback logic inside their click handler.
    if (tgt && tgt.closest && tgt.closest('#btnPlay, #btnPrev, #btnNext, .track-card, [data-play], [data-plplay]')) { clearGesturePlay(); return; }
    if (state.loading) return; // the loading track calls startAudio() itself when it is ready
    startAudio('gesture');
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('pointerdown', onGesturePlay, true);
    document.addEventListener('click', onGesturePlay, true);
  }

  function updateAudioFrame() {
    const f = state.audioFrame;
    if (analyser && !audioEl.paused && !audioEl.ended) {
      analyser.getByteFrequencyData(freqData);
      const n = freqData.length;
      let b = 0, m = 0, h = 0, spec = f.spectrum, sn = spec.length;
      for (let i = 1; i < 6; i++) b += freqData[i]; b /= 5 * 255;
      for (let i = 6; i < 42; i++) m += freqData[i]; m /= 36 * 255;
      for (let i = 42; i < 150; i++) h += freqData[i]; h /= 108 * 255;
      for (let i = 0; i < sn; i++) {
        const bin = Math.floor(Math.pow(i / sn, 1.7) * 120) + 1;
        spec[i] = (freqData[Math.min(n - 1, bin)] || 0) / 255;
      }
      f.bass += (Math.min(1, b * 1.7) - f.bass) * 0.42;
      f.mid += (Math.min(1, m * 2.6) - f.mid) * 0.36;
      f.high += (Math.min(1, h * 4.2) - f.high) * 0.3;
      const an = state.analysis; f.energy = an && an.energy != null ? an.energy / 100 : 0.45;
    } else {
      f.bass *= 0.9; f.mid *= 0.9; f.high *= 0.9;
      for (let i = 0; i < f.spectrum.length; i++) f.spectrum[i] *= 0.88;
    }
  }

  /* ── Transport ── */
  function totalDuration() { const t = activeTrack(); return state.duration || (t ? trackDuration(t) : 0); }
  function exportLocked() { return !!(state.run || state.exporting); }
  function seek(t) {
    // Export drives audioEl.currentTime itself; never let a stray scrub/keyboard seek move the playhead mid-render.
    if (exportLocked()) return;
    const dur = totalDuration();
    if (!activeTrack() || !dur) return;
    t = clamp(Number(t) || 0, 0, Math.max(0, dur - 0.03));
    try { audioEl.currentTime = t; } catch (e) { /* ignore */ }
    updatePlayhead(t, dur);
    drawWave(t, dur); drawCover(t, dur);
    if (state.tab === 'analyze' && state.analysis) { state.lastUI.energy = 0; }
  }
  function togglePlay() {
    const t = activeTrack();
    if (!t) return;
    if (exportLocked()) { toast('Render in progress — playback is locked until it finishes.', 'film'); return; }
    if (state.loading) { toast('Still composing the track — one moment…'); return; }
    if (!t.audioUrl && !audioEl.src) { toast('No audio loaded yet'); return; }
    if (audioEl.paused) startAudio('user');
    // A second tap while the first play() is still starting (common on slow phones)
    // must not pause and abort it — just let playback begin.
    else if (!(pendingPlaySeq && audioEl.currentTime < 0.05)) audioEl.pause();
  }
  function playRelative(step, opts = {}) {
    const list = state.tracks;
    if (!list.length) return false;
    if (opts.auto && opts.repeatOne) { seek(0); startAudio('auto'); return true; }
    // Active playlist queue (09-discover) takes precedence over library order.
    const q = state.queue;
    if (q && q.items && q.items.length && step !== 0) {
      if (state.shuffle && (opts.explicit || q.items.length > 1)) {
        let ni = Math.floor(Math.random() * q.items.length);
        if (q.items.length > 1 && ni === q.index) ni = (ni + 1) % q.items.length;
        return playQueueAt(ni, step);
      }
      let ni = q.index + step;
      if (ni < 0) ni = opts.auto && !state.repeat ? -1 : q.items.length - 1;
      if (ni >= q.items.length) ni = opts.auto && !state.repeat ? -1 : 0;
      if (ni >= 0) return playQueueAt(ni, step);
      return false;
    }
    let idx = list.findIndex((t) => t.id === state.activeId);
    let target = null;
    if (state.shuffle && step !== 0 && (opts.explicit || list.length > 1)) {
      target = randomOtherTrack();
    } else {
      let ni = idx + step;
      if (ni < 0) ni = opts.auto && !state.repeat ? -1 : list.length - 1;
      if (ni >= list.length) ni = opts.auto && !state.repeat ? -1 : 0;
      if (ni >= 0 && ni !== idx) target = list[ni];
    }
    if (!target) return false;
    selectTrack(target.id, { play: true });
    return true;
  }
  function randomOtherTrack() {
    const others = state.tracks.filter((t) => t.id !== state.activeId);
    if (!others.length) return state.shuffle ? state.tracks[0] : null;
    return others[Math.floor(Math.random() * others.length)];
  }
  function onTrackEnded() {
    if (state.exporting) return;
    const playedRepeatOne = state.repeat === 2;
    if (playedRepeatOne) { seek(0); startAudio('auto'); return; }
    const ok = playRelative(1, { auto: true, repeatOne: false });
    if (!ok) { document.body.classList.remove('is-playing'); state.playing = false; }
    updateTransportButtons();
  }
  function cycleRepeat() {
    state.repeat = (state.repeat + 1) % 3;
    const btn = $('btnRepeat');
    btn.classList.toggle('is-on', state.repeat > 0);
    btn.classList.toggle('mode-one', state.repeat === 2);
    btn.setAttribute('aria-pressed', state.repeat > 0 ? 'true' : 'false');
    btn.title = state.repeat === 0 ? 'Repeat: off' : state.repeat === 1 ? 'Repeat: all songs' : 'Repeat: this song';
    toast(state.repeat === 0 ? 'Repeat off' : state.repeat === 1 ? '<b>Repeat all</b> songs in the library' : '<b>Repeat one</b> — this song will loop', 'check');
  }
  function toggleShuffle() {
    state.shuffle = !state.shuffle;
    const btn = $('btnShuffle');
    btn.classList.toggle('is-on', state.shuffle);
    btn.setAttribute('aria-pressed', state.shuffle ? 'true' : 'false');
    toast(state.shuffle ? '<b>Shuffle on</b> — songs play in a random order' : 'Shuffle off', 'check');
  }
  function cycleSpeed() {
    if (exportLocked()) return; // export records at 1×; changing rate would warp the rendered film
    state.speedIdx = (state.speedIdx + 1) % SPEEDS.length;
    const sp = SPEEDS[state.speedIdx];
    audioEl.playbackRate = sp;
    const btn = $('btnSpeed');
    btn.textContent = (sp === 1 ? '1' : String(sp)) + '×';
    btn.classList.toggle('is-changed', sp !== 1);
    btn.title = 'Playback speed: ' + sp + '×';
  }
  function toggleMute() {
    if (exportLocked()) return; // export captures unmuted audio; muting now would silence the recording
    state.muted = !state.muted;
    audioEl.muted = state.muted;
    document.body.classList.toggle('is-muted', state.muted);
    $('btnMute').title = state.muted ? 'Unmute (M)' : 'Mute (M)';
    savePrefs();
  }
  function applyVolume(v, persist = true) {
    if (exportLocked()) return; // export pins volume to 1 while recording
    state.volume = clamp(Number(v) || 0, 0, 1);
    audioEl.volume = state.volume;
    const r = $('volumeRange'); if (r && Math.abs(Number(r.value) - state.volume) > 0.001) r.value = state.volume;
    const sl = qs('.vol-slider'); if (sl) sl.style.setProperty('--vol', Math.round(state.volume * 100) + '%');
    if (persist) savePrefs();
  }
  function updateTransportButtons() {
    const playing = !audioEl.paused && !audioEl.ended;
    state.playing = playing;
    document.body.classList.toggle('is-playing', playing);
    const btn = $('btnPlay'); if (btn) { btn.setAttribute('aria-label', playing ? 'Pause' : 'Play'); btn.title = (playing ? 'Pause' : 'Play') + ' (Space)'; }
    qsa('.track-card.is-active').forEach((c) => c.classList.toggle('is-playing', playing));
  }

  /* ── Lyrics DOM ── */
  // #lyricsViewport is overflow:hidden, but scrollIntoView() (browser find, Tab-focusing a clipped line button,
  // assistive tech) can still move its scrollTop. That offset stacks on top of our transform positioning and pushes
  // the active line out of the card, so always pin it back to 0 before measuring.
  function resetLyricsScroll(view) {
    if (!view) return;
    if (view.scrollTop) view.scrollTop = 0;
    if (view.scrollLeft) view.scrollLeft = 0;
  }
  // Word-by-word karaoke markup. Renders word spans when the line has word timing data.
  // Falls back to whole-line wipe when no words are available.
  function wordSpansHtml(l) {
    if (!l || !l.words || !l.words.length) return '';
    // When wordsExact is true (Enhanced-LRC <mm:ss.xx> tags), always render word spans.
    // When words are estimated (BPM/syllable-based), still render — the highlight
    // will use the estimated timings and fall gracefully if slightly out of sync.
    if (l.wordsExact) {
      return l.words.map((w, i) => `<span class="lw" data-w="${i}">${esc(w.text)}</span>`).join(' ');
    }
    // For estimated timings, still render word spans so the active word lights up;
    // wordsMatchLine check is skipped so the feature works without exact tag matching.
    return l.words.map((w, i) => `<span class="lw" data-w="${i}">${esc(w.text)}</span>`).join(' ');
  }
  function resetWordUI() {
    state.lastUI.wordEls = null; state.lastUI.wLine = -2; state.lastUI.wCur = -2; state.lastUI.wSpoken = -2;
  }
  // Applies the current/sung classes to the active line's word spans. Returns true when the
  // line is rendered word-by-word (so the caller skips the whole-line wipe fallback).
  function updateWordHighlight(idx, time) {
    const lines = state.lines || [], l = idx >= 0 ? lines[idx] : null;
    const trackEl = $('lyricsTrack');
    const el = (trackEl && idx >= 0) ? trackEl.children[idx] : null;
    const orig = el ? el.querySelector('.lyric-original.has-words') : null;
    if (!orig || !l || !Array.isArray(l.words) || !l.words.length || !WT.activeWordIndex) {
      if (state.lastUI.wLine !== -2) resetWordUI();
      return false;
    }
    let els = state.lastUI.wordEls;
    if (state.lastUI.wLine !== idx || !els || els.length !== l.words.length || els[0].parentNode !== orig) {
      els = Array.from(orig.querySelectorAll('.lw'));
      state.lastUI.wordEls = els; state.lastUI.wLine = idx; state.lastUI.wCur = -2; state.lastUI.wSpoken = -2;
    }
    const cur = WT.activeWordIndex(l.words, time);
    const spoken = WT.lastSpokenIndex ? WT.lastSpokenIndex(l.words, time) : cur;
    if (state.lastUI.wCur !== cur || state.lastUI.wSpoken !== spoken) {
      for (let i = 0; i < els.length; i++) {
        els[i].classList.toggle('is-current', i === cur);
        els[i].classList.toggle('is-sung', i <= spoken);
      }
      state.lastUI.wCur = cur; state.lastUI.wSpoken = spoken;
    }
    return true;
  }

  function renderLyrics() {
    const trackEl = $('lyricsTrack'), empty = $('lyricsEmpty'), view = $('lyricsViewport');
    resetLyricsScroll(view);
    const lines = state.lines || [];
    if (!lines.length) {
      trackEl.innerHTML = '';
      empty.hidden = false;
      if (view) view.style.visibility = 'hidden';
      $('lyricKicker').textContent = 'No lyrics';
      $('lyricCounter').textContent = 'Waiting for words';
      $('lyricStamp').textContent = '';
      state.lastUI.active = -2; state.activeLine = -1;
      return;
    }
    empty.hidden = true;
    if (view) view.style.visibility = '';
    trackEl.innerHTML = lines.map((l, i) => {
      const code = l.lang || (activeTrack() && activeTrack().lang) || 'en';
      const meta = lineLangInfo(code) || {};
      const rtl = (l.dir || meta.direction) === 'rtl';
      const stack = FM.stackFor ? FM.stackFor(code) : (meta.font || 'inherit');
      const nt = normText(l.text);
      const roman = l.roman && normText(l.roman) !== nt ? `<span class="lyric-roman" lang="${esc(code)}-Latn">${esc(l.roman)}</span>` : '';
      const trans = l.translation && normText(l.translation) !== nt ? `<span class="lyric-translation">${esc(l.translation)}</span>` : '';
      const wordHtml = wordSpansHtml(l);
      const original = wordHtml
        ? `<span class="lyric-original has-words" lang="${esc(code)}">${wordHtml}</span>`
        : `<span class="lyric-original" lang="${esc(code)}">${esc(l.text)}</span>`;
      return `<button class="lyric-line${wordHtml ? ' has-words' : ''}" type="button" data-index="${i}" data-lang="${esc(code)}"${rtl ? ' dir="rtl"' : ''} style="--line-font:${esc(stack)};--wipe-dir:${rtl ? '270deg' : '90deg'}">${original}${roman}${trans}</button>`;
    }).join('');
    state.lastUI.active = -2; state.lastUI.p = -1;
    resetWordUI();
    const idx = findLineAt((audioEl.currentTime || 0));
    setActiveLine(idx, true);
    if (idx < 0) positionLyrics(-1);
  }
  function findLineAt(t) {
    const lines = state.lines;
    for (let i = 0; i < lines.length; i++) {
      if (t >= lines[i].start && t < lines[i].end) return i;
      if (t < lines[i].start) return -1;
    }
    return -1;
  }
  function setActiveLine(idx, force) {
    if (!force && idx === state.lastUI.active) return;
    state.lastUI.active = idx; state.activeLine = idx;
    const els = qsa('.lyric-line');
    els.forEach((el, i) => {
      el.classList.toggle('is-active', i === idx);
      el.classList.toggle('is-near', idx >= 0 && Math.abs(i - idx) === 1);
      el.classList.toggle('is-prev', idx >= 0 && i < idx);
      el.removeAttribute('aria-current');
      if (i === idx) el.setAttribute('aria-current', 'true');
    });
    state.lastUI.p = -1;
    resetWordUI();
    const lines = state.lines;
    const kicker = $('lyricKicker'), counter = $('lyricCounter'), stamp = $('lyricStamp');
    if (idx >= 0 && lines[idx]) {
      const sec = lines[idx].sectionResolved || lines[idx].section || 'Lyric';
      kicker.textContent = sec;
      counter.textContent = pad2(idx + 1) + ' / ' + pad2(lines.length) + ' lines';
      stamp.textContent = fmtTime(lines[idx].start);
    } else {
      const t = audioEl.currentTime || 0;
      const first = lines.length ? lines[0].start : 0;
      const last = lines.length ? lines[lines.length - 1].end : 0;
      if (lines.length && t >= last) { kicker.textContent = 'Outro'; counter.textContent = 'Until the last note'; }
      else { kicker.textContent = 'Intro'; counter.textContent = lines.length ? 'First line in ' + fmtTime(Math.max(0, first - t)) : 'Setting the scene'; }
      stamp.textContent = '';
    }
    positionLyrics(idx);
    if (state.tab === 'analyze') { state.lastUI.sections = 0; }
  }
  function positionLyrics(idx) {
    const trackEl = $('lyricsTrack'), view = $('lyricsViewport');
    if (!trackEl || !view) return;
    resetLyricsScroll(view);
    const active = idx >= 0 ? trackEl.children[idx] : null;
    if (!active) { trackEl.style.transform = 'translate3d(0,0,0)'; return; }
    const vh = view.clientHeight;
    const target = active.offsetTop + active.offsetHeight * 0.5 - vh * 0.36;
    const maxDown = Math.max(0, trackEl.scrollHeight - vh * 0.62);
    const y = -clamp(target, -vh * 0.32, maxDown);
    trackEl.style.transform = 'translate3d(0,' + y.toFixed(1) + 'px,0)';
  }
  function updatePlayhead(time, dur) {
    const cur = $('timeCurrent'), tot = $('timeTotal');
    if (cur) cur.textContent = fmtTime(time);
    if (tot && tot.textContent !== fmtTime(dur)) tot.textContent = fmtTime(dur);
    const lines = state.lines;
    let idx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (time >= lines[i].start && time < lines[i].end) { idx = i; break; }
      if (time < lines[i].start) break;
    }
    if (idx !== state.lastUI.active) setActiveLine(idx);
    else if (idx < 0 && lines.length) {
      const t = time, last = lines[lines.length - 1].end;
      const inOutro = t >= last;
      const label = inOutro ? 'Until the last note' : 'First line in ' + fmtTime(Math.max(0, lines[0].start - t));
      const counter = $('lyricCounter');
      if (counter && counter.textContent !== label) counter.textContent = label;
      // Jumping straight from the intro to the outro keeps idx at -1, so setActiveLine() is not re-run:
      // keep the kicker in sync here instead of leaving "Intro" next to "Until the last note".
      const kicker = $('lyricKicker');
      const wantKicker = inOutro ? 'Outro' : 'Intro';
      if (kicker && kicker.textContent !== wantKicker) kicker.textContent = wantKicker;
      const stamp = $('lyricStamp');
      if (stamp && stamp.textContent) stamp.textContent = '';
    }
    if (idx >= 0) {
      const l = lines[idx], el = $('lyricsTrack').children[idx];
      if (el) {
        // Word-by-word lines get the current word lit with a shimmer; lines without word
        // timings keep the smooth left-to-right wipe fallback.
        if (!updateWordHighlight(idx, time)) {
          const p = clamp((time - l.start) / Math.max(0.05, l.end - l.start), 0, 1) * 100;
          if (Math.abs(p - state.lastUI.p) > 0.2) { el.style.setProperty('--p', p.toFixed(1) + '%'); state.lastUI.p = p; }
        }
      }
    } else if (state.lastUI.wLine !== -2) resetWordUI();
    if (audioEl.duration && isFinite(audioEl.duration) && Math.abs(audioEl.duration - state.duration) > 0.3 && !state.loading) {
      state.duration = audioEl.duration;
    }
    const stamp = $('stampTime');
    if (stamp && !state.exporting) {
      const s = fmtStamp(time);
      if (stamp.textContent !== s) stamp.textContent = s;
    }
    const wave = $('waveCanvas');
    if (wave && Math.abs(Number(wave.getAttribute('aria-valuenow')) - time) > 1) {
      wave.setAttribute('aria-valuenow', time.toFixed(1));
      wave.setAttribute('aria-valuemax', dur ? dur.toFixed(1) : '0');
    }
  }

  /* ── Canvases ── */
  function sizeCanvas(cv, cssW, cssH, dpr = Math.min(window.devicePixelRatio || 1, 2)) {
    const w = Math.max(1, Math.round(cssW * dpr)), h = Math.max(1, Math.round(cssH * dpr));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    return dpr;
  }
  function resizeVisualCanvases() {
    const stage = $('stage'), bg = $('bgCanvas');
    if (stage && bg) {
      const r = stage.getBoundingClientRect();
      sizeCanvas(bg, r.width, r.height, Math.min(window.devicePixelRatio || 1, 1.5));
      ambientCtx = bg.getContext('2d');
    }
    const cover = $('coverCanvas');
    if (cover && !coverCtx) coverCtx = cover.getContext('2d');
  }
  function paletteForTrack(t) { return t ? (t.isDemo ? getPalette(t.paletteId) : currentPalette()) : currentPalette(); }
  function drawCover(time, dur) {
    const cover = $('coverCanvas');
    if (!cover) return;
    if (!coverCtx) coverCtx = cover.getContext('2d');
    const ctx = coverCtx, W = cover.width, H = cover.height;
    const t = activeTrack();
    ctx.clearRect(0, 0, W, H);
    if (!t) { ctx.fillStyle = currentPalette().bg2 || '#111'; ctx.fillRect(0, 0, W, H); return; }
    const f = state.audioFrame;
    FM.drawArt(ctx, 0, 0, W, H, {
      palette: currentPalette(), motif: t.motif || MOTIFS[hashStr(t.id) % MOTIFS.length], title: t.title, titleNative: t.titleNative,
      artist: t.artist, lang: t.lang || 'en', image: t.coverImgEl || null, t: time || 0, radius: 34,
      audio: { energy: f.energy, bass: f.bass, mid: f.mid, spectrum: f.spectrum }
    });
  }
  function drawAmbient(now, time) {
    const cv = $('bgCanvas');
    if (!cv || !ambientCtx) return;
    const ctx = ambientCtx, W = cv.width, H = cv.height;
    if (!W || !H) return;
    const p = currentPalette(), f = state.audioFrame, light = document.body.classList.contains('is-light');
    ctx.clearRect(0, 0, W, H);
    const r = cv.getBoundingClientRect(), scale = W / Math.max(1, r.width) || 1;
    ctx.save();
    // flowing aurora ribbons
    ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
    const ribbonCols = [p.accent, p.accent2, p.glowA, p.highlight];
    for (let k = 0; k < 4; k++) {
      const alpha = (light ? 0.1 : 0.11) + f.bass * 0.08 + k * 0.012;
      const grad = ctx.createLinearGradient(0, 0, W, 0);
      grad.addColorStop(0, colorAlpha(ribbonCols[k], 0));
      grad.addColorStop(0.28, colorAlpha(ribbonCols[k], alpha));
      grad.addColorStop(0.62, colorAlpha(ribbonCols[(k + 1) % 4], alpha * 0.85));
      grad.addColorStop(1, colorAlpha(ribbonCols[(k + 1) % 4], 0));
      ctx.strokeStyle = grad;
      ctx.lineWidth = (1.2 + k * 0.5 + f.bass * 1.6) * scale;
      ctx.beginPath();
      const baseY = H * (0.2 + k * 0.19) + Math.sin(time * 0.17 + k) * H * 0.05;
      const amp = H * (0.045 + k * 0.01) * (1 + f.mid * 0.9 + f.bass * 0.6);
      const speed = 0.22 + k * 0.05 + f.bass * 0.12;
      for (let x = 0; x <= W + 24; x += 24) {
        const u = x / W;
        const y = baseY + Math.sin(u * 5.2 + time * speed + k * 1.7) * amp + Math.sin(u * 11.5 - time * speed * 0.6 + k * 2.3) * amp * 0.36;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // dust motes drifting up
    const seed = hashStr((activeTrack() && activeTrack().id) || 'sargam');
    let a = seed >>> 0;
    const rnd = () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const n = 34;
    for (let i = 0; i < n; i++) {
      const bx = rnd(), by = rnd(), sp = 0.006 + rnd() * 0.018, sz = (0.8 + rnd() * 2.2) * scale, ph = rnd() * 6.283;
      const x = (bx + Math.sin(time * 0.11 + ph) * 0.035) * W;
      const y = ((by - time * sp * 0.25) % 1 + 1) % 1 * H;
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(time * 0.7 + ph));
      const al = (light ? 0.2 : 0.24) * tw * (0.6 + f.mid * 0.8);
      ctx.fillStyle = colorAlpha(i % 4 === 0 ? p.accent2 : i % 3 === 0 ? p.accent : p.highlight, al);
      ctx.beginPath(); ctx.arc(x, y, sz * (1 + f.bass * 0.35), 0, Math.PI * 6.2832); ctx.fill();
    }
    ctx.restore();
  }
  function wavePeaks() {
    const an = state.analysis;
    if (an && Array.isArray(an.peaks) && an.peaks.length) return an.peaks;
    if (an && Array.isArray(an.energyCurve) && an.energyCurve.length) return an.energyCurve.map((e) => e.v);
    const t = activeTrack();
    if (t && t.isDemo) { const out = []; for (let i = 0; i < 120; i++) out.push(0.28 + 0.42 * Math.abs(Math.sin(i * 0.31 + Math.sin(i * 0.11) * 1.7)) * (0.6 + 0.4 * Math.sin(i / 9))); return out; }
    return [];
  }
  let waveSeeking = false;
  function drawWave(time, dur) {
    const cv = $('waveCanvas');
    if (!cv) return;
    const wrap = $('waveWrap');
    const cssW = wrap ? wrap.clientWidth : cv.clientWidth, cssH = 32;
    if (!cssW) return;
    const dpr = sizeCanvas(cv, cssW, cssH, Math.min(window.devicePixelRatio || 1, 2));
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    const p = currentPalette();
    const peaks = wavePeaks();
    const bars = Math.max(36, Math.floor(cssW / 5));
    const step = cssW / bars, barW = Math.max(1.6, Math.min(3.4, step * 0.52));
    const prog = dur > 0 ? clamp(time / dur, 0, 1) : 0;
    const headX = prog * cssW;
    ctx.lineCap = 'round';
    const gap = Math.max(0.5, (cssH - 8 - bars * step) / bars + step - barW);
    for (let i = 0; i < bars; i++) {
      const u = i / (bars - 1);
      let v = 0.2;
      if (peaks.length) {
        const f = u * (peaks.length - 1), i0 = Math.floor(f), i1 = Math.min(peaks.length - 1, i0 + 1), fr = f - i0;
        const p0 = Math.max(peaks[Math.max(0, i0 - 1)], 0), p2 = Math.max(peaks[Math.min(peaks.length - 1, i1 + 1)], 0);
        v = (p0 + peaks[i0] * 2 + peaks[i1] + p2) / 5; v = (v - 0.05) / 0.72; v = clamp(v, 0.06, 1);
      } else v = 0.25 + 0.3 * Math.abs(Math.sin(i * 0.4));
      const h = Math.max(2.2, v * (cssH - 8));
      const x = i * step + step / 2, y0 = (cssH - h) / 2;
      const played = x <= headX;
      let col;
      if (played) col = colorAlpha(i / bars > 0.86 ? p.highlight : p.accent, 0.95);
      else col = colorAlpha(p.ink, 0.2 + v * 0.1);
      ctx.strokeStyle = col; ctx.lineWidth = barW;
      ctx.beginPath(); ctx.moveTo(x, y0 + barW / 2); ctx.lineTo(x, y0 + h - barW / 2); ctx.stroke();
    }
    if (dur > 0) {
      ctx.strokeStyle = colorAlpha(p.highlight, 0.55); ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(headX, 3); ctx.lineTo(headX, cssH - 3); ctx.stroke();
      ctx.fillStyle = p.highlight; ctx.shadowColor = colorAlpha(p.accent, 0.9); ctx.shadowBlur = 9;
      ctx.beginPath(); ctx.arc(headX, cssH / 2, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
    }
  }

  /* ── Exports ── */
  global.SargamApp = global.SargamApp || {};
  global.SargamApp.togglePlay = togglePlay;
  global.SargamApp.startAudio = startAudio;
  global.SargamApp.armGesturePlay = armGesturePlay;
  global.SargamApp.clearGesturePlay = clearGesturePlay;
  global.SargamApp.playRelative = playRelative;
  global.SargamApp.onTrackEnded = onTrackEnded;
  global.SargamApp.cycleRepeat = cycleRepeat;
  global.SargamApp.toggleShuffle = toggleShuffle;
  global.SargamApp.cycleSpeed = cycleSpeed;
  global.SargamApp.toggleMute = toggleMute;
  global.SargamApp.applyVolume = applyVolume;
  global.SargamApp.seek = seek;
  global.SargamApp.updateTransportButtons = updateTransportButtons;
  global.SargamApp.renderLyrics = renderLyrics;
  global.SargamApp.findLineAt = findLineAt;
  global.SargamApp.setActiveLine = setActiveLine;
  global.SargamApp.positionLyrics = positionLyrics;
  global.SargamApp.resetLyricsScroll = resetLyricsScroll;
  global.SargamApp.updateWordHighlight = updateWordHighlight;
  global.SargamApp.updatePlayhead = updatePlayhead;
  global.SargamApp.drawCover = drawCover;
  global.SargamApp.drawAmbient = drawAmbient;
  global.SargamApp.drawWave = drawWave;
  global.SargamApp.wavePeaks = wavePeaks;
  global.SargamApp.ensureAudioCtx = ensureAudioCtx;
  global.SargamApp.ensureAudioGraph = ensureAudioGraph;
  global.SargamApp.updateAudioFrame = updateAudioFrame;
  global.SargamApp.totalDuration = totalDuration;
  global.SargamApp.resizeVisualCanvases = resizeVisualCanvases;
  global.SargamApp.paletteForTrack = paletteForTrack;
  global.SargamApp.sizeCanvas = sizeCanvas;
  global.SargamApp.getSourceNode = () => sourceNode;
  global.SargamApp.getAudioCtx = () => audioCtx;
  global.SargamApp.getAnalyser = () => analyser;
  global.SargamApp.isExportLocked = exportLocked;

  // Also expose as individual globals for HTML onclick handlers
  global.togglePlay = togglePlay;
  global.playRelative = playRelative;
  global.onTrackEnded = onTrackEnded;
  global.cycleRepeat = cycleRepeat;
  global.toggleShuffle = toggleShuffle;
  global.cycleSpeed = cycleSpeed;
  global.toggleMute = toggleMute;
  global.applyVolume = applyVolume;
  global.seek = seek;
  global.updateTransportButtons = updateTransportButtons;
  global.renderLyrics = renderLyrics;
  global.findLineAt = findLineAt;
  global.setActiveLine = setActiveLine;
  global.positionLyrics = positionLyrics;
  global.updatePlayhead = updatePlayhead;
  global.drawCover = drawCover;
  global.drawAmbient = drawAmbient;
  global.drawWave = drawWave;
  global.wavePeaks = wavePeaks;
  global.ensureAudioCtx = ensureAudioCtx;
  global.ensureAudioGraph = ensureAudioGraph;
  global.updateAudioFrame = updateAudioFrame;
  global.totalDuration = totalDuration;
  global.resizeVisualCanvases = resizeVisualCanvases;
  global.paletteForTrack = paletteForTrack;
  global.sizeCanvas = sizeCanvas;

  if (typeof module !== 'undefined' && module.exports) module.exports = global.SargamApp;
})(typeof window !== 'undefined' ? window : globalThis);