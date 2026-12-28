// Self-containment QA: open the delivered single HTML straight from disk (file://) with the
// network emulated offline and confirm boot, fonts, demo audio, canvases and playback all work.
const { launch, sleep } = require('./cdp-lib');

(async () => {
  const cdp = await launch({ width: 1440, height: 900, port: 9344 });
  try {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    const t0 = Date.now();
    await cdp.goto('file:///D:/zeroth/sargam.html');
    await cdp.waitFor('document.documentElement.classList.contains("is-ready")', 15000);
    const tReady = Date.now() - t0;
    await cdp.waitFor('window.state && state.tracks[0].ready && !state.loading', 45000);
    const tTrack = Date.now() - t0;
    const info = await cdp.eval(`(() => ({
      proto: location.protocol, title: document.title, href: location.href,
      tracks: state.tracks.length, active: (state.tracks.find(t => t.id === state.activeId) || {}).title,
      fontsLoaded: Array.from(document.fonts).filter(f => f.status === 'loaded').map(f => f.family + ' ' + f.weight).slice(0, 12),
      resources: performance.getEntriesByType('resource').map(r => r.name),
      audioSrc: (SargamApp.audioEl.src || '').slice(0, 24), audioDur: +(SargamApp.audioEl.duration || 0).toFixed(2),
      storage: (() => { try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); return 'ok'; } catch (e) { return 'fail ' + e.message; } })(),
      coverPixels: (() => { const c = document.getElementById('coverCanvas'); const d = c.getContext('2d').getImageData(40, 40, 8, 8).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s; })(),
      analysis: state.analysis ? { bpm: state.analysis.stats && state.analysis.stats.tempo, dur: +state.analysis.duration.toFixed(1) } : null,
      palettes: SARGAM_PALETTES.length, cards: document.querySelectorAll('.track-card').length
    }))()`);
    console.log('boot is-ready in', tReady, 'ms · track ready in', tTrack, 'ms');
    console.log(JSON.stringify(info, null, 1));
    await cdp.clickSel('#btnPlay');
    await sleep(1600);
    const playing = await cdp.eval(`(() => ({ paused: SargamApp.audioEl.paused, t: +((SargamApp.audioEl.currentTime) || 0).toFixed(2), cls: document.body.classList.contains('is-playing') }))()`);
    console.log('after play click:', JSON.stringify(playing));
    await cdp.shot('C:/Users/raymo/AppData/Local/Temp/opencode/shots/file-offline.jpg');
    console.log('console errors:', JSON.stringify(cdp.consoleErrors()));
  } finally {
    await cdp.close();
  }
})().catch((e) => { console.error('SCENARIO FAILED', e); process.exit(1); });
