// Scenario: Export studio end-to-end (owned by QA agent for 06-export.js)
// Usage: node tools/scenario-export.js
const path = require('path');
const fs = require('fs');
const { launch, sleep } = require('./cdp-lib');
const OUT = 'C:/Users/raymo/AppData/Local/Temp/opencode/shots';
const REPORT = path.join(__dirname, 'reports');
fs.mkdirSync(REPORT, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const notes = [];
function log(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
}
function note(s) { notes.push(s); console.log('NOTE ' + s); }

const SNAP = `(() => {
  const $ = (id) => document.getElementById(id);
  const m = $('renderModal'), cv = $('exportCanvas');
  const cs = cv ? getComputedStyle(cv) : null;
  const fr = $('previewFrame');
  const frb = fr ? fr.getBoundingClientRect() : null;
  const modal = m ? m.querySelector('.modal') : null;
  const mb = modal ? modal.getBoundingClientRect() : null;
  let cvNonBlank = null;
  try {
    const ctx = cv.getContext('2d');
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    const seen = new Set();
    const step = Math.max(4, Math.floor(d.length / 4 / 4000) * 4);
    let sum = 0;
    for (let i = 0; i < d.length; i += step) { sum += d[i] + d[i+1] + d[i+2]; seen.add((d[i] >> 4) + ',' + (d[i+1] >> 4) + ',' + (d[i+2] >> 4)); }
    cvNonBlank = { colors: seen.size, avg: Math.round(sum / (d.length / step) / 3) };
  } catch (e) { cvNonBlank = 'err:' + e.message; }
  const v = $('renderResultVideo');
  const active = (sel) => Array.from(document.querySelectorAll(sel)).filter(b => b.classList.contains('is-active')).map(b => b.dataset.aspect || b.dataset.quality || b.dataset.fps || b.dataset.length);
  const run = state.run;
  return {
    modal: state.modal, exporting: !!state.exporting, hasRun: !!run, finalized: run ? !!run.finalized : null,
    runInfo: run ? { started: run.started, cancelled: run.cancelled, stopRequested: run.stopRequested, recState: run.recorder ? run.recorder.state : null, chunks: run.chunks.length, target: run.target, startAt: run.startAt } : null,
    modalOpen: m.classList.contains('is-open'), aria: m.getAttribute('aria-hidden'),
    bodyClass: document.body.className,
    settingsHidden: $('renderSettings').hidden, progressHidden: $('renderProgress').hidden, resultHidden: $('renderResult').hidden, errorHidden: $('renderError').hidden, errorText: $('renderError').hidden ? '' : $('renderError').textContent,
    recBadgeHidden: $('recBadge').hidden,
    exp: Object.assign({}, state.exp),
    activeAspect: active('#aspectSeg button'), activeQuality: active('#qualitySeg button'), activeFps: active('#fpsSeg button'), activeLength: active('#lengthSeg button'),
    aspectData: fr ? fr.dataset.aspect : null, frameRect: frb ? { w: Math.round(frb.width), h: Math.round(frb.height) } : null,
    canvas: cv ? { w: cv.width, h: cv.height, vis: cs.visibility } : null, cvPaint: cvNonBlank,
    previewCaption: $('previewCaption').textContent, summary: $('renderSummary').textContent, note: $('renderNote').textContent,
    fullLenBadge: $('fullLenBadge').textContent, translate: $('renderTranslate').checked,
    btnStart: { disabled: $('btnStartRender').disabled, text: $('btnStartRender').textContent },
    progress: { pct: $('progressPct').textContent, fill: $('progressFill').style.width, time: $('progressTime').textContent, phase: $('progressPhase').textContent, recTime: $('recTime').textContent },
    result: { hidden: $('renderResult').hidden, src: (v.currentSrc || v.src || '').slice(0, 30), attrSrc: v.getAttribute('src'), vw: v.videoWidth, vh: v.videoHeight, dur: Number.isFinite(v.duration) ? +v.duration.toFixed(2) : String(v.duration), paused: v.paused, readyState: v.readyState, fileName: $('resultFileName').textContent, fileMeta: $('resultFileMeta').textContent },
    renderResult: state.renderResult ? { size: state.renderResult.blob.size, type: state.renderResult.blob.type, file: state.renderResult.filename, url: state.renderResult.url.slice(0, 12) } : null,
    audio: { paused: audioEl.paused, cur: +audioEl.currentTime.toFixed(2), dur: +(audioEl.duration || 0).toFixed(2), vol: audioEl.volume, muted: audioEl.muted, rate: audioEl.playbackRate, src: (audioEl.currentSrc || audioEl.src || '').slice(0, 24) },
    activeId: state.activeId, modalRect: mb ? { w: Math.round(mb.width), h: Math.round(mb.height), top: Math.round(mb.top), bottom: Math.round(mb.bottom) } : null,
    scrollW: { doc: document.documentElement.scrollWidth, win: window.innerWidth }, toasts: document.querySelectorAll('.toast').length,
    btnDownload: !!$('btnDownloadAgain'), btnAnother: !!$('btnRenderAnother'),
  };
})()`;

async function pollFrameAspect(cdp, aspect, ms = 2500) {
  const [aw, ah] = aspect.split(':').map(Number);
  const t0 = Date.now();
  let r = null;
  while (Date.now() - t0 < ms) {
    r = await cdp.eval(`(() => { const b = document.getElementById('previewFrame').getBoundingClientRect(); const c = document.getElementById('exportCanvas'); return { w: Math.round(b.width), h: Math.round(b.height), cw: c.width, ch: c.height, data: document.getElementById('previewFrame').dataset.aspect }; })()`);
    if (r.data === aspect && Math.abs(r.w / r.h - aw / ah) < 0.06) return r;
    await sleep(120);
  }
  return r;
}
// Click a control and confirm its effect; retry if a headless click was swallowed by layout/transition timing.
async function clickUntil(cdp, sel, expr, ms = 1500, tries = 3) {
  for (let i = 0; i < tries; i++) {
    await cdp.clickSel(sel);
    const t0 = Date.now();
    while (Date.now() - t0 < ms / tries) {
      try { if (await cdp.eval(expr) === true) return true; } catch (e) { /* retry */ }
      await sleep(60);
    }
  }
  return false;
}
async function waitExportDone(cdp, ms) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < ms) {
    last = await cdp.eval(`(() => ({ hasRun: !!state.run, exporting: !!state.exporting, resultHidden: document.getElementById('renderResult').hidden, errorHidden: document.getElementById('renderError').hidden, pct: document.getElementById('progressPct').textContent, cur: +audioEl.currentTime.toFixed(2), paused: audioEl.paused, chunks: state.run ? state.run.chunks.length : -1 }))()`);
    if (!last.hasRun && !last.exporting) return last;
    await sleep(200);
  }
  return last;
}
const HASH = `(() => { const cv = document.getElementById('exportCanvas'); const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let h = 0; const step = 4 * 97; for (let i = 0; i < d.length; i += step) { h = (Math.imul(h, 31) + d[i] * 3 + d[i + 1] * 5 + d[i + 2] * 7) >>> 0; } return { h, w: cv.width, hh: cv.height }; })()`;

(async () => {
  const cdp = await launch({ width: 1600, height: 1000, port: 9351 });
  let lay = null, samples = [], raw = {};
  try {
    await cdp.goto('http://127.0.0.1:8765/sargam.html');
    await cdp.waitFor('document.documentElement.classList.contains("is-ready")', 15000);
    await cdp.waitFor('window.state && state.tracks[0].ready && !state.loading', 40000);
    await sleep(500);
    const before = await cdp.eval(SNAP);
    log('loaded: before modal', !before.modalOpen && !before.exporting && before.btnStart.disabled === false, { audio: before.audio, activeId: before.activeId });

    // ── 1. open modal with real click ──
    await cdp.clickSel('#btnRender');
    await sleep(700);
    let s = await cdp.eval(SNAP);
    log('1 open modal', s.modal === 'render' && s.modalOpen && s.aria === 'false' && /\bmodal-open\b/.test(s.bodyClass) && s.settingsHidden === false && s.exporting === false && s.hasRun === false, { modal: s.modal, bodyClass: s.bodyClass });
    log('1 poster drawn non-blank', s.cvPaint && s.cvPaint.colors > 20, s.cvPaint);
    log('1 canvas dims default 1080p 16:9', s.canvas.w === 1920 && s.canvas.h === 1080, s.canvas);
    log('1 modal controls present (start/download/another)', s.btnStart.text.includes('Start render') && s.btnDownload && s.btnAnother, { btn: s.btnStart });
    await cdp.shot(path.join(OUT, 'exp-01-open.jpg'));

    // Space while modal open must NOT toggle playback behind it
    await cdp.eval(`(() => { document.querySelector('#renderModal .modal').focus(); })()`);
    await cdp.key(' ', 'Space', 32);
    await sleep(400);
    s = await cdp.eval(SNAP);
    log('1 Space in modal does not start playback behind it', s.audio.paused === true, { paused: s.audio.paused, cur: s.audio.cur });

    // Close via #renderCloseBtn
    await cdp.clickSel('#renderCloseBtn');
    await sleep(350);
    s = await cdp.eval(SNAP);
    log('1 close via button', !s.modalOpen && s.modal === null && !/\bmodal-open\b/.test(s.bodyClass), { modal: s.modal, bodyClass: s.bodyClass });
    // Esc
    await cdp.clickSel('#btnRender');
    await sleep(450);
    await cdp.key('Escape', 'Escape', 27);
    await sleep(350);
    s = await cdp.eval(SNAP);
    log('1 close via Esc', !s.modalOpen && s.modal === null && !/\bmodal-open\b/.test(s.bodyClass), { modal: s.modal });
    // scrim click
    await cdp.clickSel('#btnRender');
    await sleep(450);
    const scrimPt = await cdp.eval(`(() => { const m = document.getElementById('renderModal'); const b = m.querySelector('.modal').getBoundingClientRect(); return { x: 8, y: Math.round(b.top + b.height / 2), mx: Math.round(b.left), modalR: Math.round(b.right), winW: window.innerWidth }; })()`);
    await cdp.click(scrimPt.x, scrimPt.y);
    await sleep(350);
    s = await cdp.eval(SNAP);
    log('1 close via scrim', !s.modalOpen && s.modal === null && !/\bmodal-open\b/.test(s.bodyClass), { scrimPt, modalOpen: s.modalOpen, modal: s.modal });

    // ── 2. settings ──
    await cdp.clickSel('#btnRender');
    await sleep(500);
    await cdp.clickSel('#aspectSeg button[data-aspect="9:16"]');
    const f916 = await pollFrameAspect(cdp, '9:16');
    await sleep(200);
    s = await cdp.eval(SNAP);
    log('2 aspect 9:16 updates state/active/frame/canvas', s.exp.aspect === '9:16' && s.activeAspect.join() === '9:16' && s.aspectData === '9:16' && s.canvas.w === 1080 && s.canvas.h === 1920 && f916.data === '9:16' && Math.abs(f916.w / f916.h - 9 / 16) < 0.06, { exp: s.exp, frame: f916, canvas: s.canvas, cvPaint: s.cvPaint, cap: s.previewCaption, summary: s.summary });
    log('2 poster non-blank 9:16', s.cvPaint && s.cvPaint.colors > 20, s.cvPaint);
    await cdp.shot(path.join(OUT, 'exp-02-916.jpg'));
    await cdp.clickSel('#aspectSeg button[data-aspect="1:1"]');
    const f11 = await pollFrameAspect(cdp, '1:1');
    await sleep(200);
    s = await cdp.eval(SNAP);
    log('2 aspect 1:1 updates', s.exp.aspect === '1:1' && s.activeAspect.join() === '1:1' && s.canvas.w === 1080 && s.canvas.h === 1080 && f11.data === '1:1' && Math.abs(f11.w - f11.h) <= 12, { frame: f11, canvas: s.canvas, cvPaint: s.cvPaint, cap: s.previewCaption });
    // pure logic: dims + clip time info for every aspect/quality/length
    const unit = await cdp.eval(`(() => { const A = SargamApp; const old = Object.assign({}, state.exp); const out = { dims: {}, time: {} }; for (const a of ['16:9','9:16','1:1']) for (const q of ['720p','1080p']) { state.exp.aspect = a; state.exp.quality = q; out.dims[a + '@' + q] = A.exportDims(); } state.exp.aspect = '16:9'; state.exp.quality = '720p'; state.exp.length = 'full'; out.time.full = A.exportTimeInfo(); state.exp.length = 'clip15'; out.time.clip15 = A.exportTimeInfo(); Object.assign(state.exp, old); return out; })()`);
    raw.unit = unit;
    log('2 exportDims/exportTimeInfo matrix', unit.dims['16:9@1080p'].w === 1920 && unit.dims['16:9@1080p'].h === 1080 && unit.dims['16:9@720p'].w === 1280 && unit.dims['16:9@720p'].h === 720 && unit.dims['9:16@1080p'].w === 1080 && unit.dims['9:16@1080p'].h === 1920 && unit.dims['9:16@720p'].w === 720 && unit.dims['9:16@720p'].h === 1280 && unit.dims['1:1@1080p'].w === 1080 && unit.dims['1:1@1080p'].h === 1080 && unit.dims['1:1@720p'].w === 720 && unit.dims['1:1@720p'].h === 720 && unit.time.full.startAt === 0 && unit.time.full.target > 60 && unit.time.clip15.target === 15 && unit.time.clip15.startAt >= 0 && unit.time.clip15.startAt <= unit.time.full.target - 15, unit);
    await cdp.shot(path.join(OUT, 'exp-03-11.jpg'));
    await cdp.clickSel('#aspectSeg button[data-aspect="16:9"]');
    await pollFrameAspect(cdp, '16:9');
    await clickUntil(cdp, '#qualitySeg button[data-quality="720p"]', "state.exp.quality === '720p'");
    await clickUntil(cdp, '#fpsSeg button[data-fps="60"]', 'state.exp.fps === 60');
    await clickUntil(cdp, '#lengthSeg button[data-length="clip15"]', "state.exp.length === 'clip15'");
    await sleep(250);
    s = await cdp.eval(SNAP);
    log('2 quality/fps/length', s.exp.quality === '720p' && s.exp.fps === 60 && s.exp.length === 'clip15' && s.activeQuality.join() === '720p' && s.activeFps.join() === '60' && s.activeLength.join() === 'clip15' && /1280 × 720/.test(s.previewCaption) && /60 fps/.test(s.previewCaption) && /0:15 teaser/.test(s.summary), { exp: s.exp, cap: s.previewCaption, summary: s.summary, note: s.note });
    // poster actually redraws when toggling translate at a lyric time
    await cdp.clickSel('#renderCloseBtn');
    await sleep(300);
    await cdp.eval(`(() => { audioEl.currentTime = 22; })()`);
    await sleep(500);
    await cdp.clickSel('#btnRender');
    await sleep(600);
    // Toggling the translate switch must update state.exp and request a poster redraw
    // (Neon Monsoon is English with translation === lyric, so pixels are identical either way).
    await cdp.eval(`(() => { window.__posterCalls = 0; const orig = window.drawRenderPoster; window.__origPoster = orig; window.drawRenderPoster = function () { window.__posterCalls++; return orig.apply(this, arguments); }; })()`);
    await cdp.clickSel('#renderTranslate');
    await sleep(400);
    const spy = await cdp.eval(`(() => { const c = window.__posterCalls; window.drawRenderPoster = window.__origPoster; delete window.__origPoster; return c; })()`);
    s = await cdp.eval(SNAP);
    raw.translate = { posterCalls: spy, expTranslate: s.exp.translate, checked: s.translate };
    log('2 translate off updates state and requests poster redraw', s.exp.translate === false && s.translate === false && spy >= 1, raw.translate);
    await cdp.shot(path.join(OUT, 'exp-03b-notranslate.jpg'));
    // settings persist across close/reopen (translate off stays off)
    await cdp.clickSel('#renderCloseBtn');
    await sleep(300);
    await cdp.clickSel('#btnRender');
    await sleep(600);
    s = await cdp.eval(SNAP);
    log('2 translate choice persists across close/reopen', s.exp.translate === false && s.translate === false, { exp: s.exp.translate, checked: s.translate });
    // toggle translate back on
    await cdp.clickSel('#renderTranslate');
    await sleep(400);
    s = await cdp.eval(SNAP);
    log('2 translate back on', s.exp.translate === true && s.translate === true, { exp: s.exp.translate });
    // fps 30, translate on
    await clickUntil(cdp, '#fpsSeg button[data-fps="30"]', 'state.exp.fps === 30');
    await sleep(200);
    // reset audio time to 0 for export test realism
    await cdp.eval(`(() => { audioEl.currentTime = 0; })()`);
    await sleep(400);

    // settings persist across close/reopen
    await cdp.clickSel('#renderCloseBtn');
    await sleep(300);
    await cdp.clickSel('#btnRender');
    await sleep(500);
    s = await cdp.eval(SNAP);
    log('2 settings persist reopen', s.exp.quality === '720p' && s.exp.length === 'clip15' && s.exp.aspect === '16:9' && s.exp.fps === 30 && s.activeQuality.join() === '720p' && s.activeLength.join() === 'clip15' && s.canvas.w === 1280 && s.canvas.h === 720, { exp: s.exp, canvas: s.canvas, cap: s.previewCaption });
    await cdp.shot(path.join(OUT, 'exp-04-settings.jpg'));

    // ── 3. 15s teaser export, 720p 30fps 16:9 ──
    await cdp.clickSel('#btnStartRender');
    await sleep(900);
    s = await cdp.eval(SNAP);
    log('3 export started', s.exporting === true && s.hasRun === true && s.progressHidden === false && s.settingsHidden === true && s.recBadgeHidden === false, { exp: s.exp, progress: s.progress, audio: s.audio, run: s.runInfo });
    // Space during export must NOT pause capture
    await cdp.key(' ', 'Space', 32);
    await sleep(300);
    const afterSpace = await cdp.eval(`(() => ({ paused: audioEl.paused, exporting: !!state.exporting, hasRun: !!state.run }))()`);
    log('3 Space during export does not pause capture', afterSpace.paused === false || afterSpace.hasRun === false, afterSpace);
    for (let i = 0; i < 6; i++) {
      await sleep(1200);
      const p = await cdp.eval(`(() => { const run = state.run; return { hasRun: !!run, exporting: !!state.exporting, cur: +audioEl.currentTime.toFixed(2), paused: audioEl.paused, ended: audioEl.ended, pct: document.getElementById('progressPct').textContent, fill: document.getElementById('progressFill').style.width, phase: document.getElementById('progressPhase').textContent, recTime: document.getElementById('recTime').textContent, time: document.getElementById('progressTime').textContent, chunks: run ? run.chunks.length : -1, recState: run && run.recorder ? run.recorder.state : 'none', started: run ? run.started : null, target: run ? run.target : null, startAt: run ? run.startAt : null, drawErr: run ? run.drawErr : null, canvasVis: getComputedStyle(document.getElementById('exportCanvas')).visibility }; })()`);
      samples.push(p);
      if (i === 1) await cdp.shot(path.join(OUT, 'exp-05-exporting.jpg'));
      if (!p.hasRun && !p.exporting) break;
    }
    console.log('EXPORT SAMPLES', JSON.stringify(samples));
    const doing = samples.filter((x) => x.hasRun);
    log('3 progress ticks during export', doing.some((x) => x.pct !== '0%' && x.pct !== '100%') && doing.every((x) => x.recState === 'recording' && x.drawErr === false), { pcts: samples.map((x) => x.pct), chunks: samples.map((x) => x.chunks) });
    log('3 export canvas visible & audio advancing', doing.length > 0 && doing.every((x) => x.canvasVis === 'visible' && x.paused === false) && doing.some((x) => x.cur > 0.3), { cur: samples.map((x) => x.cur) });
    const done = await waitExportDone(cdp, 25000);
    await sleep(1200);
    s = await cdp.eval(SNAP);
    await cdp.shot(path.join(OUT, 'exp-06-result.jpg'));
    log('3 result view shown', s.exporting === false && !s.hasRun && s.resultHidden === false && s.progressHidden === true && s.errorHidden === true && s.settingsHidden === true, { result: s.result, rr: s.renderResult, errorText: s.errorText, done });
    const rr = s.renderResult, vr = s.result;
    log('3 result blob valid & video dimensions', !!rr && rr.size > 10000 && /^video\//.test(rr.type) && vr.vw === 1280 && vr.vh === 720 && vr.readyState >= 2, { rr, vr });
    if (!Number.isFinite(vr.dur)) note('result <video> duration is ' + vr.dur + ' for MediaRecorder WebM (no Duration element written by Chrome); metadata videoWidth/Height are valid and playback still works. Browser limitation, not app bug.');
    // play the result preview
    const playRes = await cdp.eval(`(async () => { const v = document.getElementById('renderResultVideo'); v.muted = true; try { await v.play(); } catch (e) { return { err: String(e && e.message || e) }; } await new Promise(r => setTimeout(r, 900)); const t = v.currentTime; v.pause(); return { t: +t.toFixed(2), paused: v.paused }; })()`);
    raw.resultPlay = playRes;
    log('3 result preview video plays', !playRes.err && playRes.t > 0.1 && playRes.paused === true, playRes);
    log('3 result filename/meta', /neon-monsoon-lyric-video-16x9\./.test(vr.fileName) && /1280 × 720/.test(vr.fileMeta) && /0:15/.test(vr.fileMeta), { fileName: vr.fileName, meta: vr.fileMeta });
    log('3 app state restored after export', s.audio.paused === true && s.audio.cur === 0 && Math.abs(s.audio.vol - before.audio.vol) < 1e-6 && s.activeId === before.activeId && s.audio.src === before.audio.src, { audio: s.audio, before: before.audio });

    // ── 4. result view buttons ──
    await cdp.clickSel('#btnDownloadAgain');
    await sleep(500);
    s = await cdp.eval(SNAP);
    log('4 download again clicked (no error/toast)', s.toasts >= 1 && s.resultHidden === false && s.exporting === false, { toasts: s.toasts });
    await cdp.clickSel('#btnRenderAnother');
    await sleep(500);
    s = await cdp.eval(SNAP);
    log('4 render another returns to settings', s.resultHidden === true && s.settingsHidden === false && s.progressHidden === true && s.canvas.vis === 'visible' && s.renderResult === null && s.aspectData === '16:9', { settingsHidden: s.settingsHidden, canvas: s.canvas, rr: s.renderResult });
    await cdp.shot(path.join(OUT, 'exp-07-another.jpg'));

    // second render at 1:1 720p
    await cdp.clickSel('#aspectSeg button[data-aspect="1:1"]');
    await sleep(400);
    s = await cdp.eval(SNAP);
    log('5 aspect 1:1 720p canvas 720x720', s.canvas.w === 720 && s.canvas.h === 720, s.canvas);
    await cdp.clickSel('#btnStartRender');
    await sleep(1500);
    s = await cdp.eval(SNAP);
    log('4 second render progresses', s.exporting === true && s.hasRun === true && s.progressHidden === false, { progress: s.progress, audio: s.audio });
    await sleep(1200);
    await cdp.shot(path.join(OUT, 'exp-08-second-exporting.jpg'));
    const done2 = await waitExportDone(cdp, 25000);
    await sleep(900);
    s = await cdp.eval(SNAP);
    log('4 second render result 720x720', s.exporting === false && s.resultHidden === false && !!s.renderResult && s.result.vw === 720 && s.result.vh === 720, { rr: s.renderResult, result: s.result, done2 });
    // third render: 1080p 60fps 16:9 teaser through Render another
    await cdp.clickSel('#btnRenderAnother');
    await sleep(450);
    await clickUntil(cdp, '#aspectSeg button[data-aspect="16:9"]', "state.exp.aspect === '16:9'");
    await clickUntil(cdp, '#qualitySeg button[data-quality="1080p"]', "state.exp.quality === '1080p'");
    await clickUntil(cdp, '#fpsSeg button[data-fps="60"]', 'state.exp.fps === 60');
    await clickUntil(cdp, '#lengthSeg button[data-length="clip15"]', "state.exp.length === 'clip15'");
    await sleep(500);
    s = await cdp.eval(SNAP);
    log('4 third render settings 1080p/60/16:9/clip15', s.canvas.w === 1920 && s.canvas.h === 1080 && s.exp.fps === 60 && /60 fps/.test(s.previewCaption) && /1920 × 1080/.test(s.previewCaption), { exp: s.exp, canvas: s.canvas, cap: s.previewCaption, summary: s.summary });
    await cdp.shot(path.join(OUT, 'exp-08b-settings-1080p60.jpg'));
    await cdp.clickSel('#btnStartRender');
    await sleep(1500);
    s = await cdp.eval(SNAP);
    log('4 third render (1080p 60fps) progresses', s.exporting === true && s.hasRun === true, { progress: s.progress, run: s.runInfo });
    const done3 = await waitExportDone(cdp, 45000);
    await sleep(900);
    s = await cdp.eval(SNAP);
    raw.third = { done3, rr: s.renderResult, result: s.result };
    log('4 third render result 1920x1080 60fps', s.exporting === false && s.resultHidden === false && !!s.renderResult && s.result.vw === 1920 && s.result.vh === 1080 && /60 fps/.test(s.result.fileMeta), raw.third);
    await cdp.shot(path.join(OUT, 'exp-08c-result-1080p60.jpg'));
    await cdp.clickSel('#btnResultDone');
    await sleep(400);
    s = await cdp.eval(SNAP);
    log('4 btnResultDone closes modal & state restored', !s.modalOpen && s.modal === null && !/\bmodal-open\b/.test(s.bodyClass) && s.exporting === false && s.renderResult === null && s.audio.paused === true && s.activeId === before.activeId, { modal: s.modal, bodyClass: s.bodyClass, audio: s.audio, rr: s.renderResult });
    // reopen after closing a result: settings view, no stale result/video
    await cdp.clickSel('#btnRender');
    await sleep(500);
    s = await cdp.eval(SNAP);
    log('4 reopen after result shows clean settings view', s.settingsHidden === false && s.resultHidden === true && !s.result.attrSrc && s.renderResult === null && s.canvas.vis === 'visible', { settings: s.settingsHidden, result: s.resultHidden, attrSrc: s.result.attrSrc, rr: s.renderResult, canvas: s.canvas });
    await cdp.clickSel('#renderCloseBtn');
    await sleep(300);

    // ── 5. cancel path (played before opening) ──
    await clickUntil(cdp, '#btnPlay', 'audioEl.paused === false', 2400, 3);
    await sleep(500);
    const playingBefore = await cdp.eval(`(() => ({ paused: audioEl.paused, cur: +audioEl.currentTime.toFixed(2) }))()`);
    log('5 pre-cancel: playback started', playingBefore.paused === false, playingBefore);
    await cdp.clickSel('#btnRender');
    await sleep(500);
    await clickUntil(cdp, '#aspectSeg button[data-aspect="16:9"]', "state.exp.aspect === '16:9'");
    await sleep(260);
    await clickUntil(cdp, '#qualitySeg button[data-quality="720p"]', "state.exp.quality === '720p'");
    await clickUntil(cdp, '#fpsSeg button[data-fps="30"]', 'state.exp.fps === 30');
    await sleep(250);
    await cdp.clickSel('#btnStartRender');
    await sleep(1800);
    s = await cdp.eval(SNAP);
    log('5 cancel-path export running', s.exporting === true && s.hasRun === true && s.progressHidden === false, { progress: s.progress, audio: s.audio });
    const tCancel = await cdp.eval(`+audioEl.currentTime.toFixed(2)`);
    await cdp.clickSel('#btnCancelRender');
    await sleep(900);
    s = await cdp.eval(SNAP);
    await cdp.shot(path.join(OUT, 'exp-09-cancelled.jpg'));
    log('5 cancel restores modal to settings, no state leak', s.exporting === false && !s.hasRun && s.settingsHidden === false && s.progressHidden === true && s.resultHidden === true && s.errorHidden === true && s.recBadgeHidden === true && s.modalOpen === true && s.renderResult === null, { exporting: s.exporting, hasRun: s.hasRun, settings: s.settingsHidden, progress: s.progressHidden, result: s.resultHidden, audio: s.audio, modal: s.modal });
    log('5 cancel restores audio (resumes from saved position)', s.audio.paused === false && s.audio.cur >= playingBefore.cur - 0.1 && s.audio.cur < playingBefore.cur + 5 && Math.abs(s.audio.vol - before.audio.vol) < 1e-6, { after: s.audio, before: playingBefore, tDuringExport: tCancel });

    // cancel during warmup (immediately after clicking start)
    await cdp.clickSel('#btnStartRender');
    await sleep(25);
    const warm = await cdp.eval(`(() => ({ hasRun: !!state.run, started: state.run ? state.run.started : null, exporting: !!state.exporting }))()`);
    await cdp.clickSel('#btnCancelRender');
    await sleep(900);
    s = await cdp.eval(SNAP);
    raw.warmCancel = warm;
    log('5 cancel during warmup is clean', s.exporting === false && !s.hasRun && s.settingsHidden === false && s.progressHidden === true && s.errorHidden === true && s.modalOpen === true, { warm, exporting: s.exporting, hasRun: s.hasRun, settings: s.settingsHidden, error: s.errorText });

    // double-click start: only one run, no error, then cancel
    await sleep(400);
    await cdp.clickSel('#btnStartRender');
    await cdp.eval(`(() => { const b = document.getElementById('btnStartRender'); b.click(); b.click(); })()`);
    await sleep(1400);
    s = await cdp.eval(SNAP);
    raw.doubleStart = s.runInfo;
    log('5 double-start creates a single run', s.exporting === true && !!s.runInfo && s.runInfo.recState === 'recording' && s.errorHidden === true, s.runInfo);
    // subsequent render cancel via button
    await cdp.clickSel('#btnCancelRender');
    await sleep(900);
    s = await cdp.eval(SNAP);
    log('5 subsequent render start/cancel after races', s.exporting === false && !s.hasRun && s.settingsHidden === false && s.errorHidden === true, { exporting: s.exporting, hasRun: s.hasRun, audio: s.audio });

    // cancel via Esc during export: close modal first so transport is clickable again
    await cdp.clickSel('#renderCloseBtn');
    await sleep(300);
    // stop whatever the previous cancel may have resumed, then start clean playback
    await cdp.eval(`(() => { if (!audioEl.paused) audioEl.pause(); audioEl.currentTime = 0; })()`);
    await sleep(300);
    await clickUntil(cdp, '#btnPlay', 'audioEl.paused === false', 2400, 3);
    await sleep(500);
    const beforeEsc = await cdp.eval(`(() => ({ paused: audioEl.paused, cur: +audioEl.currentTime.toFixed(2) }))()`);
    await cdp.clickSel('#btnRender');
    await sleep(500);
    await cdp.clickSel('#btnStartRender');
    await sleep(1400);
    let s2 = await cdp.eval(SNAP);
    log('5 export after cancel works', s2.exporting === true && s2.hasRun === true && s2.progressHidden === false, { progress: s2.progress, beforeEsc });
    await cdp.key('Escape', 'Escape', 27);
    await sleep(1200);
    s = await cdp.eval(SNAP);
    log('5 Esc during export cancels + closes + resumes audio', !s.modalOpen && s.modal === null && s.exporting === false && !s.hasRun && !/\bmodal-open\b/.test(s.bodyClass) && beforeEsc.paused === false && s.audio.paused === false && s.audio.cur >= beforeEsc.cur - 0.1, { modal: s.modal, exporting: s.exporting, hasRun: s.hasRun, audio: s.audio, beforeEsc });
    if (!s.audio.paused) { await cdp.clickSel('#btnPlay'); await sleep(300); }

    // ── 6. 9:16 teaser ──
    await cdp.clickSel('#btnRender');
    await sleep(450);
    await clickUntil(cdp, '#aspectSeg button[data-aspect="9:16"]', "state.exp.aspect === '9:16'");
    await pollFrameAspect(cdp, '9:16');
    await sleep(200);
    s = await cdp.eval(SNAP);
    log('6 9:16 720p canvas 720x1280', s.canvas.w === 720 && s.canvas.h === 1280 && s.aspectData === '9:16' && s.frameRect.h > s.frameRect.w, { canvas: s.canvas, frame: s.frameRect, exp: s.exp });
    await cdp.clickSel('#btnStartRender');
    await sleep(1700);
    s = await cdp.eval(SNAP);
    log('6 9:16 export progressing', s.exporting === true && s.hasRun === true && s.progressHidden === false && s.exp.aspect === '9:16', { progress: s.progress, run: s.runInfo });
    await cdp.shot(path.join(OUT, 'exp-10-916-exporting.jpg'));
    await sleep(1500);
    const p6 = await cdp.eval(`(() => ({ pct: document.getElementById('progressPct').textContent, cur: +audioEl.currentTime.toFixed(2), phase: document.getElementById('progressPhase').textContent }))()`);
    log('6 9:16 progress ticks', p6.pct !== '0%' && p6.cur > 0, p6);
    await cdp.clickSel('#btnCancelRender');
    await sleep(900);
    s = await cdp.eval(SNAP);
    log('6 9:16 cancel clean', s.exporting === false && !s.hasRun && s.settingsHidden === false && s.progressHidden === true && s.resultHidden === true && s.aspectData === '9:16', { exporting: s.exporting, settings: s.settingsHidden });
    if (!s.audio.paused) { await cdp.clickSel('#btnPlay'); await sleep(250); }

    // consistency check: 1:1 at 1080p -> 1080x1080 & 9:16 at 1080p -> 1080x1920 via pure state/UI clicks
    await clickUntil(cdp, '#qualitySeg button[data-quality="1080p"]', "state.exp.quality === '1080p'");
    await clickUntil(cdp, '#aspectSeg button[data-aspect="9:16"]', "state.exp.aspect === '9:16'");
    await sleep(500);
    s = await cdp.eval(SNAP);
    log('6 9:16 1080p canvas 1080x1920 + caption', s.canvas.w === 1080 && s.canvas.h === 1920 && /1080 × 1920/.test(s.previewCaption), { canvas: s.canvas, cap: s.previewCaption });
    await clickUntil(cdp, '#aspectSeg button[data-aspect="16:9"]', "state.exp.aspect === '16:9'");
    await sleep(300);
    await clickUntil(cdp, '#qualitySeg button[data-quality="720p"]', "state.exp.quality === '720p'");
    await sleep(450);
    s = await cdp.eval(SNAP);
    log('2 quality switch alone resyncs poster canvas to 1280x720', s.canvas.w === 1280 && s.canvas.h === 720 && /1280 × 720/.test(s.previewCaption) && s.cvPaint && s.cvPaint.colors > 20, { canvas: s.canvas, cap: s.previewCaption, paint: s.cvPaint });
    await pollFrameAspect(cdp, '16:9');

    // ── 7. responsive 1000x700 ──
    await cdp.clickSel('#renderCloseBtn');
    await sleep(300);
    await cdp.resize(1000, 700);
    await sleep(400);
    await cdp.clickSel('#btnRender');
    await sleep(700);
    s = await cdp.eval(SNAP);
    const layExpr = `(() => { const modal = document.querySelector('#renderModal .modal'); const body = document.querySelector('#renderModal .render-body'); const mb = modal.getBoundingClientRect(); const kids = Array.from(document.querySelectorAll('#renderModal .modal-head, #renderModal .preview-column, #renderSettings, .seg, .setting-row, .switch-row, #renderSummary, #btnStartRender, #renderNote')).map(el => { const r = el.getBoundingClientRect(); return { c: el.id || el.className, l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width), sw: el.scrollWidth, cw: el.clientWidth }; }); return { modal: { l: Math.round(mb.left), r: Math.round(mb.right), t: Math.round(mb.top), b: Math.round(mb.bottom), w: Math.round(mb.width), h: Math.round(mb.height) }, body: { sw: body.scrollWidth, cw: body.clientWidth, sh: body.scrollHeight, ch: body.clientHeight, overflowY: getComputedStyle(body).overflowY }, docSW: document.documentElement.scrollWidth, winW: window.innerWidth, winH: window.innerHeight, mk: kids }; })()`;
    lay = await cdp.eval(layExpr);
    log('7 layout 1000x700 no horizontal overflow', lay.modal.l >= 0 && lay.modal.r <= 1000 && lay.modal.t >= 0 && lay.modal.b <= 700 && lay.body.sw <= lay.body.cw + 1 && lay.docSW <= 1000 && lay.mk.every((k) => k.l >= lay.modal.l - 1 && k.r <= lay.modal.r + 1), { modal: lay.modal, body: lay.body, docSW: lay.docSW, mk: lay.mk.map((k) => k.c + ':' + k.w + '/' + k.sw + '/' + k.cw) });
    await cdp.shot(path.join(OUT, 'exp-11-1000x700.jpg'));
    const sc = await cdp.eval(`(() => { const body = document.querySelector('#renderModal .render-body'); body.scrollTop = body.scrollHeight; const b = document.getElementById('btnStartRender').getBoundingClientRect(); const mb = document.querySelector('#renderModal .modal').getBoundingClientRect(); return { scrollTop: body.scrollTop, sh: body.scrollHeight, ch: body.clientHeight, btn: { t: Math.round(b.top), b: Math.round(b.bottom), vis: b.top < mb.bottom && b.bottom > mb.top }, overflowY: getComputedStyle(body).overflowY }; })()`);
    await sleep(250);
    await cdp.shot(path.join(OUT, 'exp-12-1000x700-scrolled.jpg'));
    log('7 Start render button reachable at 1000x700', sc.btn.vis === true && ['auto', 'scroll'].includes(sc.overflowY), sc);
    await cdp.clickSel('#renderCloseBtn');
    await sleep(300);

    // extra: narrow single-column layout 760x700
    await cdp.resize(760, 700);
    await sleep(400);
    await cdp.clickSel('#btnRender');
    await sleep(600);
    const layN = await cdp.eval(layExpr);
    raw.narrow = layN;
    log('7 narrow 760x700 single-column no overflow', layN.modal.l >= 0 && layN.modal.r <= 760 && layN.body.sw <= layN.body.cw + 1 && layN.docSW <= 760 && layN.mk.every((k) => k.l >= layN.modal.l - 1 && k.r <= layN.modal.r + 1), { modal: layN.modal, body: { sw: layN.body.sw, cw: layN.body.cw, sh: layN.body.sh, ch: layN.body.ch, ov: layN.body.overflowY }, bad: layN.mk.filter((k) => k.l < layN.modal.l - 1 || k.r > layN.modal.r + 1 || k.sw > k.cw + 1) });
    await cdp.shot(path.join(OUT, 'exp-13-760x700.jpg'));
    await cdp.key('Escape', 'Escape', 27);
    await sleep(300);
    s = await cdp.eval(SNAP);
    log('7 close after resize clean', !s.modalOpen && !/\bmodal-open\b/.test(s.bodyClass), { modal: s.modal, body: s.bodyClass });
    await cdp.resize(1600, 1000);
    await sleep(300);

    const errors = cdp.consoleErrors();
    console.log('CONSOLE ERRORS:', JSON.stringify(errors));
    const failed = results.filter((r) => !r.ok);
    console.log(`SUMMARY: ${results.length - failed.length}/${results.length} passed; failed=${failed.map((f) => f.name).join(' | ') || 'none'}`);
    fs.writeFileSync(path.join(REPORT, 'export-run.json'), JSON.stringify({ when: new Date().toISOString(), results, notes, errors, samples, layout: lay, raw }, null, 2));
    process.exitCode = failed.length ? 1 : 0;
  } catch (e) {
    console.error('SCENARIO FAILED', e);
    try { console.log('SNAP AT FAILURE', JSON.stringify(await cdp.eval(SNAP))); } catch (e2) { console.log('snap failed', e2.message); }
    try { await cdp.shot(path.join(OUT, 'exp-failure.jpg')); } catch (e3) {}
    console.log('CONSOLE ERRORS:', JSON.stringify(cdp.consoleErrors()));
    fs.writeFileSync(path.join(REPORT, 'export-run.json'), JSON.stringify({ when: new Date().toISOString(), results, notes, crash: String(e && e.stack || e), errors: cdp.consoleErrors(), samples, layout: lay }, null, 2));
    process.exitCode = 1;
  } finally {
    await cdp.close();
  }
})();
