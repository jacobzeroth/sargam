// Film renderer visual QA: renders frames for each demo / aspect ratio straight from SargamFilm.
const fs = require('fs');
const path = require('path');
const { launch, sleep } = require('./cdp-lib');
const OUT = 'C:/Users/raymo/AppData/Local/Temp/opencode/shots/film';
fs.mkdirSync(OUT, { recursive: true });

const SETUP = `(() => {
  const cv = document.createElement('canvas');
  cv.id = '__filmCv'; cv.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;display:none';
  document.body.appendChild(cv);
  window.__film = { r: new SargamFilm.FilmRenderer(cv), cv };
  window.__renderDemoFrame = (demoId, w, h, tExpr) => {
    const tr = SargamApp.makeDemoTracks().find(x => x.id === demoId);
    const pal = SARGAM_PALETTES.find(p => p.id === tr.paletteId) || SARGAM_PALETTES[0];
    const dur = SargamApp.trackDuration(tr);
    const lines = tr.lines;
    const t = (new Function('lines', 'dur', 'return ' + tExpr))(lines, dur);
    if (__film.r.W !== w || __film.r.H !== h) __film.r.resize(w, h);
    __film.r.renderFrame(t, {
      track: tr, lines, palette: pal, motif: tr.motif, coverImage: null,
      audio: { energy: 0.62, bass: 0.45 }, duration: dur, showTranslation: true, showRoman: true
    });
    return { t: +t.toFixed(2), dur: +dur.toFixed(1), url: __film.cv.toDataURL('image/jpeg', 0.86) };
  };
  return true;
})()`;

async function grab(cdp, name, demoId, w, h, tExpr) {
  const res = await cdp.eval(`window.__renderDemoFrame(${JSON.stringify(demoId)}, ${w}, ${h}, ${JSON.stringify(tExpr)})`);
  const b64 = res.url.split(',')[1];
  const file = path.join(OUT, name + '.jpg');
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
  console.log(name.padEnd(34), 't=' + res.t, 'dur=' + res.dur, (fs.statSync(file).size / 1024).toFixed(0) + 'KB');
}

(async () => {
  const cdp = await launch({ width: 1600, height: 1000, port: 9355 });
  try {
    await cdp.goto('http://127.0.0.1:8765/sargam.html');
    await cdp.waitFor('document.documentElement.classList.contains("is-ready")', 15000);
    await cdp.waitFor('window.state && state.tracks[0].ready && !state.loading', 40000);
    await cdp.eval('document.fonts.ready.then(() => true)');
    await cdp.eval(SETUP);

    // 16:9 frames for the English demo
    await grab(cdp, 'en-169-intro', 'neon-monsoon', 1280, 720, '1.4');
    await grab(cdp, 'en-169-line2', 'neon-monsoon', 1280, 720, 'lines[1].start + 2.2');
    await grab(cdp, 'en-169-line7', 'neon-monsoon', 1280, 720, 'lines[6].start + 3.0');
    await grab(cdp, 'en-169-outro', 'neon-monsoon', 1280, 720, 'dur - 2.6');
    // 16:9 active lines for the other four demos
    await grab(cdp, 'ta-169-line3', 'nilavu-pesum', 1280, 720, 'lines[2].start + 2.4');
    await grab(cdp, 'hi-169-line4', 'barish-ke-rang', 1280, 720, 'lines[3].start + 2.4');
    await grab(cdp, 'ur-169-line3', 'chaand-ki-guftagu', 1280, 720, 'lines[2].start + 2.6');
    await grab(cdp, 'pa-169-line5', 'sohni-dharti', 1280, 720, 'lines[4].start + 2.2');
    // Portrait 9:16 (720x1280)
    await grab(cdp, 'en-916-intro', 'neon-monsoon', 720, 1280, '1.4');
    await grab(cdp, 'en-916-line2', 'neon-monsoon', 720, 1280, 'lines[1].start + 2.4');
    await grab(cdp, 'ta-916-line3', 'nilavu-pesum', 720, 1280, 'lines[2].start + 2.6');
    await grab(cdp, 'ur-916-line3', 'chaand-ki-guftagu', 720, 1280, 'lines[2].start + 2.6');
    // Square 1:1 (960x960)
    await grab(cdp, 'hi-11-line4', 'barish-ke-rang', 960, 960, 'lines[3].start + 2.4');
    await grab(cdp, 'pa-11-line2', 'sohni-dharti', 960, 960, 'lines[1].start + 2.2');
    // Intro / outro cards in each native script (verify kicker never collides with title ascenders)
    await grab(cdp, 'ta-169-intro', 'nilavu-pesum', 1280, 720, 'lines[0].start - 0.95');
    await grab(cdp, 'hi-169-intro', 'barish-ke-rang', 1280, 720, 'lines[0].start - 0.95');
    await grab(cdp, 'ur-169-intro', 'chaand-ki-guftagu', 1280, 720, 'lines[0].start - 0.95');
    await grab(cdp, 'pa-169-intro', 'sohni-dharti', 1280, 720, 'lines[0].start - 0.95');
    await grab(cdp, 'ta-169-outro', 'nilavu-pesum', 1280, 720, 'dur - 1.6');
    await grab(cdp, 'ur-916-intro', 'chaand-ki-guftagu', 720, 1280, 'lines[0].start - 0.95');
    await grab(cdp, 'hi-916-intro', 'barish-ke-rang', 720, 1280, 'lines[0].start - 0.95');
    console.log('console errors:', JSON.stringify(cdp.consoleErrors()));
  } finally {
    await cdp.close();
  }
})().catch((e) => { console.error('SCENARIO FAILED', e); process.exit(1); });
