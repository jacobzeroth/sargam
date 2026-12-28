// Scenario: on-device Whisper transcription end-to-end in headless Chrome.
// Verifies: module wiring, demo word highlight, UI controls/prefs, real
// transcription of a speech sample (word-exact lines), cancellation, and
// the needs-language path for a fresh import with no confident guess.
// Requires the static server on 8765 (python -m http.server from D:\zeroth)
// and the JFK speech sample at %TEMP%\opencode\jfk.flac.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./cdp-lib');

const OUT = path.join('C:/Users/raymo/AppData/Local/Temp/opencode/shots');
const SAMPLE = path.join(os.tmpdir(), 'opencode', 'jfk.flac');
const results = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail || '' });
  console.log((ok ? 'ok   - ' : 'FAIL - ') + name + (detail ? '  [' + detail + ']' : ''));
}

(async () => {
  if (!fs.existsSync(SAMPLE)) throw new Error('Missing speech sample at ' + SAMPLE);
  const b64 = fs.readFileSync(SAMPLE).toString('base64');
  const cdp = await launch({ width: 1600, height: 1000, port: 9363 });
  try {
    await cdp.goto('http://127.0.0.1:8765/sargam.html?t=' + Date.now());
    await cdp.waitFor(`(() => !!(window.state && state.tracks && state.tracks[0] && state.tracks[0].ready))()`, 60000);
    // Hermetic start: a previous scenario run persists prefs into this profile
    // (step 7 toggles auto-transcribe off). Clear + reload for clean defaults.
    // (The Whisper model stays in the browser cache — that part is per-profile.)
    await cdp.eval(`(() => { try { localStorage.removeItem('sargam.studio.v1'); } catch (e) {} })()`);
    await cdp.goto('http://127.0.0.1:8765/sargam.html?t=' + Date.now());
    await cdp.waitFor(`(() => !!(window.state && state.tracks && state.tracks[0] && state.tracks[0].ready))()`, 60000);
    await sleep(500);

    // 1) Module + app wiring
    const wiring = await cdp.eval(`(() => ({
      hasTR: !!(window.SargamTranscribe && SargamTranscribe.transcribeFile),
      version: window.SargamTranscribe && SargamTranscribe.TRANSFORMERS_VERSION,
      appTR: !!(window.SargamApp && SargamApp.TR && SargamApp.TR.transcribeFile),
      autoTranscribe: state.autoTranscribe,
      hasFns: typeof window.transcribeForActive === 'function' && typeof window.cancelTranscribe === 'function' && typeof window.autoTranscribeIfNeeded === 'function'
    }))()`);
    check('SargamTranscribe loaded (v3.7.6) + wired into SargamApp', wiring.hasTR && wiring.version === '3.7.6' && wiring.appTR, JSON.stringify(wiring));
    check('transcription entry points exported', wiring.hasFns && wiring.autoTranscribe === true);

    // 2) UI controls exist with sane options
    const ui = await cdp.eval(`(() => {
      const lang = document.getElementById('selTranscribeLang');
      const vals = lang ? Array.from(lang.options).map(o => o.value) : [];
      return {
        btn: !!document.getElementById('btnTranscribe'),
        emptyBtn: !!document.getElementById('btnEmptyTranscribe'),
        model: !!document.getElementById('selTranscribeModel'),
        chk: document.getElementById('chkAutoTranscribe') ? document.getElementById('chkAutoTranscribe').checked : null,
        langValues: vals,
        hasTa: vals.includes('ta'), hasPnb: vals.includes('pnb'), hasOr: vals.includes('or')
      };
    })()`);
    check('Transcribe controls present; Tamil + Shahmukhi offered, Odia not', ui.btn && ui.emptyBtn && ui.model && ui.chk === true && ui.hasTa && ui.hasPnb && !ui.hasOr, JSON.stringify(ui.langValues));

    // 3) Demo word highlight: seek into word #1 and confirm .is-current lands on it
    const hlSetup = await cdp.eval(`(() => {
      const t = state.tracks.find((x) => x.isDemo && x.lines && x.lines.some((l) => l.words && l.words.length > 2));
      if (!t) return null;
      const line = t.lines.find((l) => l.words && l.words.length > 2);
      if (state.activeId !== t.id && typeof selectTrack === 'function') selectTrack(t.id);
      return { idx: t.lines.indexOf(line), w1start: line.words[1].start, w1text: line.words[1].text, w0text: line.words[0].text };
    })()`);
    check('demo track with word timings found', !!(hlSetup && hlSetup.w1text), JSON.stringify(hlSetup));
    if (hlSetup) {
      await sleep(600);
      await cdp.eval(`(() => { audioEl.currentTime = ${hlSetup.w1start} + 0.02; audioEl.dispatchEvent(new Event('timeupdate')); })()`);
      await sleep(500);
      const hl = await cdp.eval(`(() => {
        const cur = document.querySelector('#lyricsTrack .lyric-line.is-active .lw.is-current');
        const sung = document.querySelector('#lyricsTrack .lyric-line.is-active .lw.is-sung');
        return { current: cur ? cur.textContent : null, firstSung: sung ? sung.textContent : null };
      })()`);
      check('karaoke highlight lands on the sung word', hl.current === hlSetup.w1text && hl.firstSung === hlSetup.w0text, JSON.stringify(hl));
    }

    // helper: import the speech sample as a new track
    const importSample = async () => {
      const r = await cdp.eval(`(async () => {
        try {
          const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0));
          const file = new File([bytes], 'jfk.flac', { type: 'audio/flac' });
          await window.importAudioFile(file);
          return { ok: true, tracks: state.tracks.length, names: state.tracks.map((t) => t.file ? t.file.name : '(demo)') };
        } catch (e) { return { ok: false, err: String((e && e.message) || e) }; }
      })()`);
      console.log('importSample ->', JSON.stringify(r));
      await sleep(300);
    };
    const jfkState = async (which) => cdp.eval(`(() => {
      const matches = state.tracks.filter((x) => x.file && x.file.name === 'jfk.flac');
      const t = matches[${which}];
      if (!t) return null;
      return {
        id: t.id, lines: (t.lines || []).length,
        busy: !!(state.transcribing && state.transcribing.trackId === t.id),
        finding: !!(state.finding && state.finding.trackId === t.id),
        exact: !!(t.lines && t.lines[0] && t.lines[0].wordsExact),
        match1to1: !!(t.lines && t.lines[0] && window.SargamWords && SargamWords.wordsMatchLine(t.lines[0].words, t.lines[0].text)),
        src: t.lyricsSource ? t.lyricsSource.source : null,
        needsLang: !!t._transcribeNeedsLang,
        text: (t.lines || []).map((l) => l.text).join(' ').slice(0, 160)
      };
    })()`);
    const waitFor = async (fn, timeoutMs, label) => {
      const t0 = Date.now();
      let last = null;
      while (Date.now() - t0 < timeoutMs) {
        last = await fn();
        if (last) return last;
        await sleep(2000);
      }
      throw new Error('timeout waiting for ' + label + ' (last: ' + JSON.stringify(last) + ')');
    };

    // 4) Real transcription: English preset + tiny model (fast), auto chain on import
    await cdp.eval(`(() => {
      state.transcribeModel = 'tiny';
      const sel = document.getElementById('selTranscribeModel'); if (sel) sel.value = 'tiny';
      state.transcribeLang = 'en';
      const ls = document.getElementById('selTranscribeLang'); if (ls) ls.value = 'en';
    })()`);
    await importSample();
    const done1 = await waitFor(async () => {
      const s = await jfkState(0);
      return (s && s.lines > 0 && !s.busy && !s.finding) ? s : null;
    }, 420000, 'first transcription (model download + inference)');
    check('imported speech transcribed with lines', done1.lines > 0, done1.text);
    check('transcribed lines are word-exact + 1:1 (wordsExact, wordsMatchLine)', done1.exact && done1.match1to1, 'src=' + done1.src);
    check('transcript mentions the speech content', /ask/i.test(done1.text), done1.text.slice(0, 120));
    check('lyricsSource recorded as transcribed', done1.src === 'transcribed');

    const shotPath = path.join(OUT, 'transcribe-jfk.png');
    await cdp.eval(`(() => { if (typeof setTab === 'function') setTab('lyrics'); })()`);
    await sleep(600);
    await cdp.shot(shotPath);
    console.log('screenshot:', shotPath);

    // 5) Cancellation: import with automation OFF, then start transcription manually
    // (with the model cached it finishes in seconds, so start it on demand and
    // cancel while it is demonstrably busy). Newest import is matches[0].
    await cdp.eval(`(() => {
      state.autoFindLyrics = false; state.autoTranscribe = false;
      const c = document.getElementById('chkAutoFind'); if (c) c.checked = false;
      const t = document.getElementById('chkAutoTranscribe'); if (t) t.checked = false;
    })()`);
    await importSample();
    await sleep(2000);
    const t2id = await cdp.eval(`(() => {
      const m = state.tracks.filter((x) => x.file && x.file.name === 'jfk.flac');
      return m[0] ? m[0].id : null;
    })()`);
    const preCancel = await jfkState(0);
    check('second import stayed lyric-free with automation off', !!t2id && preCancel && preCancel.lines === 0 && !preCancel.busy, JSON.stringify(preCancel));
    await cdp.eval(`(() => {
      const t = state.tracks.find((x) => x.id === ${JSON.stringify(t2id)});
      window.transcribeForTrack(t, { auto: false });
    })()`);
    const started = await waitFor(async () => {
      const s = await jfkState(0);
      return (s && s.busy) ? s : null;
    }, 60000, 'manual transcription to start');
    await cdp.eval(`(() => { window.cancelTranscribe(${JSON.stringify(started.id)}); })()`);
    await sleep(4000);
    const afterCancel = await jfkState(0);
    await cdp.eval(`(() => {
      state.autoFindLyrics = true; state.autoTranscribe = true;
      const c = document.getElementById('chkAutoFind'); if (c) c.checked = true;
      const t = document.getElementById('chkAutoTranscribe'); if (t) t.checked = true;
    })()`);
    check('cancelled transcription applies nothing and frees the busy state', afterCancel && afterCancel.lines === 0 && !afterCancel.busy, JSON.stringify(afterCancel));

    // 6) No-stall auto fallback: fresh import with no preset language and no
    // confident guess must proceed with the detector guess (labelled), not
    // wait for a manual pick. Manual Transcribe still asks (checked below).
    await cdp.eval(`(() => { state.transcribeLang = ''; const ls = document.getElementById('selTranscribeLang'); if (ls) ls.value = ''; })()`);
    await importSample();
    const autoDone = await waitFor(async () => {
      const s = await jfkState(0);
      return (s && s.lines > 0 && !s.busy && !s.finding) ? s : null;
    }, 180000, 'auto-guess transcription');
    check('auto import without language proceeds instead of stalling', autoDone.src === 'transcribed' && !autoDone.needsLang, autoDone.text.slice(0, 80));
    await cdp.eval(`(() => { state.autoFindLyrics = false; state.autoTranscribe = false; })()`);
    await importSample();
    await sleep(1500);
    const manualRes = await cdp.eval(`(async () => {
      const m = state.tracks.filter((x) => x.file && x.file.name === 'jfk.flac');
      const t = m[0];
      const r = await window.transcribeForTrack(t, { auto: false });
      return { status: r.status, needsLang: !!t._transcribeNeedsLang };
    })()`);
    check('manual Transcribe still asks for a language when none is known', manualRes && manualRes.status === 'needs-language' && manualRes.needsLang, JSON.stringify(manualRes));
    await cdp.eval(`(() => { state.autoFindLyrics = true; state.autoTranscribe = true; })()`);

    // 8) Long file (>30s => multiple Whisper chunks): loop the speech x4 (~44s)
    // and verify the 25s chunk-boundary word handling end-to-end — the repeated
    // phrase should appear ~4 times with no dropped/triplicated boundary words.
    await cdp.eval(`(async () => {
      state.autoTranscribe = true; state.autoFindLyrics = false;
      state.transcribeLang = 'en';
      const ls = document.getElementById('selTranscribeModel'); if (ls) ls.value = 'tiny';
      const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0));
      const dec = new OfflineAudioContext(1, 1, 44100);
      const buf = await dec.decodeAudioData(bytes.buffer.slice(0));
      const reps = 4;
      const outCtx = new OfflineAudioContext(1, Math.ceil(buf.length * reps), buf.sampleRate);
      for (let i = 0; i < reps; i++) {
        const s = outCtx.createBufferSource(); s.buffer = buf; s.connect(outCtx.destination); s.start(i * buf.duration);
      }
      const rendered = await outCtx.startRendering();
      const data = rendered.getChannelData(0);
      const outBuf = new ArrayBuffer(44 + data.length * 2);
      const v = new DataView(outBuf);
      const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      ws(0, 'RIFF'); v.setUint32(4, 36 + data.length * 2, true); ws(8, 'WAVE'); ws(12, 'fmt ');
      v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, rendered.sampleRate, true); v.setUint32(28, rendered.sampleRate * 2, true);
      v.setUint16(32, 2, true); v.setUint16(34, 16, true); ws(36, 'data'); v.setUint32(40, data.length * 2, true);
      let off = 44;
      for (let i = 0; i < data.length; i++) { const s = Math.max(-1, Math.min(1, data[i])); v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7FFF, true); off += 2; }
      const file = new File([outBuf], 'jfk-long.wav', { type: 'audio/wav' });
      await window.importAudioFile(file);
    })()`);
    const longState = async () => cdp.eval(`(() => {
      const t = state.tracks.find((x) => x.file && x.file.name === 'jfk-long.wav');
      if (!t) return null;
      const joined = (t.lines || []).map((l) => l.text).join(' ');
      const ws = joined.toLowerCase().split(/\\s+/).filter(Boolean);
      let trip = null;
      for (let i = 2; i < ws.length; i++) if (ws[i] === ws[i - 1] && ws[i] === ws[i - 2]) { trip = ws[i]; break; }
      const mid = t.lines && t.lines[Math.floor((t.lines.length || 1) / 2)];
      return {
        lines: (t.lines || []).length,
        busy: !!(state.transcribing && state.transcribing.trackId === t.id),
        finding: !!(state.finding && state.finding.trackId === t.id),
        americans: (joined.match(/Americans/g) || []).length,
        triplicate: trip,
        midExact: !!(mid && mid.wordsExact && window.SargamWords && SargamWords.wordsMatchLine(mid.words, mid.text)),
        text: joined.slice(0, 160)
      };
    })()`);
    const longDone = await waitFor(async () => {
      const s = await longState();
      return (s && s.lines > 0 && !s.busy && !s.finding && s.americans >= 3) ? s : null;
    }, 420000, 'long-file transcription');
    check('long file transcribed across chunks (~4 repeats heard)', longDone.americans >= 3, 'americans=' + longDone.americans + ' text=' + longDone.text.slice(0, 80));
    check('no dropped/triplicated boundary words; mid lines word-exact', longDone.triplicate === null && longDone.midExact, 'triplicate=' + longDone.triplicate);

    // 7) Persistence: toggle auto-transcribe off, prefs saved
    const pref = await cdp.eval(`(() => {
      const chk = document.getElementById('chkAutoTranscribe');
      chk.checked = false; chk.dispatchEvent(new Event('change', { bubbles: true }));
      const saved = JSON.parse(localStorage.getItem('sargam.studio.v1') || '{}');
      return { stateVal: state.autoTranscribe, savedVal: saved.autoTranscribe, savedModel: saved.transcribeModel };
    })()`);
    check('auto-transcribe toggle persists to localStorage prefs', pref.stateVal === false && pref.savedVal === false, JSON.stringify(pref));

    console.log('console errors:', cdp.consoleErrors().slice(0, 5));
  } finally {
    await cdp.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log('\nscenario-transcribe: ' + (results.length - failed.length) + '/' + results.length + ' checks passed' + (failed.length ? ' — FAILURES: ' + failed.map((f) => f.name).join('; ') : ''));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('SCENARIO FAILED', e && e.message ? e.message : e); process.exit(2); });
