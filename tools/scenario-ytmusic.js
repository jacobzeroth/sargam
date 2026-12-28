// Scenario: optional YouTube Music lyrics backend end-to-end.
// Starts backend/server.py on 127.0.0.1:8787, boots Sargam, forces the
// backend path (LRCLIB stubbed to miss), points the app at the backend,
// imports the reference song, and asserts synced Tamil lyrics arrive with
// source 'ytmusic'. Requires the static server on 8765.
// Usage: node tools/scenario-ytmusic.js [path-to-song.mp3]
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { launch, sleep } = require('./cdp-lib');

const ROOT = path.join(__dirname, '..');
const SONG = process.argv[2] || 'C:\\Users\\raymo\\Downloads\\YTSave.to_Shorts_Media_lqXHjiswDw4_Aeroplane-️-PaalDabba-ThinkIndie_008_vbr.mp3';
const BACKEND = 'http://127.0.0.1:8787';
const results = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok });
  console.log((ok ? 'ok   - ' : 'FAIL - ') + name + (detail ? '  [' + detail + ']' : ''));
}

(async () => {
  const backend = spawn('python', [path.join(ROOT, 'backend', 'server.py')], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { SARGAM_YTM_PORT: '8787' }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let backendLog = '';
  backend.stdout.on('data', (d) => { backendLog += d; });
  backend.stderr.on('data', (d) => { backendLog += d; });
  const cdp = await launch({ width: 1600, height: 1000, port: 9367 });
  try {
    // Backend health
    let healthy = false;
    for (let i = 0; i < 40 && !healthy; i++) {
      try {
        const r = await (await fetch(BACKEND + '/health')).json();
        healthy = r && r.ok === true;
      } catch (e) { /* not up yet */ }
      if (!healthy) await sleep(500);
    }
    check('backend /health responds', healthy, backendLog.trim().split('\n')[0] || '');
    if (!healthy) throw new Error('backend did not start: ' + backendLog);

    await cdp.goto('http://127.0.0.1:8765/sargam.html?t=' + Date.now());
    await cdp.waitFor(`(() => !!(window.state && state.tracks && state.tracks[0] && state.tracks[0].ready))()`, 60000);
    await cdp.eval(`(() => { try { localStorage.removeItem('sargam.studio.v1'); } catch (e) {} })()`);
    await cdp.goto('http://127.0.0.1:8765/sargam.html?t=' + Date.now());
    await cdp.waitFor(`(() => !!(window.state && state.tracks && state.tracks[0] && state.tracks[0].ready))()`, 60000);
    await sleep(400);

    const wiring = await cdp.eval(`(() => ({
      hasYTM: !!(window.SargamYtMusic && SargamYtMusic.findOnline),
      appYTM: !!(window.SargamApp && SargamApp.YTM && SargamApp.YTM.findOnline),
      input: !!document.getElementById('txtYtBackend'),
      stateDefault: state.ytMusicBackend
    }))()`);
    check('SargamYtMusic loaded + backend URL input present (default off)', wiring.hasYTM && wiring.appYTM && wiring.input && wiring.stateDefault === '', JSON.stringify(wiring));

    // Direct client call against the live backend (no import needed)
    const direct = await cdp.eval(`(async () => {
      const r = await SargamYtMusic.findOnline({ title: 'Aeroplane', artist: 'Paal Dabba', duration: 18 }, { baseUrl: ${JSON.stringify(BACKEND)} });
      return { status: r.status, sync: r.sync, hasTamil: !!(r.lyrics && r.lyrics.indexOf('\\u0b86\\u0ba9\\u0bc7\\u0ba9\\u0bc7') >= 0) };
    })()`);
    check('client findOnline returns synced Tamil lyrics from backend', direct.status === 'found' && direct.sync === 'synced' && direct.hasTamil, JSON.stringify(direct));

    if (!fs.existsSync(SONG)) {
      console.log('reference song not found at ' + SONG + ' — skipping import-flow checks');
    } else {
      const b64 = fs.readFileSync(SONG).toString('base64');
      const fileName = path.basename(SONG).replace(/[^\w.\-]+/g, '_');
      await cdp.eval(`(() => {
        if (window.SargamLyricsFinder) SargamLyricsFinder.findOnline = async () => ({ status: 'not-found' });
        state.ytMusicBackend = ${JSON.stringify(BACKEND)};
        if (typeof savePrefs === 'function') savePrefs();
      })()`);
      await cdp.eval(`(async () => {
        const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0));
        const file = new File([bytes], ${JSON.stringify(fileName)}, { type: 'audio/mpeg' });
        await window.importAudioFile(file);
      })()`);
      let done = null;
      for (let i = 0; i < 120 && !done; i++) {
        const s = await cdp.eval(`(() => {
          const t = state.tracks.find((x) => x.file && x.file.name === ${JSON.stringify(fileName)});
          return t ? {
            title: t.title, artist: t.artist, lang: t.lang,
            lines: (t.lines || []).length,
            src: t.lyricsSource ? t.lyricsSource.source : null,
            sync: t.lyricsSource ? t.lyricsSource.sync : null,
            first: t.lines && t.lines[0] ? t.lines[0].text : '',
            busy: !!(state.finding && state.finding.trackId === t.id)
          } : null;
        })()`);
        if (s && s.lines > 0 && !s.busy) done = s;
        else await sleep(1000);
      }
      check('imported reference song gets YouTube Music lyrics without waiting', !!done && done.src === 'ytmusic', JSON.stringify(done));
      check('cleaned title/artist + Tamil detection', !!done && done.title === 'Aeroplane' && done.artist === 'Paal Dabba' && done.lang === 'ta', done && (done.title + '/' + done.artist + '/' + done.lang));
      check('first synced line is the Tamil opening line', !!done && done.first.indexOf('ஆனேனே') === 0, done && done.first);
    }
    console.log('console errors:', cdp.consoleErrors().slice(0, 5));
  } finally {
    await cdp.close().catch(() => {});
    try { backend.kill(); } catch (e) { /* ignore */ }
  }
  const failed = results.filter((r) => !r.ok);
  console.log('\nscenario-ytmusic: ' + (results.length - failed.length) + '/' + results.length + ' checks passed' + (failed.length ? ' — FAILURES: ' + failed.map((f) => f.name).join('; ') : ''));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('SCENARIO FAILED', e && e.message ? e.message : e); process.exit(2); });
