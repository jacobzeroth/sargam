// Scenario: boot → press play (real mouse) → karaoke progress → pause.
const path = require('path');
const { launch, sleep } = require('./cdp-lib');
const OUT = path.join('C:/Users/raymo/AppData/Local/Temp/opencode/shots');

const SNAP = `(() => {
  const al = document.querySelector('.lyric-line.is-active');
  return {
    paused: audioEl.paused, cur: +audioEl.currentTime.toFixed(2), dur: +(audioEl.duration || 0).toFixed(1),
    playing: state.playing, bodyClass: document.body.className,
    activeLine: state.activeLine, activeIdx: al ? al.dataset.index : null,
    p: al ? al.style.getPropertyValue('--p') : null,
    kicker: document.getElementById('lyricKicker')?.textContent, counter: document.getElementById('lyricCounter')?.textContent,
    stamp: document.getElementById('lyricStamp')?.textContent, timeCur: document.getElementById('timeCurrent')?.textContent,
    waveNow: document.getElementById('waveCanvas')?.getAttribute('aria-valuenow'),
    cardPlaying: document.querySelectorAll('.track-card.is-playing').length,
    btnLabel: document.getElementById('btnPlay')?.getAttribute('aria-label'),
    toastCount: document.querySelectorAll('.toast').length,
    transform: document.getElementById('lyricsTrack')?.style.transform,
    activeRect: al ? (() => { const b = al.getBoundingClientRect(), v = document.getElementById('lyricsViewport').getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), viewTop: Math.round(v.top), viewBottom: Math.round(v.bottom) }; })() : null
  };
})()`;

(async () => {
  const cdp = await launch({ width: 1600, height: 1000, port: 9342 });
  try {
    await cdp.goto('http://127.0.0.1:8765/sargam.html');
    await cdp.waitFor('document.documentElement.classList.contains("is-ready")', 15000);
    await cdp.waitFor('window.state && state.tracks[0].ready && !state.loading', 40000);
    await sleep(400);
    console.log('before play:', JSON.stringify(await cdp.eval(SNAP)));
    await cdp.clickSel('#btnPlay');
    await sleep(1600);
    console.log('after 1.6s:', JSON.stringify(await cdp.eval(SNAP)));
    await cdp.shot(path.join(OUT, 'play-1.jpg'));
    await sleep(2600);
    console.log('after 4.2s:', JSON.stringify(await cdp.eval(SNAP)));
    await cdp.shot(path.join(OUT, 'play-2.jpg'));
    await sleep(2400);
    console.log('after 6.6s:', JSON.stringify(await cdp.eval(SNAP)));
    await cdp.shot(path.join(OUT, 'play-3.jpg'));
    // Pause with a real click
    await cdp.clickSel('#btnPlay');
    await sleep(600);
    console.log('after pause:', JSON.stringify(await cdp.eval(SNAP)));
    console.log('console errors:', JSON.stringify(cdp.consoleErrors()));
  } finally {
    await cdp.close();
  }
})().catch((e) => { console.error('SCENARIO FAILED', e); process.exit(1); });
