// Scenario: cold boot timing, first paint, analysis panel, console health.
const path = require('path');
const { launch, sleep } = require('./cdp-lib');
const OUT = path.join('C:/Users/raymo/AppData/Local/Temp/opencode/shots');

(async () => {
  const cdp = await launch({ width: 1600, height: 1000, port: 9340 });
  try {
    const t0 = Date.now();
    await cdp.goto('http://127.0.0.1:8765/sargam.html');
    let readyAt = 0, trackAt = 0;
    for (let i = 0; i < 160; i++) {
      await sleep(100);
      try {
        const s = await cdp.eval(`(() => ({ ready: document.documentElement.classList.contains('is-ready'), loading: window.state ? state.loading : null, trackReady: window.state && state.tracks[0] ? !!state.tracks[0].ready : false, hasMood: !!document.querySelector('#analysisContent .mood-hero') }))()`);
        if (s.ready && !readyAt) readyAt = Date.now() - t0;
        if (s.trackReady && !trackAt) { trackAt = Date.now() - t0; break; }
      } catch (e) { /* page still loading */ }
    }
    console.log('boot ready ms:', readyAt, ' track ready ms:', trackAt);
    await sleep(700);
    const st = await cdp.eval(`(() => ({
      mood: document.querySelector('#analysisContent .mood-word')?.textContent,
      dna: document.querySelector('#analysisContent .dna-name')?.textContent,
      keySub: Array.from(document.querySelectorAll('#analysisContent .metric-card')).map(c => c.querySelector('.metric-label')?.textContent + ': ' + c.querySelector('.metric-sub')?.textContent),
      rafWorks: true, fonts: document.fonts.status, toasts: document.querySelectorAll('.toast').length,
      activeLine: state.activeLine, dur: audioEl.duration, cur: audioEl.currentTime, paused: audioEl.paused
    }))()`);
    console.log(JSON.stringify(st, null, 1));
    console.log('console errors:', cdp.consoleErrors());
    await cdp.shot(path.join(OUT, 'cdp-boot.png'));
  } finally {
    await cdp.close();
  }
})().catch((e) => { console.error('SCENARIO FAILED', e); process.exit(1); });
