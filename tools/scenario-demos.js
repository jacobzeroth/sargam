// Scenario: walk through all five original demo tracks — load, palette, script, playback, lyric seek.
const path = require('path');
const { launch, sleep } = require('./cdp-lib');
const OUT = path.join('C:/Users/raymo/AppData/Local/Temp/opencode/shots');

(async () => {
  const cdp = await launch({ width: 1600, height: 1000, port: 9343 });
  try {
    await cdp.goto('http://127.0.0.1:8765/sargam.html');
    await cdp.waitFor('document.documentElement.classList.contains("is-ready")', 15000);
    await cdp.waitFor('window.state && state.tracks[0].ready && !state.loading', 40000);

    const demos = await cdp.eval('SARGAM_DEMOS.map(d => ({ id: d.id, lang: d.lang, paletteId: d.paletteId, title: d.title }))');
    for (const d of demos) {
      const t0 = Date.now();
      // Real click on the library card
      await cdp.clickSel(`.track-card[data-id="${d.id}"]`);
      await cdp.waitFor(`state.activeId === ${JSON.stringify(d.id)} && !state.loading && !!state.tracks.find(t => t.id === ${JSON.stringify(d.id)}).ready`, 60000);
      const loadMs = Date.now() - t0;
      await sleep(500);
      // Click the second lyric line (index 1) to seek there
      await cdp.clickSel('.lyric-line[data-index="1"]');
      await sleep(250);
      // Play briefly
      await cdp.clickSel('#btnPlay');
      await sleep(1500);
      const info = await cdp.eval(`(() => {
        const tr = SargamApp.activeTrack();
        const al = document.querySelector('.lyric-line.is-active');
        const cs = al ? getComputedStyle(al.querySelector('.lyric-original')) : null;
        const an = state.analysis || {};
        return {
          id: tr.id, langInfo: tr.langInfo && tr.langInfo.code, langName: tr.langInfo && tr.langInfo.name,
          palette: state.paletteId, paletteName: (SARGAM_PALETTES.find(p => p.id === state.paletteId) || {}).name,
          nowTitle: document.getElementById('nowTitle')?.textContent, nowDir: document.getElementById('nowTitle')?.dir,
          nowTitleFont: document.getElementById('nowTitle')?.style.getPropertyValue('--title-font').slice(0, 30),
          activeIdx: state.activeLine, p: al ? al.style.getPropertyValue('--p') : null,
          activeDir: al ? al.getAttribute('dir') : null,
          activeFont: cs ? cs.fontFamily.split(',')[0] + ' / ' + cs.fontSize + ' / ' + cs.fontWeight : null,
          romans: document.querySelectorAll('.lyric-line[data-index="1"] .lyric-roman').length,
          trans: document.querySelectorAll('.lyric-line[data-index="1"] .lyric-translation').length,
          kicker: document.getElementById('lyricKicker')?.textContent, counter: document.getElementById('lyricCounter')?.textContent,
          bpm: Math.round(an.bpm || 0), key: an.key, mood: an.mood, energy: Math.round(an.energy || 0),
          dna: document.querySelector('#analysisContent .dna-name')?.textContent,
          timeCur: document.getElementById('timeCurrent')?.textContent,
          bodyLight: document.body.classList.contains('is-light'),
          toasts: Array.from(document.querySelectorAll('.toast')).map(x => x.textContent.trim().slice(0, 80))
        };
      })()`);
      console.log(`[${d.id}] loaded in ${loadMs}ms`, JSON.stringify(info));
      await cdp.shot(path.join(OUT, `demo-${d.id}.jpg`));
      await cdp.clickSel('#btnPlay'); // pause
      await sleep(300);
    }
    console.log('console errors:', JSON.stringify(cdp.consoleErrors()));
  } finally {
    await cdp.close();
  }
})().catch((e) => { console.error('SCENARIO FAILED', e); process.exit(1); });
