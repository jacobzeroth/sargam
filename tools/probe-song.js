// Diagnostic probe: import a real song file into Sargam and record exactly
// where time goes (analysis ready, LRCLIB lookup, transcription start/end),
// plus the audio's own structure (duration, leading silence, first seconds RMS).
// Usage: node tools/probe-song.js "C:\path\to\song.mp3"
const fs = require('fs');
const path = require('path');
const { launch, sleep } = require('./cdp-lib');

const filePath = process.argv[2];
if (!filePath || !fs.existsSync(filePath)) { console.error('usage: node tools/probe-song.js <song-file>'); process.exit(1); }
const b64 = fs.readFileSync(filePath).toString('base64');
const fileName = path.basename(filePath).replace(/[^\w.\-]+/g, '_');

(async () => {
  const cdp = await launch({ width: 1600, height: 1000, port: 9366 });
  try {
    await cdp.goto('http://127.0.0.1:8765/sargam.html?t=' + Date.now());
    await cdp.waitFor(`(() => !!(window.state && state.tracks && state.tracks[0] && state.tracks[0].ready))()`, 60000);
    await cdp.eval(`(() => { try { localStorage.removeItem('sargam.studio.v1'); } catch (e) {} })()`);
    await cdp.goto('http://127.0.0.1:8765/sargam.html?t=' + Date.now());
    await cdp.waitFor(`(() => !!(window.state && state.tracks && state.tracks[0] && state.tracks[0].ready))()`, 60000);
    await sleep(400);

    // Audio structure first (decode once, independent of the app pipeline)
    const structure = await cdp.eval(`(async () => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0));
      const ctx = new OfflineAudioContext(1, 1, 22050);
      const buf = await ctx.decodeAudioData(bytes.buffer.slice(0));
      const d = buf.getChannelData(0);
      const sr = buf.sampleRate;
      let first = -1;
      for (let i = 0; i < d.length; i++) { if (Math.abs(d[i]) > 0.01) { first = i; break; } }
      let last = -1;
      for (let i = d.length - 1; i >= 0; i--) { if (Math.abs(d[i]) > 0.01) { last = i; break; } }
      const rmsWin = [];
      for (let s = 0; s < Math.min(12, Math.floor(buf.duration)); s++) {
        let sum = 0; const a = Math.floor(s * sr), b = Math.floor((s + 1) * sr);
        for (let i = a; i < b; i++) sum += d[i] * d[i];
        rmsWin.push(Math.round(Math.sqrt(sum / Math.max(1, b - a)) * 1000) / 1000);
      }
      return {
        duration: Math.round(buf.duration * 100) / 100, sampleRate: sr, channels: buf.numberOfChannels,
        firstAudibleSec: first < 0 ? null : Math.round((first / sr) * 100) / 100,
        lastAudibleSec: last < 0 ? null : Math.round((last / sr) * 100) / 100,
        rmsFirst12s: rmsWin
      };
    })()`);
    console.log('AUDIO:', JSON.stringify(structure));

    // Embedded lyrics / tags the way the importer sees them
    const tags = await cdp.eval(`(async () => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0));
      const ab = bytes.buffer.slice(0);
      const head = await (async () => ab.slice(0, Math.min(ab.byteLength, 3000000)))();
      let embedded = null;
      try { embedded = window.SargamLyricsFinder ? SargamLyricsFinder.extractEmbeddedLyrics(head, { hint: 'mp3' }) : 'no LF'; }
      catch (e) { embedded = 'ERR ' + e.message; }
      let id3 = null;
      try { id3 = window.parseID3 ? String(JSON.stringify(window.parseID3(head)).slice(0, 400)) : 'no parseID3'; }
      catch (e) { id3 = 'ERR ' + e.message; }
      return { embedded: embedded && embedded.text ? (embedded.format + ': ' + embedded.text.slice(0, 80)) : embedded, id3: id3 };
    })()`);
    console.log('TAGS:', JSON.stringify(tags));

    // Import timeline: poll every 250ms, log every state transition
    const t0 = Date.now();
    const importPromise = cdp.eval(`(async () => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0));
      const file = new File([bytes], ${JSON.stringify(fileName)}, { type: 'audio/mpeg' });
      const t = performance.now();
      await window.importAudioFile(file);
      return { importMs: Math.round(performance.now() - t) };
    })()`);
    let lastKey = '';
    let importDone = null;
    importPromise.then((r) => { importDone = r; }).catch((e) => { console.log('IMPORT ERR', e.message); });
    for (let i = 0; i < 480; i++) { // up to ~2 min of polling (with eval latency)
      const s = await cdp.eval(`(() => {
        const t = state.tracks.find((x) => x.file && x.file.name === ${JSON.stringify(fileName)});
        return t ? {
          title: t.title, artist: t.artist, ready: !!t.ready, lines: (t.lines || []).length,
          finding: !!(state.finding && state.finding.trackId === t.id),
          transcribing: state.transcribing && state.transcribing.trackId === t.id ? (state.transcribing.stage + ':' + state.transcribing.pct + '%' + (state.transcribing.message ? ' ' + state.transcribing.message : '')) : null,
          needsLang: !!t._transcribeNeedsLang, autoErr: t._transcribeError ? t._transcribeError.kind : null,
          src: t.lyricsSource ? t.lyricsSource.source : null
        } : null;
      })()`);
      const elapsed = Date.now() - t0;
      const key = JSON.stringify(s);
      if (key !== lastKey) {
        console.log('+', elapsed, 'ms', key);
        lastKey = key;
      }
      if (s && s.lines > 0 && !s.finding && !s.transcribing) break;
      if (importDone && s && !s.finding && !s.transcribing && s.lines === 0 && elapsed > 45000) break;
      await sleep(250);
    }
    console.log('importAudioFile resolved:', JSON.stringify(importDone));
    const fin = await cdp.eval(`(() => {
      const t = state.tracks.find((x) => x.file && x.file.name === ${JSON.stringify(fileName)});
      return t ? { title: t.title, artist: t.artist, lang: t.lang, langInfoConf: t.langInfo ? t.langInfo.confidence : null, lines: (t.lines||[]).length, firstLines: (t.lines||[]).slice(0,3).map(l=>l.text), src: t.lyricsSource || null } : null;
    })()`);
    console.log('FINAL:', JSON.stringify(fin));
    console.log('console errors:', cdp.consoleErrors().slice(0, 5));
  } finally {
    await cdp.close();
  }
})().catch((e) => { console.error('PROBE FAILED', e && e.message ? e.message : e); process.exit(1); });
