/* ═══ 04 · Lyrics parsing, auto-timing, LRC/SRT editor, metadata ═══ */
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
  const LF = SargamApp.LF || global.SargamLyricsFinder || {};
  const TR = SargamApp.TR || global.SargamTranscribe || {};
  const YTM = SargamApp.YTM || global.SargamYtMusic || {};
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
  function fmtLrc(sec) { sec = Math.max(0, Number(sec) || 0); const totalCs = Math.round(sec * 100); const m = Math.floor(totalCs / 6000), s = Math.floor((totalCs % 6000) / 100), cs = totalCs % 100; return pad2(m) + ':' + pad2(s) + '.' + pad2(cs); }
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
  // inheritSections / detectTrackLang are implemented once in 01-core.js and exposed as globals.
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
  function setLyricsOnTrack(track, text) { if (global.setLyricsOnTrack) return global.setLyricsOnTrack(track, text); }
  function setTab(name) { if (global.setTab) global.setTab(name); }

  const META_TAG_RE = /^\s*\[(ti|ar|al|au|by|offset|length|re|ve|id|la):\s*([^\]]*)\]\s*$/i;
  const SECTION_WORD_RE = /^(intro|verse|pre[- ]?chorus|post[- ]?chorus|chorus|hook|refrain|bridge|outro|interlude|breakdown|mukhda|mukhra|antara|charanam|charanams|pallavi|anupallavi|sthayi|sahitya|rap|instrumental|drop|tag)\b/i;
  const TS_GLOBAL_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  // Enhanced LRC / A2 word tags: <mm:ss.xx> placed before each word inside a timed line.
  const ENH_TAG_RE = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/;
  const ENH_TAG_GLOBAL_RE = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

  function tsToSeconds(m, s, frac) {
    let f = 0;
    if (frac != null) { const n = parseInt(frac, 10) || 0; f = frac.length === 1 ? n / 10 : frac.length === 2 ? n / 100 : n / 1000; }
    return (parseInt(m, 10) || 0) * 60 + (parseInt(s, 10) || 0) + f;
  }
  function sectionFromBracket(content) {
    const c = String(content || '').trim();
    if (!c || c.length > 30) return null;
    if (SECTION_WORD_RE.test(c)) return c.replace(/\s+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase()).replace(/pre[- ]?chorus/i, 'Pre-Chorus').replace(/post[- ]?chorus/i, 'Post-Chorus');
    return null;
  }
  function parseSrtBlock(text) {
    const out = [];
    const blocks = String(text || '').replace(/\r/g, '').split(/\n{2,}/);
    blocks.forEach((block) => {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      const ti = lines.findIndex((l) => l.includes('-->'));
      if (ti < 0) return;
      const tm = lines[ti].match(/(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/);
      if (!tm) return;
      const start = (+tm[1]) * 3600 + (+tm[2]) * 60 + (+tm[3]) + (+tm[4]) / 1000;
      const end = (+tm[5]) * 3600 + (+tm[6]) * 60 + (+tm[7]) + (+tm[8]) / 1000;
      const body = lines.slice(ti + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\{\\[^}]+\}/g, '').replace(/\s+/g, ' ').trim();
      if (body) out.push({ start, end, text: body, section: '' });
    });
    return out.sort((a, b) => a.start - b.start);
  }

  function parseLyricsText(raw) {
    const text = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n');
    const meta = {};
    let offset = 0;
    text.split('\n').forEach((line) => {
      const m = line.match(META_TAG_RE);
      if (!m) return;
      const key = m[1].toLowerCase(), val = (m[2] || '').trim();
      if (key === 'offset') offset = (parseFloat(val) || 0) / 1000;
      else if (['ti', 'ar', 'al', 'by'].includes(key)) meta[key] = val;
    });
    // SRT
    if (/\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}/.test(text)) {
      const entries = parseSrtBlock(text).map((e) => ({ start: Math.max(0, e.start + offset), end: Math.max(0, e.end + offset), text: e.text, section: '' }));
      if (entries.length) return { mode: 'srt', entries, meta };
    }
    // LRC
    const timed = [];
    const plain = [];
    let sawTimed = false, section = '';
    text.split('\n').forEach((rawLine) => {
      const line = rawLine.trim();
      if (!line) return;
      if (META_TAG_RE.test(line)) return;
      const stripped = line.replace(TS_GLOBAL_RE, '').trim();
      let found = false;
      TS_GLOBAL_RE.lastIndex = 0;
      const stamps = [];
      let m;
      // Only treat leading timestamps as LRC timing
      const lead = line.match(/^(?:\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\])+/);
      if (lead) {
        const re = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
        let mm;
        while ((mm = re.exec(lead[0]))) stamps.push(tsToSeconds(mm[1], mm[2], mm[3]));
        found = true;
        sawTimed = true;
      }
      if (found) {
        let body = stripped;
        let sec = section;
        const sb = body.match(/^\[([^\]]+)\]$/);
        if (sb) { const secName = sectionFromBracket(sb[1]); if (secName) { section = secName; return; } }
        // optional inline section tag at start of body: "[Chorus] text"
        const inl = body.match(/^\[([^\]]+)\]\s*(.+)$/);
        if (inl) { const secName = sectionFromBracket(inl[1]); if (secName) { sec = secName; section = secName; body = inl[2].trim(); } }
        if (!body) return;
        // Enhanced LRC: keep the raw tagged body for exact per-word timings (resolved once the
        // line's end time is known), and show the tag-free text to everything else.
        let enhBody = null;
        if (ENH_TAG_RE.test(body)) {
          const plainBody = body.replace(ENH_TAG_GLOBAL_RE, '').replace(/\s+/g, ' ').trim();
          if (!plainBody) return;
          enhBody = body; body = plainBody;
        }
        stamps.forEach((s) => {
          const entry = { start: Math.max(0, s + offset), text: body, section: sec };
          if (enhBody) entry._enh = enhBody;
          timed.push(entry);
        });
        return;
      }
      const br = line.match(/^[\[(]([^\])]+)[\])]$/);
      if (br) {
        const secName = sectionFromBracket(br[1]);
        if (secName) { section = secName; return; }
      }
      plain.push({ text: stripped || line, section });
    });
    if (sawTimed && timed.length) {
      timed.sort((a, b) => a.start - b.start);
      return { mode: 'lrc', entries: timed, meta, plain: false };
    }
    return { mode: 'plain', entries: plain, meta, plain: true };
  }

  function stripLyricMarkup(raw) {
    const parsed = parseLyricsText(raw);
    return parsed.entries.map((e) => e.text).join('\n');
  }
  function extractPlainEntries(raw) {
    const parsed = parseLyricsText(raw);
    return parsed.entries.map((e) => ({ text: e.text, section: e.section || '' }));
  }

  function autoTimeEntries(entries, track) {
    const n = entries.length;
    if (!n) return [];
    const dur = (track ? trackDuration(track) : 0) || n * 4 + 6;
    const trackReady = !!(track && track.analysis && track.analysis.duration);
    const bpm = (track && track.analysis && track.analysis.bpm) || (track && track.bpm) || 96;
    const beat = 60 / Math.max(40, Math.min(220, bpm));
    const gridOff = (track && track.analysis && track.analysis.beatOffset) || 0;
    const intro = clamp(dur * 0.06, Math.min(1.2, beat * 2), Math.min(10, beat * 16));
    const outro = clamp(dur * 0.05, 0.8, Math.min(8, beat * 12));
    const avail = Math.max(2, dur - intro - outro);
    const slot = avail / n;
    const snap = (t) => {
      if (slot < beat * 2.2) return t;
      let s = gridOff + Math.round((t - gridOff) / beat) * beat;
      if (s < 0) s = 0;
      return s;
    };
    const starts = [];
    let prev = -1;
    for (let i = 0; i < n; i++) {
      let s = snap(intro + i * slot);
      if (s <= prev + 0.35) s = prev + Math.max(0.4, Math.min(slot, 1.2));
      s = clamp(s, 0, Math.max(0, dur - 0.6));
      starts.push(s); prev = s;
    }
    return entries.map((e, i) => {
      const start = starts[i];
      const next = i + 1 < n ? starts[i + 1] : Math.min(dur, start + Math.max(slot, 3.2));
      const end = Math.max(start + 0.4, next - 0.035);
      return Object.assign({}, e, { start, end: Math.min(dur || end, end) });
    });
  }

  function inferSection(i, n) {
    const f = (i + 0.5) / Math.max(1, n);
    if (f < 0.28) return 'Verse 1';
    if (f < 0.4) return 'Pre-Chorus';
    if (f < 0.66) return 'Chorus';
    if (f < 0.86) return 'Verse 2';
    return 'Outro';
  }

  // Attaches word-level karaoke timings to one line. Exact Enhanced-LRC / A2 tags win when they
  // still map 1:1 to the displayed words; otherwise word slots are estimated inside the line
  // window from syllable weight + punctuation pauses (see SargamWords.buildWordTimings).
  function attachLineWords(line, opts = {}) {
    if (!line || !WT || !WT.buildWordTimings) return line;
    const text = String(line.text || '');
    const start = Number(line.start), end = Number(line.end);
    let exact = null;
    if (opts.exact && WT.parseEnhancedLine && WT.wordsMatchLine) {
      try {
        const enh = WT.parseEnhancedLine(String(opts.exact), start, end, 0);
        if (enh && enh.words && enh.words.length && WT.wordsMatchLine(enh.words, text)) exact = enh.words;
      } catch (e) { /* fall through to estimated timings */ }
    }
    if (exact) { line.words = exact; line.wordsExact = true; return line; }
    try {
      line.words = WT.buildWordTimings({ text, start, end, lang: line.lang }, { bpm: opts.bpm, lang: line.lang }) || [];
      line.wordsExact = false;
    } catch (e) { line.words = []; line.wordsExact = false; }
    if (!line.words.length) { delete line.words; delete line.wordsExact; }
    return line;
  }

  function buildLinesFromParsed(parsed, track) {
    const dur = (track ? trackDuration(track) : 0) || 30;
    const old = (track && track.lines) || [];
    const oldMap = new Map();
    old.forEach((l) => { const k = normText(l.text); if (k && !oldMap.has(k)) oldMap.set(k, l); });
    const wordBpm = (track && track.analysis && track.analysis.bpm) || (track && track.bpm) || 100;
    let entries = parsed.entries.map((e) => Object.assign({}, e));
    let timedList;
    if (parsed.mode === 'plain') timedList = autoTimeEntries(entries, track);
    else {
      // Drop lines starting well past the actual audio end (e.g. full-song
      // synced lyrics applied to a Shorts clip) instead of clamping a pile
      // of them onto the final half-second.
      const realDur = track ? trackDuration(track) : 0;
      if (realDur > 0) entries = entries.filter((e) => !(Number(e.start) > realDur + 0.5));
      timedList = entries.map((e, i) => {
        const next = entries[i + 1];
        const start = clamp(e.start, 0, Math.max(0, dur - 0.35));
        let end;
        if (e.end != null && isFinite(e.end)) end = Math.min(e.end, next ? next.start - 0.03 : Infinity);
        else end = next ? next.start - 0.035 : dur;
        end = Math.max(start + 0.35, Math.min(end, dur || end));
        return Object.assign({}, e, { start, end });
      });
    }
    const hadSections = parsed.mode === 'plain' ? timedList.some((e) => e.section) : timedList.some((e) => e.section || (oldMap.get(normText(e.text)) || {}).section);
    const lines = timedList.map((e, i) => {
      const match = oldMap.get(normText(e.text));
      let det = null;
      try { det = IT.detectLanguage ? IT.detectLanguage(e.text) : null; } catch (err) { /* ignore */ }
      const line = {
        text: e.text, start: e.start, end: e.end,
        section: e.section || (match && match.section) || '',
        roman: match && match.roman ? match.roman : '',
        translation: match && match.translation ? match.translation : '',
        lang: (det && det.code) || (track && track.lang) || 'en'
      };
      attachLineWords(line, { bpm: wordBpm, exact: e._enh || null });
      return line;
    });
    if (hadSections) inheritSections(lines);
    else lines.forEach((l, i) => { l.sectionResolved = inferSection(i, lines.length); });
    return lines;
  }

  function toLRC(lines, track, includeMeta = true) {
    const out = [];
    if (includeMeta && track) {
      out.push('[ti:' + (track.title || '') + ']');
      out.push('[ar:' + (track.artist || '') + ']');
      out.push('[al:' + (track.album || '') + ']');
      out.push('[by:Sargam Lyric Film Studio]');
      out.push('');
    }
    let lastSec = '';
    (lines || []).forEach((l) => {
      const sec = l.sectionResolved || l.section || '';
      if (sec && sec !== lastSec) { out.push('[' + sec + ']'); lastSec = sec; }
      // Exact word timings (Enhanced LRC) round-trip as <mm:ss.xx> tags so saving / re-applying
      // the editor never downgrades word-accurate lyrics to estimated timing.
      if (l.wordsExact && l.words && l.words.length && WT.wordsMatchLine && WT.wordsMatchLine(l.words, l.text)) {
        out.push('[' + fmtLrc(l.start) + '] ' + l.words.map((w) => '<' + fmtLrc(w.start) + '>' + w.text).join(' '));
      } else {
        out.push('[' + fmtLrc(l.start) + '] ' + l.text);
      }
    });
    return out.join('\n');
  }

  function renderEditor(force) {
    const ta = $('lrcEditor');
    if (!ta) return;
    if (!force && state.editorDirty) return;
    const t = activeTrack();
    if (!t) { ta.value = ''; return; }
    ta.value = toLRC(t.lines || [], t, true);
    state.editorDirty = false;
  }

  function refreshAfterLyricsChange(parsedForMeta) {
    const t = activeTrack();
    if (!t) return;
    // New lyrics can change the language of the track. 01-core's detectTrackLang() treats
    // track.lang as the preferred code, so re-detect from the words first when no manual
    // override is pinned — otherwise the old language (badge, DNA card, track chip) sticks.
    if (!t.langOverride) {
      let fresh = null;
      try { fresh = IT.detectLanguage ? IT.detectLanguage((t.lines || []).map((l) => l.text).join('\n')) : null; } catch (e) { /* ignore */ }
      if (fresh && fresh.code) t.lang = fresh.code;
    }
    t.langInfo = detectTrackLang(t, t.langOverride || null) || t.langInfo || {};
    t.lang = t.langInfo.code; t.langName = t.langInfo.name; t.nativeName = t.langInfo.native;
    // A manual override has to win over per-line detection too, or RTL/fonts stay on the old language.
    if (t.langOverride) (t.lines || []).forEach((l) => { l.lang = t.langInfo.code; });
    state.langInfo = t.langInfo;
    state.lines = t.lines;
    renderLyrics(); renderNowMeta(); renderTrackList(); renderAnalysis(); updateMetaForm(); renderDetectRow();
    state.lastUI.active = -2; drawWave(audioEl.currentTime || 0, state.duration); drawCover(audioEl.currentTime || 0, state.duration);
  }

  function applyLyricsFromEditor(opts = {}) {
    const t = activeTrack(), ta = $('lrcEditor');
    if (!t || !ta) return false;
    const parsed = parseLyricsText(ta.value);
    if (!parsed.entries.length) { toast('<b>No lyric lines found.</b> Add some words or timestamps first.', 'alert', 'error'); return false; }
    if (parsed.meta) {
      let metaChanged = false;
      if (parsed.meta.ti && parsed.meta.ti !== t.title) { t.title = parsed.meta.ti; t.titleNative = parsed.meta.ti; metaChanged = true; }
      if (parsed.meta.ar && parsed.meta.ar !== t.artist) { t.artist = parsed.meta.ar; metaChanged = true; }
      if (parsed.meta.al && parsed.meta.al !== t.album) { t.album = parsed.meta.al; metaChanged = true; }
      if (metaChanged) renderNowMeta();
    }
    if (parsed.mode === 'plain' && !t.bpm && !(t.analysis && t.analysis.bpm)) t.bpm = 96;
    const lines = buildLinesFromParsed(parsed, t);
    t.lines = lines;
    t.lyricsSource = opts.imported ? { source: 'file', name: opts.name || '' } : { source: 'editor' };
    refreshAfterLyricsChange(parsed);
    renderEditor(true);
    const how = parsed.mode === 'lrc' ? 'from timestamps' : parsed.mode === 'srt' ? 'from SRT' : 'auto-timed to the beat grid';
    const wc = lines.some((l) => l.wordsExact) ? ' · exact word timings' : ' · word-by-word karaoke';
    toast(`<b>${lines.length} lines</b> synced ${how}${wc}`, 'check');
    return true;
  }

  function autoTimeEditor() {
    const t = activeTrack(), ta = $('lrcEditor');
    if (!t || !ta) return;
    const entries = extractPlainEntries(ta.value);
    if (!entries.length) { toast('Add a few lyric lines first, then auto-time them.', 'alert', 'error'); return; }
    const lines = autoTimeEntries(entries, t);
    // preserve old metadata by matching previous lines
    const old = (t.lines || []), oldMap = new Map(); old.forEach((l) => oldMap.set(normText(l.text), l));
    const wordBpm = (t.analysis && t.analysis.bpm) || t.bpm || 100;
    t.lines = lines.map((l, i) => {
      const m = oldMap.get(normText(l.text));
      let det = null; try { det = IT.detectLanguage ? IT.detectLanguage(l.text) : null; } catch (e) {}
      const line = { text: l.text, start: l.start, end: l.end, section: l.section || (m && m.section) || '', roman: m ? m.roman || '' : '', translation: m ? m.translation || '' : '', lang: (det && det.code) || t.lang || 'en' };
      attachLineWords(line, { bpm: wordBpm });
      return line;
    });
    const hadSec = t.lines.some((l) => l.section);
    if (hadSec) inheritSections(t.lines); else t.lines.forEach((l, i) => { l.sectionResolved = inferSection(i, t.lines.length); });
    t.lyricsSource = { source: 'editor' };
    refreshAfterLyricsChange();
    renderEditor(true);
    toast(`<b>${t.lines.length} lines</b> auto-timed to the beat grid · word-by-word karaoke`, 'check');
  }

  function stampLyricTime() {
    const ta = $('lrcEditor');
    if (!ta) return;
    ta.focus();
    const s = ta.selectionStart, e = ta.selectionEnd, val = ta.value;
    const stamp = '[' + fmtLrc(audioEl.currentTime || 0) + '] ';
    const before = val.slice(0, s), after = val.slice(e);
    const lineStart = before.lastIndexOf('\n') + 1;
    const prefix = before.slice(lineStart);
    // Empty line / caret right after a leading [mm:ss.xx] → stamp in place.
    // Text already on the line (timed or not) → start a fresh stamped line below it.
    let ins = stamp;
    if (prefix.trim() && !/^\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]\s*$/.test(prefix)) ins = '\n' + stamp;
    ta.value = before + ins + after;
    const pos = before.length + ins.length;
    ta.selectionStart = ta.selectionEnd = pos;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function saveLrcFile() {
    const t = activeTrack();
    if (!t) return;
    const text = toLRC(t.lines || [], t, true);
    downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), slugify(t.title) + '.lrc');
    toast('Saved <b>' + esc(slugify(t.title) + '.lrc') + '</b>', 'check');
  }
  function downloadBlob(blob, filename) {
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url; a.download = filename; a.rel = 'noopener'; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(() => { try { a.remove(); URL.revokeObjectURL(url); } catch (e) {} }, 15000);
  }
  function readFileText(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(fr.error || new Error('Could not read file'));
      fr.readAsText(file, 'utf-8');
    });
  }
  async function importLyricsFile(file, silent) {
    try {
      const text = await readFileText(file);
      const t = activeTrack(); if (!t) return;
      $('lrcEditor').value = text;
      state.editorDirty = false;
      applyLyricsFromEditor({ imported: true, name: file.name });
      if (!silent) toast(`Imported lyrics from <b>${esc(file.name)}</b>`, 'check');
    } catch (err) {
      toast('Could not read that lyrics file.', 'alert', 'error');
    }
  }

  function saveMetaFromForm() {
    const t = activeTrack();
    if (!t) return;
    const title = $('metaTitle').value.trim() || t.title;
    const artist = $('metaArtist').value.trim() || 'Unknown artist';
    const album = $('metaAlbum').value.trim() || t.album || 'Single';
    const lang = $('metaLang').value || t.lang || 'en';
    t.title = title; t.titleNative = title; t.artist = artist; t.album = album;
    if (lang !== t.lang) {
      let det = null; try { det = IT.detectLanguage ? IT.detectLanguage((t.lines || []).map((l) => l.text).join('\n')) : null; } catch (e) {}
      t.langOverride = det && det.code === lang ? null : lang;
      t.lang = lang;
      (t.lines || []).forEach((l) => { l.lang = lang; });
    }
    refreshAfterLyricsChange();
    renderEditor(true); renderNowMeta(); updateMetaForm();
    drawThumbForTrack(t);
    toast('Track details saved', 'check');
  }
  function drawThumbForTrack(t) {
    const cv = qs(`canvas[data-thumb="${CSS.escape(t.id)}"]`);
    if (cv) drawThumb(cv, t);
  }

  /* ── Automatic lyrics finder: embedded tags (on import) → LRCLIB (online) ──
     Never runs silently over existing lyrics: auto lookup only fires for freshly imported
     tracks that arrived without any, and the manual button asks before replacing lines. */
  function lyricsSourceLabel(t) {
    const s = t && t.lyricsSource;
    if (!s) return '';
    if (s.source === 'lrclib') return 'LRCLIB · ' + (s.sync === 'synced' ? 'synced timestamps' : 'auto-timed');
    if (s.source === 'id3-uslt') return 'Embedded ID3 lyrics';
    if (s.source === 'id3-sylt') return 'Embedded ID3 synced lyrics';
    if (s.source === 'mp4-lyr') return 'Embedded MP4 lyrics';
    if (s.source === 'flac-lyrics') return 'Embedded FLAC lyrics';
    if (s.source === 'transcribed') return 'Transcribed on-device' + (s.model ? ' · ' + s.model : '') + (s.langLabel ? ' · ' + s.langLabel : (s.lang ? ' · ' + String(s.lang).toUpperCase() : ''));
    if (s.source === 'ytmusic') return 'YouTube Music' + (s.sync === 'synced' ? ' · synced timestamps' : ' · auto-timed');
    if (s.source === 'file') return 'Lyrics file' + (s.name ? ' · ' + s.name : '');
    if (s.source === 'editor') return 'Edited lyrics';
    return '';
  }
  function renderFindStatus() {
    const note = $('findLyricsNote'), btn = $('btnFindLyrics'), emptyBtn = $('btnEmptyFind'), chk = $('chkAutoFind');
    const tBtn = $('btnTranscribe'), tEmptyBtn = $('btnEmptyTranscribe'), tChk = $('chkAutoTranscribe');
    const langSel = $('selTranscribeLang'), modelSel = $('selTranscribeModel');
    const ytInput = $('txtYtBackend');
    if (chk) chk.checked = !!state.autoFindLyrics;
    if (tChk) tChk.checked = !!state.autoTranscribe;
    if (modelSel && document.activeElement !== modelSel && state.transcribeModel) modelSel.value = state.transcribeModel;
    if (ytInput && document.activeElement !== ytInput) ytInput.value = state.ytMusicBackend || '';
    const t = activeTrack();
    const busy = !!(state.finding && t && state.finding.trackId === t.id);
    const trBusy = !!(state.transcribing && t && state.transcribing.trackId === t.id);
    if (tChk) tChk.disabled = trBusy;
    [btn, emptyBtn].forEach((el) => {
      if (!el) return;
      el.disabled = busy || trBusy;
      el.classList.toggle('is-busy', busy);
      el.setAttribute('aria-busy', busy ? 'true' : 'false');
    });
    [tBtn, tEmptyBtn].forEach((el) => {
      if (!el) return;
      el.disabled = busy && !trBusy;
      el.classList.toggle('is-busy', trBusy);
      el.setAttribute('aria-busy', trBusy ? 'true' : 'false');
      el.title = trBusy ? 'Cancel transcription' : 'Listen to this song on-device with Whisper and write timed lyrics — no upload';
      const lbl = el.querySelector('.btn-label');
      if (lbl) lbl.textContent = trBusy ? 'Cancel' : (el === tEmptyBtn ? 'Transcribe on-device' : 'Transcribe');
    });
    if (langSel) {
      langSel.disabled = trBusy;
      if (document.activeElement !== langSel) langSel.value = t ? (t.transcribeLang || '') : (state.transcribeLang || '');
    }
    if (modelSel) modelSel.disabled = trBusy;
    if (!note) return;
    if (!t) { note.textContent = ''; note.className = 'find-note'; return; }
    if (trBusy) {
      const tr = state.transcribing || {};
      const pct = Math.max(0, Math.min(100, Math.round(Number(tr.pct) || 0)));
      const msg = tr.message || 'Transcribing on-device…';
      note.innerHTML = `<b>Transcribing on-device</b> — ${esc(msg)}<span class="find-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>`;
      note.className = 'find-note is-busy';
      return;
    }
    if (busy) {
      const stage = state.finding && state.finding.stage;
      note.innerHTML = stage === 'ytmusic'
        ? `<b>Searching YouTube Music</b> for “${esc(t.title || 'this song')}”…`
        : `<b>Searching LRCLIB</b> for “${esc(t.title || 'this song')}”…`;
      note.className = 'find-note is-busy';
      return;
    }
    if (t.lines && t.lines.length) {
      const words = !!(t.lines[0] && t.lines[0].words && t.lines[0].words.length);
      const exact = t.lines.some((l) => l.wordsExact);
      const src = lyricsSourceLabel(t);
      note.innerHTML = `<b>${t.lines.length} line${t.lines.length === 1 ? '' : 's'}</b> · ${words ? (exact ? 'exact word' : 'word-by-word') : 'line-by-line'} karaoke${src ? ' · ' + esc(src) : ''}`;
      note.className = 'find-note is-ok';
      return;
    }
    if (t._transcribeError) {
      note.innerHTML = '<b>Auto-transcription didn’t finish</b> — ' + esc(shortAutoError(t._transcribeError)) + ' Press <b>Transcribe</b> to retry.';
      note.className = 'find-note is-warn';
      return;
    }
    let hint = null;
    try { hint = TR && TR.languageHint ? TR.languageHint(t) : null; } catch (e) { hint = null; }
    if (hint && !hint.code && state.transcribeLang) {
      try { hint = TR.languageHint(t, state.transcribeLang); } catch (e) { /* ignore */ }
    }
    if (hint && !hint.code) {
      note.innerHTML = '<b>Pick the singing language</b> above, then press <b>Transcribe</b> — or use Find lyrics / paste lines below.';
      note.className = 'find-note is-warn';
      return;
    }
    note.textContent = 'No lyrics yet — search LRCLIB, transcribe on-device, or paste them below.';
    note.className = 'find-note';
  }

  // Applies found lyrics to any track. Returns true when at least one line was applied.
  function applyFoundLyrics(track, lyrics, meta) {
    if (!track || !lyrics) return false;
    const parsed = parseLyricsText(lyrics);
    if (!parsed.entries.length) return false;
    const ok = setLyricsOnTrack(track, lyrics);
    if (!ok) return false;
    track.lyricsSource = Object.assign({}, meta || {});
    if (track.id === state.activeId) {
      refreshAfterLyricsChange(parsed);
      renderEditor(true);
      renderFindStatus();
    }
    return true;
  }

  async function findLyricsForTrack(track, opts = {}) {
    if (!track) return { status: 'no-track' };
    if (!LF || !LF.findOnline) return { status: 'error', error: 'Lyrics finder unavailable' };
    const auto = !!opts.auto;
    // One lookup/transcription at a time across the whole studio: the busy
    // state is a singleton, so another track's job must not be clobbered.
    if (state.finding && state.finding.trackId !== track.id) return { trackId: track.id, status: 'busy' };
    if (state.transcribing) return { trackId: track.id, status: 'busy' };
    const hadLyricsAtStart = !!(track.lines && track.lines.length);
    const token = (track._findToken || 0) + 1;
    track._findToken = token;
    const clearFinding = () => {
      if (state.finding && state.finding.trackId === track.id && state.finding.token === token) state.finding = null;
    };
    state.finding = { trackId: track.id, token: token, auto: auto, stage: 'lrclib' };
    if (track.id === state.activeId) renderFindStatus();
    let res;
    try {
      res = await LF.findOnline(track, { timeoutMs: opts.timeoutMs || 9000 });
    } catch (e) {
      res = { status: 'error', error: (e && e.message) || 'Lookup failed' };
    }
    if (track._findToken !== token) return Object.assign({ trackId: track.id, superseded: true }, res);
    if (res && res.status === 'found' && res.lyrics) {
      if (state.exporting) {
        clearFinding();
        if (track.id === state.activeId) renderFindStatus();
        return { trackId: track.id, status: 'exporting' };
      }
      // Never overwrite lyrics the user already has: an auto lookup that raced with a manual
      // paste / .lrc import simply steps aside.
      if (!hadLyricsAtStart && !opts.force && track.lines && track.lines.length > 0) {
        clearFinding();
        if (track.id === state.activeId) renderFindStatus();
        return { trackId: track.id, status: 'kept-existing' };
      }
      const meta = {
        source: 'lrclib', sync: res.sync, id: res.id, score: res.meta && res.meta.score,
        foundTitle: res.meta && res.meta.trackName, foundArtist: res.meta && res.meta.artistName
      };
      let applied = false;
      try { applied = applyFoundLyrics(track, res.lyrics, meta); } catch (e) { applied = false; }
      if (applied) {
        clearFinding();
        renderFindStatus();
        drawThumbForTrack(track);
        const how = res.sync === 'synced' ? 'synced timestamps' : 'timed to the beat grid';
        toast(`<b>Lyrics found</b> for “${esc(track.title)}” on LRCLIB — ${how}. Every word lights up as it is sung.`, 'sparkles');
        return Object.assign({ trackId: track.id, status: 'found', lines: track.lines.length }, res);
      }
      res = { status: 'error', error: 'The lyrics that came back could not be read' };
    }
    // Optional local YouTube Music lyrics backend: tried after LRCLIB misses,
    // before the caller falls through to on-device transcription.
    const backendUrl = String(state.ytMusicBackend || '').trim();
    if (!(res && res.status === 'needs-info') && backendUrl && YTM && YTM.findOnline) {
      if (state.finding && state.finding.trackId === track.id) state.finding.stage = 'ytmusic';
      if (track.id === state.activeId) renderFindStatus();
      let yres = null;
      try { yres = await YTM.findOnline(track, { baseUrl: backendUrl, timeoutMs: 15000 }); }
      catch (e) { yres = { status: 'error', error: (e && e.message) || 'YouTube Music lookup failed' }; }
      if (track._findToken !== token) return Object.assign({ trackId: track.id, superseded: true }, yres || {});
      if (yres && yres.status === 'found' && yres.lyrics) {
        if (state.exporting) {
          clearFinding();
          if (track.id === state.activeId) renderFindStatus();
          return { trackId: track.id, status: 'exporting' };
        }
        if (!hadLyricsAtStart && !opts.force && track.lines && track.lines.length > 0) {
          clearFinding();
          if (track.id === state.activeId) renderFindStatus();
          return { trackId: track.id, status: 'kept-existing' };
        }
        const ymeta = {
          source: 'ytmusic', sync: yres.sync, videoId: yres.meta && yres.meta.videoId,
          foundTitle: yres.meta && yres.meta.trackName, foundArtist: yres.meta && yres.meta.artistName
        };
        let applied = false;
        try { applied = applyFoundLyrics(track, yres.lyrics, ymeta); } catch (e) { applied = false; }
        if (applied) {
          clearFinding();
          renderFindStatus();
          drawThumbForTrack(track);
          const how = yres.sync === 'synced' ? 'synced timestamps' : 'timed by Sargam';
          toast(`<b>Lyrics found</b> for “${esc(track.title)}” on YouTube Music — ${how}. Every word lights up as it is sung.`, 'sparkles');
          return Object.assign({ trackId: track.id, status: 'found', lines: track.lines.length }, yres);
        }
      }
    }
    clearFinding();
    if (track.id === state.activeId) renderFindStatus();
    if (res && res.status === 'needs-info') {
      if (!auto) {
        toast('<b>Add the song title first.</b> Open Track details, fill in the title and artist, then press Find lyrics again.', 'alert', 'error');
        if (state.tab !== 'lyrics') setTab('lyrics');
        const md = $('metaDetails');
        if (md && !md.open) { md.open = true; md.classList.add('is-open'); }
        const ti = $('metaTitle'); if (ti) { try { ti.focus(); } catch (e) {} }
      }
      return { trackId: track.id, status: 'needs-info', field: (res && res.field) || 'title' };
    }
    if (res && res.status === 'not-found') {
      if (!auto) {
        const srcs = String(state.ytMusicBackend || '').trim() ? 'on LRCLIB or YouTube Music' : 'on LRCLIB';
        toast(`<b>No lyrics found</b> ${srcs} for “${esc(track.title || 'this song')}”. Try a simpler title / artist, the Transcribe button below, or paste the lines below.`, 'alert', 'error');
      }
      return { trackId: track.id, status: 'not-found' };
    }
    const err = (res && res.error) || 'Lookup failed';
    if (!auto) {
      const offline = /fetch unavailable|failed to fetch|network|load failed|abort|timed? ?out|timeout/i.test(String(err));
      toast(offline
        ? '<b>Lyrics lookup needs a connection.</b> Everything else stays on-device — paste lines or drop an .lrc file meanwhile.'
        : `<b>Lyrics lookup failed.</b> ${esc(err)}`, 'alert', 'error');
    }
    return { trackId: track.id, status: 'error', error: err };
  }

  function findLyricsForActive(opts = {}) {
    const t = activeTrack();
    if (!t) { toast('Load a song first, then find its lyrics.', 'alert', 'error'); return Promise.resolve({ status: 'no-track' }); }
    if (state.exporting) { toast('A render is in progress — find lyrics once it finishes.', 'alert', 'error'); return Promise.resolve({ status: 'busy' }); }
    if (state.finding && state.finding.trackId === t.id) return Promise.resolve({ status: 'busy' });
    if (state.transcribing) {
      if (state.transcribing.trackId !== t.id) toast('Transcription is running on another song — cancel it before finding lyrics.', 'alert', 'error');
      return Promise.resolve({ status: 'busy' });
    }
    if (t.lines && t.lines.length && !opts.force) {
      if (opts.auto) return Promise.resolve({ trackId: t.id, status: 'has-lyrics' });
      let ok = true;
      try { ok = global.confirm(`Replace the current lyrics for “${t.title}” with a fresh search on LRCLIB?`); } catch (e) { ok = false; }
      if (!ok) return Promise.resolve({ trackId: t.id, status: 'cancelled' });
    }
    return findLyricsForTrack(t, opts);
  }

  /* ── On-device transcription (Whisper): file → 16 kHz mono → word-timed Enhanced LRC ──
     Runs only when asked (button) or after the embedded + LRCLIB lookup missed on import.
     Never overwrites existing lyrics silently, never uploads audio, and can be cancelled
     between chunks via a per-track token + AbortController. */
  function cancelTranscribe(trackId) {
    const id = trackId || (state.transcribing && state.transcribing.trackId) || state.activeId;
    const t = state.tracks.find((x) => x.id === id);
    if (!t) return;
    t._transcribeCancelled = true;
    t._transcribeToken = (t._transcribeToken || 0) + 1;
    try { if (t._transcribeAbort) t._transcribeAbort.abort(); } catch (e) { /* ignore */ }
    if (state.transcribing && state.transcribing.trackId === id) state.transcribing = null;
    if (state.activeId === id) renderFindStatus();
  }

  // One-line auto-mode failure summary shown in the find note (no toast spam on import).
  function shortAutoError(errInfo) {
    const kind = errInfo && errInfo.kind;
    if (kind === 'offline') return 'the Whisper model could not be downloaded (no connection?).';
    if (kind === 'unsupported') return 'on-device transcription is not supported in this browser.';
    if (kind === 'decode') return 'this audio could not be decoded for transcription.';
    if (kind === 'no-speech') return 'no singing was detected in this file.';
    if (kind === 'needs-language') return 'the singing language was not known.';
    return 'transcription failed' + (errInfo && errInfo.message ? ' (' + errInfo.message + ')' : '') + '.';
  }

  // Brings the language select into view (exits focus mode / opens the drawer on
  // small screens) before focusing it, so the control is never focused while hidden.
  function focusTranscribeLang(isAuto) {
    try {
      if (document.body.classList.contains('focus-mode') && global.toggleFocus) global.toggleFocus();
      if (window.innerWidth <= 1320 && global.openDrawers) global.openDrawers();
      const sel = $('selTranscribeLang');
      if (sel) sel.focus({ preventScroll: !!isAuto });
    } catch (e) { /* ignore */ }
  }

  function transcribeErrorToast(kind, message, track) {
    if (kind === 'offline') {
      toast('<b>Transcription model could not load.</b> Check your connection — Whisper downloads once and is then cached in this browser. No audio was uploaded.', 'alert', 'error');
    } else if (kind === 'unsupported') {
      toast('<b>Transcription is not supported in this browser.</b> Paste the lyrics or drop an .lrc / .srt file instead.', 'alert', 'error');
    } else if (kind === 'decode') {
      toast('<b>Could not read this audio for transcription.</b> Try an MP3, WAV or M4A file.', 'alert', 'error');
    } else if (kind === 'no-speech') {
      toast('<b>No singing detected.</b> Whisper heard no words in this file — check the language choice above and try again.', 'alert', 'error');
    } else if (kind === 'cancelled') {
      toast('Transcription cancelled.', 'alert', 'error');
    } else {
      toast('<b>Transcription failed.</b> ' + esc(message || 'Something went wrong while listening to the song.'), 'alert', 'error');
    }
  }

  async function transcribeForTrack(track, opts = {}) {
    if (!track) return { status: 'no-track' };
    const auto = !!opts.auto;
    if (state.exporting) {
      if (!auto) toast('A render is in progress — transcribe once it finishes.', 'alert', 'error');
      return { trackId: track.id, status: 'busy' };
    }
    if (!TR || !TR.transcribeFile) {
      if (!auto) toast('<b>On-device transcription is unavailable.</b> Paste the lyrics or drop an .lrc / .srt file instead.', 'alert', 'error');
      return { trackId: track.id, status: 'unsupported' };
    }
    if (!track.file) {
      if (!auto) toast('<b>Transcription needs an imported audio file.</b> The demos are synthesised in your browser and already carry their lyrics — import an MP3/WAV/M4A to transcribe it.', 'alert', 'error');
      return { trackId: track.id, status: 'no-audio' };
    }
    if (!state.tracks.includes(track)) return { trackId: track.id, status: 'gone' };
    if (track._transcribeSettling) {
      if (!auto) toast('The previous transcription is still wrapping up — try again in a moment.', 'alert', 'error');
      return { trackId: track.id, status: 'busy' };
    }
    if (state.transcribing) {
      if (!auto) {
        const bt = state.tracks.find((x) => x.id === state.transcribing.trackId);
        toast('Transcription is already running' + (bt ? ' for “' + esc(bt.title) + '”' : '') + ' — cancel it before starting another.', 'alert', 'error');
      }
      return { trackId: track.id, status: 'busy' };
    }
    if (state.finding) {
      if (!auto) toast('The LRCLIB lookup is still running — one thing at a time.', 'alert', 'error');
      return { trackId: track.id, status: 'busy' };
    }
    // Resolve the language BEFORE any replace confirmation, so an unsupported
    // choice surfaces once. Precedence: explicit pick (opts.lang /
    // track.transcribeLang) -> confident metadata guess -> detected language
    // -> the saved default. The saved default must never override a confident guess.
    let hint = null;
    try { hint = TR.languageHint ? TR.languageHint(track, opts.lang || null) : null; } catch (e) { hint = null; }
    if (!hint || !hint.code) {
      const saved = opts.lang || state.transcribeLang || '';
      if (saved) { try { hint = TR.languageHint(track, saved); } catch (e) { hint = null; } }
    }
    if (!hint || !hint.code) {
      // Auto imports must not stall waiting for a language pick: proceed with
      // the detector's best guess (it is labelled in the source note, and the
      // user can re-transcribe in another language if it sounds wrong).
      // Manual Transcribe still asks first — guessing is auto-chain only.
      if (auto && TR.mapLanguage) {
        try {
          const det = IT.detectLanguage ? IT.detectLanguage([track.title, track.artist, track.album].filter(Boolean).join(' ')) : null;
          const mapped = det && det.code ? TR.mapLanguage(det.code) : null;
          if (mapped && mapped.code) hint = { requested: det.code, code: mapped.code, supported: true, mapped: !!mapped.mapped, source: 'auto-guess', needsLanguage: false };
        } catch (e) { /* ignore */ }
      }
    }
    if (!hint || !hint.code) {
      track._transcribeNeedsLang = true;
      if (!auto) {
        toast('<b>Pick the singing language first.</b> Choose it above, then press Transcribe — Whisper needs the language for accurate Tamil/Hindi/Urdu words.', 'alert', 'error');
        if (state.tab !== 'lyrics') setTab('lyrics');
        focusTranscribeLang(false);
      } else if (track.id === state.activeId) {
        renderFindStatus();
        if (state.tab === 'lyrics' && !state.editorDirty) focusTranscribeLang(true);
      }
      return { trackId: track.id, status: 'needs-language' };
    }
    track._transcribeNeedsLang = false;
    const hadLyricsAtStart = !!(track.lines && track.lines.length);
    if (hadLyricsAtStart && !opts.force) {
      if (auto) return { trackId: track.id, status: 'has-lyrics' };
      let ok = true;
      try { ok = global.confirm('Replace the current lyrics for “' + track.title + '” with a fresh on-device transcription?'); } catch (e) { ok = false; }
      if (!ok) return { trackId: track.id, status: 'cancelled' };
    }
    const modelKey = opts.model || state.transcribeModel || 'base';
    const token = (track._transcribeToken || 0) + 1;
    track._transcribeToken = token;
    track._transcribeCancelled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    track._transcribeAbort = controller;
    // Cancellation is cooperative (checked between chunks): the UI may go idle
    // immediately, but the track stays "settling" until the old promise ends,
    // so a restart cannot overlap a cancelled decode/inference.
    track._transcribeSettling = true;
    delete track._transcribeError;
    state.transcribing = {
      trackId: track.id, token: token, auto: auto, stage: 'loading-model', pct: 0,
      message: 'Preparing…', lang: hint.code, model: modelKey, startedAt: Date.now()
    };
    if (track.id === state.activeId) renderFindStatus();
    const isCancelled = () => !!(track._transcribeCancelled || track._transcribeToken !== token || (controller && controller.aborted));
    const clearTranscribing = () => {
      track._transcribeSettling = false;
      if (state.transcribing && state.transcribing.trackId === track.id && state.transcribing.token === token) state.transcribing = null;
    };
    let lastProgRender = 0;
    const onProgress = (p) => {
      if (track._transcribeToken !== token) return;
      if (state.transcribing && state.transcribing.trackId === track.id && state.transcribing.token === token) {
        const stageChanged = !!(p.stage && p.stage !== state.transcribing.stage);
        state.transcribing.stage = p.stage || state.transcribing.stage;
        state.transcribing.pct = p.pct != null ? p.pct : state.transcribing.pct;
        if (p.message) state.transcribing.message = p.message;
        if (track.id === state.activeId) {
          const now = Date.now();
          if (stageChanged || now - lastProgRender >= 400) { lastProgRender = now; renderFindStatus(); }
        }
      }
    };
    let res = null;
    let errInfo = null;
    try {
      res = await TR.transcribeFile(track.file, {
        language: hint.code, model: modelKey,
        device: state.transcribeDevice || 'auto',
        onProgress: onProgress, isCancelled: isCancelled,
        signal: controller ? controller.signal : null
      });
    } catch (e) {
      errInfo = TR.formatError ? TR.formatError(e) : { kind: 'model', message: (e && e.message) || 'Transcription failed' };
    }
    if (isCancelled() || track._transcribeToken !== token) {
      clearTranscribing();
      if (track.id === state.activeId) renderFindStatus();
      return { trackId: track.id, status: 'cancelled' };
    }
    if (!state.tracks.includes(track)) {
      clearTranscribing();
      return { trackId: track.id, status: 'gone' };
    }
    if (state.exporting) {
      clearTranscribing();
      return { trackId: track.id, status: 'exporting' };
    }
    if (!res || !res.lrc || errInfo) {
      clearTranscribing();
      track._transcribeError = errInfo || { kind: 'model', message: 'Transcription failed' };
      if (track.id === state.activeId) renderFindStatus();
      const kind = errInfo ? errInfo.kind : 'model';
      if (!auto) transcribeErrorToast(kind === 'cancelled' ? 'cancelled' : kind, errInfo && errInfo.message, track);
      return { trackId: track.id, status: kind, error: errInfo && errInfo.message };
    }
    // Never overwrite lyrics that arrived while transcription was running.
    if (!hadLyricsAtStart && !opts.force && track.lines && track.lines.length > 0) {
      clearTranscribing();
      if (track.id === state.activeId) renderFindStatus();
      return { trackId: track.id, status: 'kept-existing' };
    }
    const langMeta = (hint.requested && IT.getLanguage) ? (IT.getLanguage(hint.requested) || IT.getLanguage(hint.code)) : (IT.getLanguage ? IT.getLanguage(hint.code) : null);
    const langLabel = (langMeta && langMeta.name) || hint.code;
    let applied = false;
    try {
      applied = applyFoundLyrics(track, res.lrc, {
        source: 'transcribed', model: res.modelLabel || modelKey,
        lang: hint.code, langLabel: langLabel, wordsExact: !!res.wordsExact
      });
    } catch (e) { applied = false; }
    clearTranscribing();
    if (applied) {
      track._transcribeNeedsLang = false;
      renderFindStatus();
      drawThumbForTrack(track);
      toast('<b>Lyrics transcribed</b> for “' + esc(track.title) + '” — ' + (res.wordsExact ? 'every word timed as sung' : 'lines timed to the song') + ' (' + esc(langLabel) + '). Review or edit them below.', 'mic');
      return { trackId: track.id, status: 'transcribed', lines: track.lines.length, wordsExact: !!res.wordsExact };
    }
    track._transcribeError = { kind: 'model', message: 'The transcription could not be read' };
    if (auto && track.id === state.activeId) renderFindStatus();
    if (!auto) toast('<b>The transcription could not be read.</b> Please try again or paste the lyrics below.', 'alert', 'error');
    return { trackId: track.id, status: 'error' };
  }

  function transcribeForActive(opts = {}) {
    const t = activeTrack();
    if (!t) { toast('Load a song first, then transcribe it.', 'alert', 'error'); return Promise.resolve({ status: 'no-track' }); }
    if (state.exporting) { toast('A render is in progress — transcribe once it finishes.', 'alert', 'error'); return Promise.resolve({ status: 'busy' }); }
    if (state.transcribing) {
      if (state.transcribing.trackId === t.id) {
        cancelTranscribe(t.id);
        return Promise.resolve({ trackId: t.id, status: 'cancelled' });
      }
      const bt = state.tracks.find((x) => x.id === state.transcribing.trackId);
      toast('Transcription is already running' + (bt ? ' for “' + esc(bt.title) + '”' : '') + ' — cancel it before starting another.', 'alert', 'error');
      return Promise.resolve({ status: 'busy' });
    }
    if (t._transcribeSettling) { toast('The previous transcription is still wrapping up — try again in a moment.', 'alert', 'error'); return Promise.resolve({ status: 'busy' }); }
    if (state.finding) return Promise.resolve({ status: 'busy' });
    return transcribeForTrack(t, opts);
  }

  // Import-time chain step: after embedded lyrics + LRCLIB both missed.
  function autoTranscribeIfNeeded(track) {
    if (!track || track.isDemo) return Promise.resolve({ status: 'skipped' });
    if (!state.tracks.includes(track)) return Promise.resolve({ status: 'gone' });
    if (track.lines && track.lines.length) return Promise.resolve({ trackId: track.id, status: 'has-lyrics' });
    if (!state.autoTranscribe) return Promise.resolve({ trackId: track.id, status: 'off' });
    return transcribeForTrack(track, { auto: true });
  }

  /* ── Exports ── */
  global.SargamApp = global.SargamApp || {};
  global.SargamApp.parseLyricsText = parseLyricsText;
  global.SargamApp.stripLyricMarkup = stripLyricMarkup;
  global.SargamApp.extractPlainEntries = extractPlainEntries;
  global.SargamApp.autoTimeEntries = autoTimeEntries;
  global.SargamApp.inferSection = inferSection;
  global.SargamApp.buildLinesFromParsed = buildLinesFromParsed;
  global.SargamApp.toLRC = toLRC;
  global.SargamApp.renderEditor = renderEditor;
  global.SargamApp.applyLyricsFromEditor = applyLyricsFromEditor;
  global.SargamApp.autoTimeEditor = autoTimeEditor;
  global.SargamApp.stampLyricTime = stampLyricTime;
  global.SargamApp.saveLrcFile = saveLrcFile;
  global.SargamApp.importLyricsFile = importLyricsFile;
  global.SargamApp.saveMetaFromForm = saveMetaFromForm;
  global.SargamApp.refreshAfterLyricsChange = refreshAfterLyricsChange;
  global.SargamApp.readFileText = readFileText;
  global.SargamApp.downloadBlob = downloadBlob;
  global.SargamApp.drawThumbForTrack = drawThumbForTrack;
  global.SargamApp.parseSrtBlock = parseSrtBlock;
  global.SargamApp.tsToSeconds = tsToSeconds;
  global.SargamApp.sectionFromBracket = sectionFromBracket;
  global.SargamApp.attachLineWords = attachLineWords;
  global.SargamApp.renderFindStatus = renderFindStatus;
  global.SargamApp.lyricsSourceLabel = lyricsSourceLabel;
  global.SargamApp.applyFoundLyrics = applyFoundLyrics;
  global.SargamApp.findLyricsForTrack = findLyricsForTrack;
  global.SargamApp.findLyricsForActive = findLyricsForActive;
  global.SargamApp.transcribeForTrack = transcribeForTrack;
  global.SargamApp.transcribeForActive = transcribeForActive;
  global.SargamApp.cancelTranscribe = cancelTranscribe;
  global.SargamApp.autoTranscribeIfNeeded = autoTranscribeIfNeeded;

  // Also expose as individual globals for HTML onclick handlers
  global.parseLyricsText = parseLyricsText;
  global.stripLyricMarkup = stripLyricMarkup;
  global.extractPlainEntries = extractPlainEntries;
  global.autoTimeEntries = autoTimeEntries;
  global.inferSection = inferSection;
  global.buildLinesFromParsed = buildLinesFromParsed;
  global.toLRC = toLRC;
  global.renderEditor = renderEditor;
  global.applyLyricsFromEditor = applyLyricsFromEditor;
  global.autoTimeEditor = autoTimeEditor;
  global.stampLyricTime = stampLyricTime;
  global.saveLrcFile = saveLrcFile;
  global.importLyricsFile = importLyricsFile;
  global.saveMetaFromForm = saveMetaFromForm;
  global.refreshAfterLyricsChange = refreshAfterLyricsChange;
  global.readFileText = readFileText;
  global.downloadBlob = downloadBlob;
  global.drawThumbForTrack = drawThumbForTrack;
  global.parseSrtBlock = parseSrtBlock;
  global.tsToSeconds = tsToSeconds;
  global.sectionFromBracket = sectionFromBracket;
  global.attachLineWords = attachLineWords;
  global.renderFindStatus = renderFindStatus;
  global.lyricsSourceLabel = lyricsSourceLabel;
  global.applyFoundLyrics = applyFoundLyrics;
  global.findLyricsForTrack = findLyricsForTrack;
  global.findLyricsForActive = findLyricsForActive;
  global.transcribeForTrack = transcribeForTrack;
  global.transcribeForActive = transcribeForActive;
  global.cancelTranscribe = cancelTranscribe;
  global.autoTranscribeIfNeeded = autoTranscribeIfNeeded;

  if (typeof module !== 'undefined' && module.exports) module.exports = global.SargamApp;
})(typeof window !== 'undefined' ? window : globalThis);