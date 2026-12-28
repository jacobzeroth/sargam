/* ═══ 05 · Imports: files, ID3 tags & cover art, removal ═══ */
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
  function findLyricsForTrack(track, opts) { if (global.findLyricsForTrack) return global.findLyricsForTrack(track, opts); }
  function renderFindStatus() { if (global.renderFindStatus) global.renderFindStatus(); }
  function autoTranscribeIfNeeded(track) { if (global.autoTranscribeIfNeeded) return global.autoTranscribeIfNeeded(track); }
  function cancelTranscribe(trackId) { if (global.cancelTranscribe) global.cancelTranscribe(trackId); }

  function decodeId3Text(bytes) {
    if (!bytes || !bytes.length) return '';
    const enc = bytes[0];
    const body = bytes.subarray(1);
    let str = '';
    try {
      if (enc === 0) str = new TextDecoder('iso-8859-1').decode(body);
      else if (enc === 1) str = new TextDecoder('utf-16').decode(body);
      else if (enc === 2) str = new TextDecoder('utf-16be').decode(body);
      else str = new TextDecoder('utf-8').decode(body);
    } catch (e) { str = ''; }
    return str.replace(/\u0000+$/g, '').replace(/\u0000/g, ' / ').replace(/^\ufeff/, '').trim();
  }
  const ID3_GENRES = ['Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop', 'Jazz', 'Metal', 'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae', 'Rock', 'Techno', 'Industrial', 'Alternative', 'Ska', 'Death Metal', 'Pranks', 'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk', 'Fusion', 'Trance', 'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip', 'Gospel', 'Noise', 'AlternRock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative', 'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic', 'Darkwave', 'Techno-Industrial', 'Electronic', 'Pop-Folk', 'Eurodance', 'Dream', 'Southern Rock', 'Comedy', 'Cult', 'Gangsta', 'Top 40', 'Christian Rap', 'Pop/Funk', 'Jungle', 'Native American', 'Cabaret', 'New Wave', 'Psychedelic', 'Rave', 'Showtunes', 'Trailer', 'Lo-Fi', 'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock', 'Folk', 'Folk-Rock', 'National Folk', 'Swing', 'Fast Fusion', 'Bebop', 'Latin', 'Revival', 'Celtic', 'Bluegrass', 'Avantgarde', 'Gothic Rock', 'Progressive Rock', 'Psychedelic Rock', 'Symphonic Rock', 'Slow Rock', 'Big Band', 'Chorus', 'Easy Listening', 'Acoustic', 'Humour', 'Speech', 'Chanson', 'Opera', 'Chamber Music', 'Sonata', 'Symphony', 'Booty Bass', 'Primus', 'Porn Groove', 'Satire', 'Slow Jam', 'Club', 'Tango', 'Samba', 'Folklore', 'Ballad', 'Power Ballad', 'Rhythmic Soul', 'Freestyle', 'Duet', 'Punk Rock', 'Drum Solo', 'A capella', 'Euro-House', 'Dance Hall', 'Goa', 'Drum & Bass', 'Club-House', 'Hardcore', 'Terror', 'Indie', 'BritPop'];
  function decodeGenre(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    const ref = s.match(/^\((\d+)\)(.*)$/);
    if (ref) {
      const name = (ref[2] || '').trim();
      if (name) return name;
      return ID3_GENRES[+ref[1]] || '';
    }
    if (/^\d+$/.test(s)) return ID3_GENRES[+s] || '';
    return s;
  }
  function parseID3(buffer) {
    const u8 = new Uint8Array(buffer), len = u8.length, out = {};
    if (len < 10 || u8[0] !== 0x49 || u8[1] !== 0x44 || u8[2] !== 0x33) return out;
    const ver = u8[3];
    if (ver < 2 || ver > 4) return out;
    const tagSize = ((u8[6] & 0x7f) << 21) | ((u8[7] & 0x7f) << 14) | ((u8[8] & 0x7f) << 7) | (u8[9] & 0x7f);
    const end = Math.min(len, 10 + tagSize);
    let pos = 10;
    const readBE = (p) => ((u8[p] << 24) | (u8[p + 1] << 16) | (u8[p + 2] << 8) | u8[p + 3]) >>> 0;
    const readSS = (p) => ((u8[p] & 0x7f) << 21) | ((u8[p + 1] & 0x7f) << 14) | ((u8[p + 2] & 0x7f) << 7) | (u8[p + 3] & 0x7f);
    let guard = 0;
    while (pos + 10 <= end && guard++ < 400) {
      let id, fsize, hdr = 10;
      if (ver === 2) {
        id = String.fromCharCode(u8[pos], u8[pos + 1], u8[pos + 2]);
        fsize = (u8[pos + 3] << 16) | (u8[pos + 4] << 8) | u8[pos + 5]; hdr = 6;
      } else {
        id = String.fromCharCode(u8[pos], u8[pos + 1], u8[pos + 2], u8[pos + 3]);
        fsize = ver === 4 ? readSS(pos + 4) : readBE(pos + 4);
      }
      if (!/^[A-Z0-9]{3,4}$/.test(id) || !fsize || pos + hdr + fsize > len) break;
      const body = u8.subarray(pos + hdr, pos + hdr + fsize);
      if (id === 'TIT2' || id === 'TT2') out.title = decodeId3Text(body);
      else if (id === 'TPE1' || id === 'TP1') out.artist = decodeId3Text(body);
      else if (id === 'TALB' || id === 'TAL') out.album = decodeId3Text(body);
      else if (id === 'TYER' || id === 'TDRC' || id === 'TYE') out.year = (decodeId3Text(body).match(/\d{4}/) || [''])[0];
      else if (id === 'TCON' || id === 'TCO') out.genre = decodeGenre(decodeId3Text(body));
      else if ((id === 'APIC' || id === 'PIC') && body.length > 40) {
        try {
          let p = 1; let mime = ''; const enc = body[0];
          if (id === 'PIC') { mime = 'image/' + String.fromCharCode(body[1], body[2], body[3]).toLowerCase(); p = 4; }
          else { const s0 = p; while (p < body.length && body[p] !== 0) p++; mime = new TextDecoder('iso-8859-1').decode(body.subarray(s0, p)); p++; }
          p++; // picture type
          if (enc === 1 || enc === 2) { while (p + 1 < body.length && !(body[p] === 0 && body[p + 1] === 0)) p += 2; p += 2; }
          else { while (p < body.length && body[p] !== 0) p++; p++; }
          if (p < body.length - 64) {
            const img = body.subarray(p);
            out.picture = { mime: /^image\//i.test(mime) ? mime : 'image/jpeg', bytes: img.slice() };
          }
        } catch (e) { /* ignore malformed picture */ }
      }
      pos += hdr + fsize;
    }
    return out;
  }
  function loadImage(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }
  function refreshThumbsAndCovers(urlsToRevoke) {
    // redraw thumbnails with current covers/palettes
    state.tracks.forEach((t) => drawThumbForTrack(t));
    drawCover(audioEl.currentTime || 0, state.duration);
  }
  async function attachCover(track, file) {
    if (!track || !file) return;
    if (!/^image\//.test(file.type || '') && !/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name || '')) return;
    try {
      const url = URL.createObjectURL(file);
      const img = await loadImage(url);
      if (!img) { URL.revokeObjectURL(url); toast('That image could not be read.', 'alert', 'error'); return; }
      if (track.coverUrl && track.coverUrl.startsWith('blob:')) URL.revokeObjectURL(track.coverUrl);
      track.coverUrl = url; track.coverImgEl = img;
      refreshThumbsAndCovers();
      if (state.modal === 'render' && !state.run) drawRenderPoster();
      toast('Cover art updated', 'check');
    } catch (e) { toast('Could not attach that cover image.', 'alert', 'error'); }
  }
  function setLyricsOnTrack(track, text) {
    const parsed = parseLyricsText(text);
    if (!parsed.entries.length) return false;
    if (parsed.meta) {
      if (parsed.meta.ti) { track.title = parsed.meta.ti; track.titleNative = parsed.meta.ti; }
      if (parsed.meta.ar) track.artist = parsed.meta.ar;
      if (parsed.meta.al) track.album = parsed.meta.al;
    }
    track.lines = buildLinesFromParsed(parsed, track);
    track._plainSource = parsed.mode === 'plain' ? text : null;
    // detectTrackLang() treats track.lang as the preferred code, so seed it with the detected
    // language first (a fresh upload starts as 'en'); otherwise Tamil/Hindi files stay 'en'.
    if (!track.langOverride) {
      let fresh = null;
      try { fresh = IT.detectLanguage ? IT.detectLanguage(track.lines.map((l) => l.text).join('\n')) : null; } catch (e) { /* ignore */ }
      if (fresh && fresh.code) track.lang = fresh.code;
    }
    track.langInfo = detectTrackLang(track, track.langOverride || null);
    track.lang = track.langInfo.code; track.langName = track.langInfo.name; track.nativeName = track.langInfo.native;
    return true;
  }
  async function importAudioFile(file, extras = {}) {
    if (!file) return;
    const id = 'up-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 46656).toString(36);
    let tags = {}, embedded = null;
    try {
      const extM = /\.([^.]+)$/.exec(file.name || '');
      const ext = (extM ? extM[1] : '').toLowerCase();
      const isMp3 = ext === 'mp3' || file.type === 'audio/mpeg' || file.type === 'audio/mp3';
      const headBytes = await file.slice(0, Math.min(file.size, 3000000)).arrayBuffer();
      if (isMp3) tags = parseID3(headBytes);
      // Lyrics embedded in the file's metadata (ID3 USLT/SYLT, MP4 ©lyr, FLAC VORBIS_COMMENT):
      // read locally, before any upload or network lookup.
      if (LF.extractEmbeddedLyrics) {
        const hint = ({ mp3: 'mp3', m4a: 'm4a', mp4: 'mp4', m4b: 'mp4', flac: 'flac', ogg: 'ogg', oga: 'ogg', opus: 'ogg' })[ext] || (isMp3 ? 'mp3' : 'auto');
        let input = headBytes;
        if (hint !== 'mp3' && file.size > headBytes.byteLength) {
          // MP4 stores moov at either end; sample the tail too so non-faststart files still resolve.
          const tail = await file.slice(Math.max(0, file.size - 2000000), file.size).arrayBuffer();
          input = [headBytes, tail];
        }
        embedded = LF.extractEmbeddedLyrics(input, { hint: hint });
      }
    } catch (e) { console.warn('Tag / embedded lyrics parse skipped', e); }
    const base = stripExt(file.name);
    const fileMeta = titleArtistFromFilename(file.name);
    const title = (String(tags.title || '').trim() || fileMeta.title || titleFromFilename(file.name) || 'Untitled song').trim();
    const track = {
      id, isDemo: false, source: 'upload', title, titleNative: title,
      artist: (String(tags.artist || '').trim() || fileMeta.artist || 'Unknown artist'), album: (String(tags.album || '').trim() || 'Single'),
      year: tags.year || new Date().getFullYear(), genre: (String(tags.genre || '').trim() || 'Imported'),
      lang: 'en', langName: 'English', nativeName: 'English', langOverride: null,
      sound: '', bpm: null, rootPc: 0, mode: '', keyLabel: '', mood: '', moodLine: 'Imported track',
      paletteId: null, motif: MOTIFS[hashStr(id + base) % MOTIFS.length], description: '',
      lines: [], audioUrl: URL.createObjectURL(file), file, coverUrl: null, coverImgEl: null,
      analysis: null, langInfo: null, ready: false, duration: 0
    };
    if (tags.picture && tags.picture.bytes) {
      try {
        const blob = new Blob([tags.picture.bytes], { type: tags.picture.mime || 'image/jpeg' });
        track.coverUrl = URL.createObjectURL(blob);
        track.coverImgEl = await loadImage(track.coverUrl);
      } catch (e) { /* ignore */ }
    }
    if (extras.imageFile) {
      const imgUrl = URL.createObjectURL(extras.imageFile);
      const img = await loadImage(imgUrl);
      if (img) { if (track.coverUrl) URL.revokeObjectURL(track.coverUrl); track.coverUrl = imgUrl; track.coverImgEl = img; }
    }
    if (extras.lyricsFile) {
      try {
        const text = await readFileText(extras.lyricsFile);
        if (setLyricsOnTrack(track, text)) track.lyricsSource = { source: 'file', name: extras.lyricsFile.name || '' };
      } catch (e) { /* ignore */ }
    } else if (embedded && embedded.text) {
      // Embedded metadata lyrics win over an online lookup — they travel with the file itself.
      try {
        if (setLyricsOnTrack(track, embedded.text)) track.lyricsSource = { source: embedded.format, mode: embedded.mode };
      } catch (e) { /* ignore */ }
    }
    // A metadata language guess for auto-transcription (confidence-gated when
    // used). The saved default language is deliberately NOT seeded onto the
    // track: it must rank below a confident guess, never override it.
    track.transcribeLang = null;
    try {
      const guess = IT.detectLanguage ? IT.detectLanguage([title, track.artist, track.album, file.name].join(' ')) : null;
      if (guess && guess.code) track.transcribeAutoLang = { code: guess.code, confidence: guess.confidence || 0, method: guess.method || '' };
    } catch (e) { /* ignore */ }
    if (!track.lines.length) {
      track.langInfo = detectTrackLang(track);
      track.lang = track.langInfo.code; track.langName = track.langInfo.name; track.nativeName = track.langInfo.native;
    }
    const hadLyrics = !!track.lines.length;
    state.tracks.unshift(track);
    renderTrackList();
    await selectTrack(track.id, { play: true });
    const after = state.tracks.find((t) => t.id === id);
    if (after) {
      if (after.ready) toast(`<b>${esc(after.title)}</b> imported — analysed on-device${hadLyrics ? ' with lyrics' : ''}`, 'check');
      if (!after.lines.length) {
        setTab('lyrics'); drawCover(audioEl.currentTime || 0, state.duration);
        // Automatic lyrics chain: only for imports with no lyrics at all, never for demos
        // or files that already carry / were given lyrics. Embedded tags were already read
        // above; LRCLIB is next; if that also misses, Whisper transcribes the audio itself.
        const tryAutoTranscribe = () => {
          if (!state.tracks.includes(after)) return;
          if (after.lines && after.lines.length) return;
          Promise.resolve(autoTranscribeIfNeeded(after)).catch(() => {});
        };
        const runAutoChain = () => {
          if (!state.tracks.includes(after)) return;
          if (after.lines && after.lines.length) return;
          if (state.autoFindLyrics) {
            Promise.resolve(findLyricsForTrack(after, { auto: true })).then(tryAutoTranscribe).catch(tryAutoTranscribe);
          } else {
            tryAutoTranscribe();
          }
        };
        if (after.ready) {
          runAutoChain();
        } else {
          // Analysis was superseded (e.g. the user clicked another track while
          // this one decoded), leaving ready=false. Wait for the track to become
          // ready — or go away — instead of silently skipping the chain forever.
          const startedAt = Date.now();
          const iv = setInterval(() => {
            const cur = state.tracks.find((t) => t.id === id);
            if (!cur) { clearInterval(iv); return; }
            if (cur.ready) { clearInterval(iv); runAutoChain(); }
            else if (Date.now() - startedAt > 90000) clearInterval(iv);
          }, 500);
        }
      }
    }
  }
  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length || state.exporting) return;
    const audioRe = /\.(mp3|wav|wave|m4a|mp4|aac|ogg|oga|flac|opus|webm|weba|aiff?|caf)$/i;
    const lyrRe = /\.(lrc|srt|txt|text)$/i;
    const imgRe = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;
    const isAudio = (f) => (f.type && f.type.startsWith('audio/')) || audioRe.test(f.name);
    const isLyrics = (f) => !isAudio(f) && (lyrRe.test(f.name) || (f.type && f.type.startsWith('text/')));
    const isImage = (f) => !isAudio(f) && !isLyrics(f) && ((f.type && f.type.startsWith('image/')) || imgRe.test(f.name));
    const audioFiles = files.filter(isAudio), lyrFiles = files.filter(isLyrics), imgFiles = files.filter(isImage);
    const t = activeTrack();
    if (!audioFiles.length) {
      if (lyrFiles.length && t) {
        if (t.isDemo) toast('Lyrics applied to the current song — the original lyrics can be restored by picking another original.', 'check');
        await importLyricsFile(lyrFiles[0]);
        if (state.tab !== 'lyrics') setTab('lyrics');
      }
      if (imgFiles.length && t) await attachCover(t, imgFiles[0]);
      if (!t && !lyrFiles.length && !imgFiles.length) toast('Those files are not audio, lyrics or images.', 'alert', 'error');
      else if (!t) toast('Load a song first, then add lyrics or cover art.', 'alert', 'error');
      return;
    }
    for (const af of audioFiles) {
      const base = stripExt(af.name).toLowerCase();
      const lyr = lyrFiles.find((f) => stripExt(f.name).toLowerCase() === base) || (lyrFiles.length === 1 ? lyrFiles[0] : null);
      const img = imgFiles.find((f) => stripExt(f.name).toLowerCase() === base) || (imgFiles.length === 1 ? imgFiles[0] : null);
      await importAudioFile(af, { lyricsFile: lyr, imageFile: img });
      break;
    }
  }
  function removeTrack(id, silent) {
    if (state.exporting) { toast('A render is in progress — cancel it before removing songs', 'alert', 'error'); return; }
    const idx = state.tracks.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const t = state.tracks[idx];
    if (t.isDemo) return;
    cancelTranscribe(id);
    const wasActive = state.activeId === id;
    try { if (t.coverUrl) URL.revokeObjectURL(t.coverUrl); } catch (e) {}
    state.tracks.splice(idx, 1);
    if (wasActive) {
      audioEl.pause();
      audioEl.removeAttribute('src'); audioEl.dataset.trackId = ''; audioEl.load();
      state.activeId = null; state.lines = []; state.analysis = null; state.langInfo = null; state.duration = 0;
      const next = state.tracks.find((x) => x.isDemo) || state.tracks[0] || null;
      renderTrackList();
      if (next) selectTrack(next.id, { play: false });
      else { showEmptyStage(); }
      setTimeout(() => { try { if (t.audioUrl) URL.revokeObjectURL(t.audioUrl); } catch (e) {} }, 800);
    } else {
      renderTrackList();
    }
    if (!silent) toast(`Removed <b>${esc(t.title)}</b>`, 'check');
  }
  function showEmptyStage() {
    document.title = 'Sargam — Lyric Film Studio';
    $('nowTitle').textContent = 'Your studio is empty';
    $('nowArtist').textContent = 'Drop a song to begin';
    $('lyricsTrack').innerHTML = '';
    $('lyricsEmpty').hidden = false;
    $('lyricKicker').textContent = 'No song'; $('lyricCounter').textContent = 'Import audio to start';
    $('analysisContent').innerHTML = `<div class="analysis-error">Import a song and Sargam will measure its tempo, key, mood, structure and language right here.</div>`;
    state.lastUI.active = -2;
    renderFindStatus();
  }
  function drawRenderPoster() { if (global.drawRenderPoster) global.drawRenderPoster(); }
  function setTab(name) { if (global.setTab) global.setTab(name); }
  function titleFromFilename(name) {
    return stripExt(name).replace(/[_]+/g, ' ').replace(/\s*-\s*/g, ' – ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase()) || 'Untitled song';
  }
  function stripExt(name) { return String(name || '').replace(/\.[^.]+$/, ''); }

  /* ── Download-filename cleaning ──
     YouTube/Shorts downloads arrive as e.g.
     "YTSave.to_Shorts_Media_lqXHjiswDw4_Aeroplane-PaalDabba-ThinkIndie_008_vbr.mp3".
     Searching LRCLIB with that garbage title always misses (and the language
     guess stalls), so derive a clean title/artist for filename-only imports.
     ID3 tags always win when present; this only shapes the fallback. */
  const MEDIA_JUNK_WORDS = new Set(['ytsave', 'ytsaveto', 'ytmp3', 'y2mate', 'youtube', 'yt', 'shorts', 'short', 'media', 'mp3', 'official', 'video', 'audio', 'lyrics', 'lyric', 'status', 'thinkindie', 'vbr', '128k', '256k', '320k', 'hq', 'hd', '4k', '8d', 'sped', 'up', 'reverb', 'slowed', 'lofi']);
  function isMediaJunkWord(tok) {
    const t = String(tok || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!t) return true;
    if (MEDIA_JUNK_WORDS.has(t)) return true;
    // Random download id: long mixed-case alphanumeric with digits, e.g. lqXHjiswDw4
    const raw = String(tok || '');
    if (raw.length >= 9 && /[0-9]/.test(raw) && /[a-z]/.test(raw) && /[A-Z]/.test(raw)) return true;
    return false;
  }
  function splitCamelWords(s) {
    return String(s || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  }
  function smartCaseWords(s) {
    const str = String(s || '');
    return (str === str.toLowerCase() || str === str.toUpperCase()) ? str.replace(/\b\w/g, (c) => c.toUpperCase()) : str;
  }
  function titleArtistFromFilename(name) {
    const fallback = { title: titleFromFilename(name), artist: '' };
    try {
      const base = stripExt(name).replace(/[\uFE0F\u200B-\u200D\u2060]/g, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (!base) return fallback;
      const toks = base.split(' ').filter(Boolean);
      const isEdgeJunk = (t) => isMediaJunkWord(t) || /^\d+$/.test(String(t).trim());
      while (toks.length > 1 && isEdgeJunk(toks[toks.length - 1])) toks.pop();
      while (toks.length > 1 && isEdgeJunk(toks[0])) toks.shift();
      const joined = toks.join(' ');
      const rawParts = joined.split(/\s*[-–—]+\s*/).map((p) => p.trim()).filter(Boolean);
      const cleanPart = (p) => splitCamelWords(p.split(' ').filter((t) => !isMediaJunkWord(t)).join(' ')).replace(/\s+/g, ' ').trim();
      const lastIsJunk = rawParts.length >= 3 && !cleanPart(rawParts[rawParts.length - 1]);
      if (rawParts.length >= 3 && lastIsJunk) {
        // "Title-Artist-Source" — the confident download pattern.
        const title = smartCaseWords(cleanPart(rawParts[0]));
        const artist = smartCaseWords(cleanPart(rawParts[1]));
        if (title) return { title: title, artist: artist };
      }
      const cleaned = smartCaseWords(cleanPart(joined));
      if (!cleaned) return fallback;
      // No confident split: keep the whole cleaned string as the title (the
      // LRCLIB q= search still contains every word).
      return { title: cleaned, artist: '' };
    } catch (e) { return fallback; }
  }

  /* ── Exports ── */
  global.SargamApp = global.SargamApp || {};
  global.SargamApp.parseID3 = parseID3;
  global.SargamApp.loadImage = loadImage;
  global.SargamApp.attachCover = attachCover;
  global.SargamApp.setLyricsOnTrack = setLyricsOnTrack;
  global.SargamApp.importAudioFile = importAudioFile;
  global.SargamApp.handleFiles = handleFiles;
  global.SargamApp.removeTrack = removeTrack;
  global.SargamApp.showEmptyStage = showEmptyStage;
  global.SargamApp.decodeId3Text = decodeId3Text;
  global.SargamApp.refreshThumbsAndCovers = refreshThumbsAndCovers;

  // Also expose as individual globals for HTML onclick handlers
  global.parseID3 = parseID3;
  global.loadImage = loadImage;
  global.attachCover = attachCover;
  global.setLyricsOnTrack = setLyricsOnTrack;
  global.importAudioFile = importAudioFile;
  global.handleFiles = handleFiles;
  global.removeTrack = removeTrack;
  global.showEmptyStage = showEmptyStage;
  global.decodeId3Text = decodeId3Text;
  global.refreshThumbsAndCovers = refreshThumbsAndCovers;

  if (typeof module !== 'undefined' && module.exports) module.exports = global.SargamApp;
})(typeof window !== 'undefined' ? window : globalThis);