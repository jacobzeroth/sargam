// Scenario: analysis panel + track loading pipeline QA (03-analysis.js)
// Usage: node tools/scenario-analysis.js [section ...]   sections: demos chips chart race upload meta sizes (default: all)
const path = require('path');
const fs = require('fs');
const { launch, sleep } = require('./cdp-lib');
const OUT = 'C:/Users/raymo/AppData/Local/Temp/opencode/shots';
const TMP = 'C:/Users/raymo/AppData/Local/Temp/opencode/ana';
const URL = 'http://127.0.0.1:8765/sargam.html';
const PORT = 9356;
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
}

const READ_ANALYSIS = `(() => {
  const host = document.getElementById('analysisContent');
  const q = (s) => host.querySelector(s);
  const txt = (el) => el ? el.textContent.replace(/\\s+/g, ' ').trim() : null;
  const chips = Array.from(host.querySelectorAll('.section-chip')).map(c => ({ label: c.textContent.replace(/\\s+/g,' ').trim(), start: Number(c.dataset.start), now: c.classList.contains('is-now') }));
  const cv = document.getElementById('energyCanvas');
  let px = null;
  if (cv) {
    try {
      const ctx = cv.getContext('2d');
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let nonEmpty = 0, sumA = 0;
      for (let i = 3; i < d.length; i += 4 * 37) { if (d[i] > 0) nonEmpty++; sumA += d[i]; }
      px = { w: cv.width, h: cv.height, cw: cv.clientWidth, ch: cv.clientHeight, sampled: Math.floor(d.length / (4 * 37)), nonEmpty, sumA, tabindex: cv.getAttribute('tabindex'), aria: cv.getAttribute('aria-label') };
    } catch (e) { px = { error: String(e) }; }
  }
  const dnaEl = q('.dna-name'); let dnOnly = null;
  if (dnaEl) { const cl = dnaEl.cloneNode(true); cl.querySelectorAll('.dna-native').forEach(n => n.remove()); dnOnly = txt(cl); }
  return {
    activeId: state.activeId, loading: state.loading, loadingHidden: document.getElementById('stageLoading').hidden,    loadingText: document.getElementById('stageLoadingText').textContent,
    skeleton: !!q('.analysis-skeleton'), error: txt(q('.analysis-error')),
    mood: txt(q('.mood-word')), moodNote: txt(q('.mood-note')), ring: txt(q('.energy-ring-label b')),
    metrics: Array.from(host.querySelectorAll('.metric-card')).map(c => ({ label: txt(c.querySelector('.metric-label')), value: txt(c.querySelector('.metric-value')), sub: txt(c.querySelector('.metric-sub')) })),
    keySub: txt(q('.metric-card:nth-child(2) .metric-sub')),
    chips, dnaName: txt(q('.dna-name')), dnaNameOnly: dnOnly, dnaNative: txt(q('.dna-native')), dnaMeta: txt(q('.dna-meta')),
    dnaBadges: Array.from(host.querySelectorAll('.dna-badge')).map(x => txt(x)),
    dnaBars: Array.from(host.querySelectorAll('.dna-bar')).map(x => txt(x)),
    dnaStats: Array.from(host.querySelectorAll('.dna-stat')).map(x => txt(x)),
    foot: txt(q('.analysis-foot')),
    canvas: px,
    scrollW: host.scrollWidth, clientW: host.clientWidth, docScrollW: document.documentElement.scrollWidth, winW: window.innerWidth,
    audioT: SargamApp.audioEl.currentTime, dur: state.duration, paused: SargamApp.audioEl.paused,
    toasts: Array.from(document.querySelectorAll('.toast')).map(x => x.textContent.trim())
  };
})()`;

async function boot(cdp) {
  await cdp.goto(URL);
  await cdp.waitFor('document.documentElement.classList.contains("is-ready")', 15000);
  await cdp.waitFor('window.state && state.tracks[0].ready && !state.loading', 40000);
  await cdp.clickSel('.tab-btn[data-tab="analyze"]');
  await sleep(400);
}

async function selectDemo(cdp, id, timeout = 60000) {
  await cdp.clickSel(`.track-card[data-id="${id}"]`);
  await cdp.waitFor(`state.activeId === ${JSON.stringify(id)} && !state.loading && !!state.tracks.find(t => t.id === ${JSON.stringify(id)} && t.ready)`, timeout);
  await sleep(350);
}

async function sectionDemos(cdp) {
  const ids = await cdp.eval('SARGAM_DEMOS.map(d => d.id)');
  for (const id of ids) {
    if (id !== ids[0]) await selectDemo(cdp, id);
    else { await sleep(300); }
    const a = await cdp.eval(READ_ANALYSIS);
    const file = path.join(OUT, `ana-demo-${id}.jpg`);
    await cdp.shot(file);
    console.log(`\n[${id}]`, JSON.stringify({ mood: a.mood, ring: a.ring, metrics: a.metrics.map(m => m.value + ' | ' + m.sub), chips: a.chips.length, dnaName: a.dnaName, dnaNative: a.dnaNative, dnaMeta: a.dnaMeta, badges: a.dnaBadges, bars: a.dnaBars, stats: a.dnaStats, canvas: a.canvas && { w: a.canvas.w, h: a.canvas.h, nonEmpty: a.canvas.nonEmpty, tabindex: a.canvas.tabindex }, scroll: [a.scrollW, a.clientW, a.docScrollW, a.winW] }, null, 1));
    check(`demo ${id}: no skeleton/error`, !a.skeleton && !a.error, a.error || 'ok');
    check(`demo ${id}: mood + ring`, !!a.mood && /^\d+$/.test(a.ring || '') && Number(a.ring) > 0, `${a.mood} / ${a.ring}`);
    check(`demo ${id}: tempo BPM`, /^\d+BPM$/.test(a.metrics[0].value || '') && parseInt(a.metrics[0].value, 10) > 40, a.metrics[0].value);
    check(`demo ${id}: key + camelot + fit`, /Camelot \d+[AB] · \d+% match/.test(a.keySub || '') && !/NaN/.test(a.keySub || '') && !/· 1% match/.test(a.keySub || ''), a.keySub);
    check(`demo ${id}: loudness + dynamics`, /dB RMS/.test(a.metrics[2].value || '') && /dB range/.test(a.metrics[3].value || '') && !/NaN/.test(a.metrics[2].value + a.metrics[3].value), a.metrics[2].value + ' / ' + a.metrics[3].value);
    check(`demo ${id}: section chips >= 5`, a.chips.length >= 5, a.chips.length);
    check(`demo ${id}: dna stats`, a.dnaStats.length === 3 && !/NaN/.test(a.dnaStats.join(' ')), a.dnaStats.join(' | '));
    check(`demo ${id}: dna native not duplicated`, !a.dnaNative || ((a.dnaNameOnly || '').indexOf(a.dnaNative) < 0 && (a.dnaNameOnly || '').trim() !== a.dnaNative), `${a.dnaNameOnly} / ${a.dnaNative}`);
    const hi = a.chips.filter(c => c.now);
    const expNow = a.chips.reduce((k, c, i) => (a.audioT >= c.start - 0.02 ? i : k), -1);
    check(`demo ${id}: one section chip highlighted after load`, hi.length === 1 && Math.max(0, expNow - 1) <= a.chips.indexOf(hi[0]) && a.chips.indexOf(hi[0]) <= expNow, `hi=${JSON.stringify(hi)} t=${a.audioT.toFixed(2)} exp=${expNow}`);
    check(`demo ${id}: canvas non-blank`, a.canvas && a.canvas.nonEmpty > 20 && a.canvas.tabindex === '0' && !!a.canvas.aria, a.canvas && { w: a.canvas.w, h: a.canvas.h, nonEmpty: a.canvas.nonEmpty });
    check(`demo ${id}: footer privacy`, /never leave your browser/.test(a.foot || ''), a.foot);
    check(`demo ${id}: no horizontal overflow`, a.scrollW <= a.clientW + 1 && a.docScrollW <= a.winW + 1, `${a.scrollW}/${a.clientW} doc ${a.docScrollW}/${a.winW}`);
  }
  const errs = cdp.consoleErrors();
  const toasts = await cdp.eval(`Array.from(document.querySelectorAll('.toast')).map(x => x.textContent.trim())`);
  check('demos: no console errors', errs.length === 0, errs);
  check('demos: no error toasts', !toasts.some(t => /couldn|error|fail/i.test(t)), toasts);
}

/* ── shared state reader ── */
const READ_STATE = `(() => {
  const chips = Array.from(document.querySelectorAll('#analysisContent .section-chip'));
  const cv = document.getElementById('energyCanvas');
  let hash = 0, nonEmpty = 0;
  if (cv && cv.width && cv.height) {
    try {
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      for (let i = 0; i < d.length; i += 4 * 53) { hash = (hash * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7 + d[i + 3] * 11) >>> 0; if (d[i + 3] > 0) nonEmpty++; }
    } catch (e) { hash = -1; }
  }
  return {
    id: state.activeId, loading: state.loading, exporting: !!state.exporting, overlayHidden: document.getElementById('stageLoading').hidden,
    t: SargamApp.audioEl.currentTime, dur: state.duration, paused: SargamApp.audioEl.paused,
    chips: chips.map(c => Number(c.dataset.start)), nowIdx: chips.findIndex(c => c.classList.contains('is-now')),
    nowCount: chips.filter(c => c.classList.contains('is-now')).length,
    activeLine: state.activeLine, domActiveLine: Array.from(document.querySelectorAll('.lyric-line')).findIndex(x => x.classList.contains('is-active')),
    hash, nonEmpty, scrollY: window.scrollY, inspectorScroll: (document.getElementById('inspector') || {}).scrollTop || 0,
    docScrollTop: document.scrollingElement.scrollTop, docScrollLeft: document.scrollingElement.scrollLeft
  };
})()`;

function expectedChip(chips, t) {
  let idx = -1;
  for (let i = 0; i < chips.length; i++) if (t >= chips[i] - 1e-6) idx = i;
  return idx;
}

async function pause(cdp) {
  const paused = await cdp.eval('SargamApp.audioEl.paused');
  if (!paused) { await cdp.clickSel('#btnPlay'); await sleep(200); }
  await cdp.eval('SargamApp.audioEl.pause()');
}

async function sectionChips(cdp) {
  const targets = ['nilavu-pesum', 'chaand-ki-guftagu'];
  for (const id of targets) {
    if (await cdp.eval('state.activeId') !== id) await selectDemo(cdp, id);
    await pause(cdp);
    await sleep(250);
    const n = await cdp.eval(`document.querySelectorAll('#analysisContent .section-chip').length`);
    check(`chips[${id}]: found`, n >= 5, n);
    for (let i = 0; i < n; i++) {
      // real mouse click on the chip
      await cdp.clickSel(`#analysisContent .section-chip[data-sec="${i}"]`);
      await sleep(260);
      const s = await cdp.eval(READ_STATE);
      const start = s.chips[i];
      const want = Math.min(start + 0.01, s.dur - 0.03);
      const exp = expectedChip(s.chips, s.t);
      const tol = 0.06;
      check(`chips[${id}] #${i} start=${start.toFixed(2)}: seek`, Math.abs(s.t - want) <= tol, `t=${s.t.toFixed(3)} want=${want.toFixed(3)}`);
      check(`chips[${id}] #${i}: active chip`, s.nowIdx === exp && s.nowCount === 1, `now=${s.nowIdx} exp=${exp} count=${s.nowCount}`);
      if (i === 0 || i === Math.floor(n / 2)) {
        const st = await cdp.eval(`(() => { const cs = Array.from(document.querySelectorAll('#analysisContent .section-chip')); const now = cs.find(c => c.classList.contains('is-now')); const other = cs.find(c => c !== now); if (!now || !other) return null; const a = getComputedStyle(now), b = getComputedStyle(other); return { bg: a.backgroundColor, obg: b.backgroundColor, border: a.borderColor, oborder: b.borderColor, color: a.color }; })()`);
        check(`chips[${id}] #${i}: .is-now has visibly different computed style`, !!st && (st.bg !== st.obg || st.border !== st.oborder), st);
      }
      check(`chips[${id}] #${i}: lyric line follows`, s.activeLine === s.domActiveLine, `state=${s.activeLine} dom=${s.domActiveLine}`);
    }
    // click chip 0 from a later section (regression: lastUI.sections reset to 0)
    await cdp.clickSel(`#analysisContent .section-chip[data-sec="${n - 1}"]`);
    await sleep(250);
    await cdp.clickSel(`#analysisContent .section-chip[data-sec="0"]`);
    await sleep(260);
    const s0 = await cdp.eval(READ_STATE);
    check(`chips[${id}]: chip 0 highlighted after click from last`, s0.nowIdx === 0 && s0.nowCount === 1, `now=${s0.nowIdx} t=${s0.t.toFixed(3)}`);

    // playback across a section boundary
    const b = s0.chips[Math.min(2, n - 1)];
    const from = Math.max(0, b - 1.4);
    await cdp.eval(`(() => { SargamApp.seek(${from}); })()`);
    await sleep(250);
    await cdp.clickSel('#btnPlay');
    let crossed = null;
    for (let k = 0; k < 30; k++) {
      await sleep(220);
      const s = await cdp.eval(READ_STATE);
      if (s.t >= b + 0.15 || s.paused) { crossed = s; break; }
    }
    await pause(cdp);
    await sleep(200);
    const s2 = await cdp.eval(READ_STATE);
    check(`chips[${id}]: playback crosses boundary ${b.toFixed(2)}`, crossed && crossed.t >= b + 0.1, crossed ? `t=${crossed.t.toFixed(2)}` : 'never crossed');
    check(`chips[${id}]: chip follows playback across boundary`, s2.nowIdx === expectedChip(s2.chips, s2.t) && s2.nowCount === 1, `t=${s2.t.toFixed(2)} now=${s2.nowIdx} exp=${expectedChip(s2.chips, s2.t)}`);
    check(`chips[${id}]: active lyric follows playback`, s2.activeLine === s2.domActiveLine, `line=${s2.activeLine} dom=${s2.domActiveLine}`);
  }
}

async function sectionChart(cdp) {
  if (await cdp.eval('state.activeId') !== 'barish-ke-rang') await selectDemo(cdp, 'barish-ke-rang');
  await pause(cdp);
  await cdp.eval(`(() => { SargamApp.seek(0.5); document.getElementById('energyCanvas').scrollIntoView({block:'center'}); })()`);
  await sleep(350);
  const rect = await cdp.eval(`(() => { const r = document.getElementById('energyCanvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  console.log('chart rect', JSON.stringify(rect));
  check('chart: visible rect', rect.w > 100 && rect.h > 40, rect);
  const cy = rect.y + rect.h / 2;
  const before = await cdp.eval(READ_STATE);

  // real pointer drag: press at 20% → move to 40% → move to 75% → release
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x + rect.w * 0.2, y: cy });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x + rect.w * 0.2, y: cy, button: 'left', clickCount: 1 });
  await sleep(200);
  const sDown = await cdp.eval(READ_STATE);
  check('chart: pointerdown seeks to 20%', Math.abs(sDown.t - 0.2 * sDown.dur) < Math.abs(sDown.dur * 0.03), `t=${sDown.t.toFixed(2)} want=${(0.2 * sDown.dur).toFixed(2)}`);

  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x + rect.w * 0.4, y: cy, button: 'left', buttons: 1 });
  await sleep(200);
  const sMove1 = await cdp.eval(READ_STATE);
  check('chart: drag move seeks to 40%', Math.abs(sMove1.t - 0.4 * sMove1.dur) < sMove1.dur * 0.03, `t=${sMove1.t.toFixed(2)} want=${(0.4 * sMove1.dur).toFixed(2)}`);

  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x + rect.w * 0.75, y: cy, button: 'left', buttons: 1 });
  await sleep(200);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x + rect.w * 0.75, y: cy, button: 'left', clickCount: 1 });
  await sleep(300);
  const sUp = await cdp.eval(READ_STATE);
  const dur = sUp.dur;
  check('chart: drag release seeks to 75%', Math.abs(sUp.t - 0.75 * dur) < dur * 0.03, `t=${sUp.t.toFixed(3)} want=${(0.75 * dur).toFixed(3)} dur=${dur}`);
  check('chart: redraw with playhead (pixel hash changed)', sUp.hash !== before.hash && sUp.nonEmpty > 50, `before=${before.hash} after=${sUp.hash} nonEmpty=${sUp.nonEmpty}`);
  check('chart: active chip follows chart seek', sUp.nowIdx === expectedChip(sUp.chips, sUp.t) && sUp.nowCount === 1, `now=${sUp.nowIdx} exp=${expectedChip(sUp.chips, sUp.t)}`);
  check('chart: lyric line follows chart seek', sUp.activeLine === sUp.domActiveLine, `line=${sUp.activeLine} dom=${sUp.domActiveLine}`);

  // right click ignored
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x + rect.w * 0.3, y: cy });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x + rect.w * 0.3, y: cy, button: 'right', buttons: 2, clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x + rect.w * 0.1, y: cy, button: 'right', buttons: 2 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x + rect.w * 0.1, y: cy, button: 'right', clickCount: 1 });
  await sleep(250);
  const sRight = await cdp.eval(READ_STATE);
  check('chart: right-click ignored', Math.abs(sRight.t - sUp.t) < 0.05, `t=${sRight.t.toFixed(3)} was=${sUp.t.toFixed(3)}`);

  // drag that leaves the canvas vertically (pointer capture) still tracks x
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x + rect.w * 0.5, y: cy, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x + rect.w * 0.25, y: rect.y + rect.h + 120, button: 'left', buttons: 1 });
  await sleep(150);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x + rect.w * 0.25, y: rect.y + rect.h + 120, button: 'left', clickCount: 1 });
  await sleep(250);
  const sOut = await cdp.eval(READ_STATE);
  check('chart: drag outside vertically still seeks by x (capture)', Math.abs(sOut.t - 0.25 * dur) < dur * 0.03, `t=${sOut.t.toFixed(2)} want=${(0.25 * dur).toFixed(2)}`);

  // after release, moving mouse does not seek
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x + rect.w * 0.9, y: cy });
  await sleep(180);
  const sNoDrag = await cdp.eval(READ_STATE);
  check('chart: hover after release does not seek', Math.abs(sNoDrag.t - sOut.t) < 0.03, `t=${sNoDrag.t.toFixed(2)} was=${sOut.t.toFixed(2)}`);

  // keyboard when focused
  await cdp.eval(`(() => { document.getElementById('energyCanvas').focus(); SargamApp.seek(10); })()`);
  await sleep(250);
  const k0 = await cdp.eval(READ_STATE);
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 });
  await sleep(250);
  const k1 = await cdp.eval(READ_STATE);
  check('chart: focused ArrowRight seeks +5s', Math.abs(k1.t - Math.min(k0.t + 5, dur - 0.03)) < 0.08, `t=${k1.t.toFixed(2)} from=${k0.t.toFixed(2)}`);
  check('chart: ArrowRight does not scroll page/panel', k1.scrollY === k0.scrollY && k1.inspectorScroll === k0.inspectorScroll && k1.docScrollTop === k0.docScrollTop && k1.docScrollLeft === 0, `scrollY ${k0.scrollY}->${k1.scrollY} insp ${k0.inspectorScroll}->${k1.inspectorScroll}`);
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, nativeVirtualKeyCode: 37 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, nativeVirtualKeyCode: 37 });
  await sleep(250);
  const k2 = await cdp.eval(READ_STATE);
  check('chart: focused ArrowLeft seeks -5s', Math.abs(k2.t - Math.max(0, k1.t - 5)) < 0.08, `t=${k2.t.toFixed(2)} from=${k1.t.toFixed(2)}`);
  check('chart: ArrowLeft does not scroll', k2.scrollY === k1.scrollY && k2.inspectorScroll === k1.inspectorScroll, `scrollY ${k1.scrollY}->${k2.scrollY} insp ${k1.inspectorScroll}->${k2.inspectorScroll}`);
  // backward past 0 clamps at 0
  await cdp.eval(`(() => { SargamApp.seek(1); document.getElementById('energyCanvas').focus(); })()`);
  await sleep(200);
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, nativeVirtualKeyCode: 37 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, nativeVirtualKeyCode: 37 });
  await sleep(220);
  const k3 = await cdp.eval(READ_STATE);
  check('chart: ArrowLeft clamps at 0', k3.t < 0.05, `t=${k3.t.toFixed(3)}`);

  // unfocused: ArrowRight goes through the global shortcut (document), canvas handler not involved
  await cdp.eval(`(() => { SargamApp.seek(10); document.getElementById('btnPlay').focus(); })()`);
  await sleep(200);
  const u0 = await cdp.eval(READ_STATE);
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 });
  await sleep(220);
  const u1 = await cdp.eval(READ_STATE);
  check('chart: unfocused ArrowRight uses app shortcut (+5s, no scroll, single seek)', Math.abs(u1.t - Math.min(u0.t + 5, dur - 0.03)) < 0.08 && u1.scrollY === u0.scrollY, `t=${u1.t.toFixed(2)} from=${u0.t.toFixed(2)}`);

  // guard while loading
  await cdp.eval(`(() => { SargamApp.seek(20); state.loading = true; })()`);
  await sleep(150);
  const l0 = await cdp.eval(READ_STATE);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x + rect.w * 0.15, y: cy, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x + rect.w * 0.15, y: cy, button: 'left', clickCount: 1 });
  await sleep(150);
  await cdp.eval(`document.getElementById('energyCanvas').focus()`);
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 });
  await sleep(220);
  const l1 = await cdp.eval(READ_STATE);
  await cdp.eval(`state.loading = false`);
  check('chart: ignores seek while state.loading', Math.abs(l1.t - l0.t) < 0.03, `t=${l1.t.toFixed(2)} was=${l0.t.toFixed(2)}`);

  // guard while exporting
  await cdp.eval(`(() => { state.exporting = true; })()`);
  await sleep(100);
  const e0 = await cdp.eval(READ_STATE);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x + rect.w * 0.85, y: cy, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x + rect.w * 0.85, y: cy, button: 'left', clickCount: 1 });
  await sleep(150);
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 });
  await sleep(200);
  const e1 = await cdp.eval(READ_STATE);
  await cdp.eval(`state.exporting = false`);
  check('chart: ignores seek while state.exporting', Math.abs(e1.t - e0.t) < 0.03, `t=${e1.t.toFixed(2)} was=${e0.t.toFixed(2)}`);
}

async function sectionRace(cdp) {
  // fresh page so the two chosen demos are not cached yet
  await cdp.goto(URL);
  await cdp.waitFor('document.documentElement.classList.contains("is-ready")', 15000);
  await cdp.waitFor('window.state && state.tracks[0].ready && !state.loading', 40000);
  await cdp.clickSel('.tab-btn[data-tab="analyze"]');
  await sleep(300);
  const order = await cdp.eval('SARGAM_DEMOS.map(d => d.id)');
  const A = order[2], B = order[3];
  // rapid clicks A -> B -> A? First test: A then B (last = B)
  await cdp.clickSel(`.track-card[data-id="${A}"]`);
  await sleep(70);
  await cdp.clickSel(`.track-card[data-id="${B}"]`);
  const t0 = Date.now();
  await cdp.waitFor(`state.activeId === ${JSON.stringify(B)} && !state.loading && !!state.tracks.find(t => t.id === ${JSON.stringify(B)} && t.ready)`, 60000);
  const ms = Date.now() - t0;
  await sleep(400);
  const s = await cdp.eval(READ_ANALYSIS);
  const st = await cdp.eval(READ_STATE);
  check(`race A→B (${A}→${B}): last clicked active+ready in ${ms}ms`, st.id === B && !st.loading && st.overlayHidden, { id: st.id, loading: st.loading, overlayHidden: st.overlayHidden });
  check('race A→B: analysis is for B (title/meta match)', (await cdp.eval(`(() => { const t = state.tracks.find(t => t.id === ${JSON.stringify(B)}); return document.getElementById('nowTitle').textContent === ((t.lang !== 'en' && t.titleNative && t.titleNative !== t.title) ? t.titleNative : t.title); })()`)), await cdp.eval(`document.getElementById('nowTitle').textContent`));
  check('race A→B: chip count matches B analysis', s.chips.length === (await cdp.eval(`state.tracks.find(t => t.id === ${JSON.stringify(B)}).analysis.sections.length`)), `${s.chips.length}`);
  check('race A→B: canvas drawn', s.canvas && s.canvas.nonEmpty > 20, s.canvas && s.canvas.nonEmpty);
  check('race A→B: no skeleton', !s.skeleton);
  const cachedA = await cdp.eval(`(() => { const t = state.tracks.find(t => t.id === ${JSON.stringify(A)}); return { ready: t.ready, hasUrl: !!t.audioUrl, hasAnalysis: !!t.analysis }; })()`);
  check('race A→B: stale A still cached for later', cachedA.ready && cachedA.hasUrl && cachedA.hasAnalysis, cachedA);
  // reselect cached A → instant, no synthesis
  const t1 = Date.now();
  await cdp.clickSel(`.track-card[data-id="${A}"]`);
  await cdp.waitFor(`state.activeId === ${JSON.stringify(A)} && !state.loading && SargamApp.audioEl.dataset.trackId === ${JSON.stringify(A)}`, 15000);
  const msA = Date.now() - t1;
  check(`race: cached A reselect instant (${msA}ms)`, msA < 1200, msA);
  const sA = await cdp.eval(READ_ANALYSIS);
  check('race: cached A analysis rendered', !sA.skeleton && sA.chips.length >= 5 && sA.canvas && sA.canvas.nonEmpty > 20, { chips: sA.chips.length });
  // rapid triple: B (cached) -> C (uncached) -> B (cached) => final B, must not get stuck loading
  const C = order[4];
  await cdp.clickSel(`.track-card[data-id="${C}"]`);
  await sleep(60);
  await cdp.clickSel(`.track-card[data-id="${B}"]`);
  await sleep(150);
  await cdp.waitFor(`state.activeId === ${JSON.stringify(B)} && !state.loading && !!state.tracks.find(t => t.id === ${JSON.stringify(B)} && t.ready)`, 8000);
  await sleep(300);
  const sB = await cdp.eval(READ_ANALYSIS);
  const stB = await cdp.eval(READ_ANALYSIS);
  check('race C→B(cached): final is B, overlay hidden, analysis ok', stB.activeId === B && !stB.loading && stB.loadingHidden && !sB.skeleton && sB.chips.length >= 5 && sB.canvas.nonEmpty > 20, { id: stB.activeId, loading: stB.loading, chips: sB.chips.length });
  check('race C→B: audioEl src is B', (await cdp.eval('SargamApp.audioEl.dataset.trackId')) === B, await cdp.eval('SargamApp.audioEl.dataset.trackId'));
  // wait for stale C synth to finish, then select C → should be cached & instant, no stuck state
  await cdp.waitFor(`(() => { const t = state.tracks.find(t => t.id === ${JSON.stringify(C)}); return !!(t && t.ready); })()`, 40000);
  await sleep(300);
  const afterC = await cdp.eval(READ_ANALYSIS);
  check('race: stale C cached in background without disturbing active B', afterC.activeId === B && !afterC.loading && afterC.loadingHidden && !afterC.skeleton, { id: afterC.activeId, loading: afterC.loading });
  const t2 = Date.now();
  await cdp.clickSel(`.track-card[data-id="${C}"]`);
  await cdp.waitFor(`state.activeId === ${JSON.stringify(C)} && !state.loading && SargamApp.audioEl.dataset.trackId === ${JSON.stringify(C)}`, 10000);
  check(`race: cached C select instant (${Date.now() - t2}ms)`, Date.now() - t2 < 1200, Date.now() - t2);
  const errs = cdp.consoleErrors();
  check('race: no console errors', errs.length === 0, errs);
}

function writeTestWav(file) {
  // 10 s, stereo, 22050 Hz, 16-bit PCM: 220 Hz sine + kick-ish pulses at 2 Hz (120 BPM) + soft 440 Hz
  const sr = 22050, secs = 10, ch = 2, n = sr * secs;
  const data = Buffer.alloc(n * ch * 2);
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const beatPhase = (t * 2) % 1; // 120 bpm
    const env = Math.exp(-beatPhase * 9);
    const kick = Math.sin(2 * Math.PI * (55 + 60 * Math.exp(-beatPhase * 25)) * t) * env * 0.55;
    const lead = Math.sin(2 * Math.PI * 220 * t) * (0.16 + 0.08 * Math.sin(2 * Math.PI * 0.2 * t));
    const third = Math.sin(2 * Math.PI * 330 * t) * 0.1;
    const hat = rnd() * 0.05 * Math.exp(-((t * 4) % 1) * 14); // 16ths-ish ticks
    const bar = Math.floor(t / 2) % 4;
    const sustain = 0.12 * Math.sin(2 * Math.PI * 110 * t) * (bar === 0 ? 0.5 : 1);
    const fade = Math.min(1, t / 0.15, (secs - t) / 0.4);
    const L = (kick + lead + third + hat + sustain) * 0.5 * fade;
    const R = (kick * 0.95 + lead * 0.8 + third * 0.6 + hat * 1.2 + sustain) * 0.5 * fade;
    data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(L * 32767))), i * 4);
    data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(R * 32767))), i * 4 + 2);
  }
  const hdr = Buffer.alloc(44);
  hdr.write('RIFF', 0); hdr.writeUInt32LE(36 + data.length, 4); hdr.write('WAVE', 8);
  hdr.write('fmt ', 12); hdr.writeUInt32LE(16, 16); hdr.writeUInt16LE(1, 20); hdr.writeUInt16LE(ch, 22);
  hdr.writeUInt32LE(sr, 24); hdr.writeUInt32LE(sr * ch * 2, 28); hdr.writeUInt16LE(ch * 2, 32); hdr.writeUInt16LE(16, 34);
  hdr.write('data', 36); hdr.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([hdr, data]));
  return file;
}

async function sectionUpload(cdp) {
  const wav = writeTestWav(path.join(TMP, 'test.wav'));
  const txt = path.join(TMP, 'test.txt');
  fs.writeFileSync(txt, 'Testing one two three\nDancing in the morning light\nEvery single beat is free\nSinging till the end of night\n');
  // record loading overlay text + state.loading transitions
  await cdp.eval(`(() => {
    window.__loadLog = [];
    const el = document.getElementById('stageLoadingText');
    let last = '';
    window.__loadTimer = setInterval(() => {
      const txt = el ? el.textContent : '';
      const hidden = document.getElementById('stageLoading')?.hidden;
      if (!hidden && txt !== last) { window.__loadLog.push({ text: txt, t: performance.now() }); last = txt; }
    }, 10);
  })()`);
  const beforeIds = await cdp.eval('state.tracks.map(t => t.id)');
  await cdp.send('DOM.enable');
  const doc = await cdp.send('DOM.getDocument', { depth: 1 });
  const node = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#audioInput' });
  check('upload: #audioInput found', !!node.nodeId, node.nodeId);
  await cdp.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [path.resolve(wav)] });
  const t0 = Date.now();
  await cdp.waitFor(`state.tracks.length > ${beforeIds.length} && !!state.tracks[0] && !state.tracks[0].isDemo && state.tracks[0].ready && state.activeId === state.tracks[0].id && !state.loading`, 25000);
  const ms = Date.now() - t0;
  await sleep(500);
  const loadLog = await cdp.eval('window.__loadLog');
  const a = await cdp.eval(READ_ANALYSIS);
  const tr = await cdp.eval(`(() => { const t = state.tracks[0]; return { id: t.id, title: t.title, artist: t.artist, album: t.album, ready: t.ready, isDemo: t.isDemo, dur: t.duration, anDur: t.analysis && t.analysis.duration, lang: t.lang, lines: (t.lines || []).length }; })()`);
  const now = await cdp.eval(`(() => ({ title: document.getElementById('nowTitle').textContent, artist: document.getElementById('nowArtist').textContent, badge: document.getElementById('nowLangBadge').textContent, mood: document.getElementById('stageMood').textContent, metaTitle: document.getElementById('metaTitle').value, metaArtist: document.getElementById('metaArtist').value, metaAlbum: document.getElementById('metaAlbum').value, metaLang: document.getElementById('metaLang').value }))()`);
  console.log('upload:', JSON.stringify({ ms, loadLog: loadLog.map(x => x.text), a: { mood: a.mood, ring: a.ring, metrics: a.metrics, keySub: a.keySub, chips: a.chips.length, dna: a.dnaName, stats: a.dnaStats, canvas: a.canvas && { w: a.canvas.w, h: a.canvas.h, nonEmpty: a.canvas.nonEmpty } }, tr, now, toasts: a.toasts }, null, 1));
  check(`upload: loading text shown for upload (${JSON.stringify(loadLog.map(x => x.text))})`, loadLog.some(x => /^Listening to /.test(x.text)), loadLog.map(x => x.text));
  check(`upload: no composing text for upload`, !loadLog.some(x => /Composing/.test(x.text)), loadLog.map(x => x.text));
  check(`upload: loaded in ${ms}ms, ready+active`, tr.ready && !tr.isDemo && a.activeId === tr.id, tr.id);
  check('upload: duration ~10s', Math.abs(a.dur - 10) < 0.25 && Math.abs((tr.anDur || 0) - 10) < 0.25 && Math.abs((tr.dur || 0) - 10) < 0.25, `state.dur=${a.dur} track.dur=${tr.dur} anDur=${tr.anDur}`);
  check('upload: title from filename', tr.title === 'Test', tr.title);
  check('upload: analysis card rendered', !a.skeleton && !!a.mood && /^\d+$/.test(a.ring || '') && a.chips.length >= 3, { mood: a.mood, ring: a.ring, chips: a.chips.length });
  check('upload: tempo plausible', /^\d+BPM$/.test(a.metrics[0].value || '') && parseInt(a.metrics[0].value, 10) >= 60, a.metrics[0].value + ' ' + a.metrics[0].sub);
  check('upload: key line no NaN', /Camelot \d+[AB] · \d+% match/.test(a.keySub || '') && !/NaN/.test(JSON.stringify(a.metrics)), a.keySub);
  check('upload: canvas non-blank', a.canvas && a.canvas.nonEmpty > 20, a.canvas && { w: a.canvas.w, h: a.canvas.h, nonEmpty: a.canvas.nonEmpty });
  check('upload: no error toasts', !a.toasts.some(t => /couldn|error|fail|wrong/i.test(t)), a.toasts);
  check('upload: meta now-playing', now.title === 'Test' && /Unknown artist/.test(now.artist) && now.metaTitle === 'Test' && now.metaLang === tr.lang, now);

  // chip click + chart on the uploaded track (upload path switches to the Lyrics tab automatically)
  const tabAfterUpload = await cdp.eval('state.tab');
  await cdp.clickSel('.tab-btn[data-tab="analyze"]');
  await sleep(350);
  await cdp.shot(path.join(OUT, 'ana-upload.jpg'), { quality: 80 });
  await pause(cdp);
  const chipsN = a.chips.length;
  if (chipsN >= 2) {
    const last = chipsN - 1;
    await cdp.clickSel(`#analysisContent .section-chip[data-sec="${last}"]`);
    await sleep(300);
    const s = await cdp.eval(READ_STATE);
    check('upload: chip click seeks', Math.abs(s.t - s.chips[last]) < 0.08 && s.nowIdx === last, `t=${s.t.toFixed(2)} start=${s.chips[last]} now=${s.nowIdx} tabAfterUpload=${tabAfterUpload}`);
  }
  // chart pointer seek on uploaded track
  const urect = await cdp.eval(`(() => { const r = document.getElementById('energyCanvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: urect.x + urect.w * 0.5, y: urect.y + urect.h / 2, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: urect.x + urect.w * 0.5, y: urect.y + urect.h / 2, button: 'left', clickCount: 1 });
  await sleep(300);
  const us = await cdp.eval(READ_STATE);
  check('upload: chart click seeks to ~50%', Math.abs(us.t - 0.5 * us.dur) < us.dur * 0.03 && us.nowIdx === expectedChip(us.chips, us.t), `t=${us.t.toFixed(2)} dur=${us.dur} now=${us.nowIdx}`);

  // attach a plain .txt lyrics via the audio input (no audio → importLyricsFile path) to exercise detectTrackLang on _plainSource
  await cdp.eval(`document.getElementById('lrcEditor') && 0`);
  const cdpDoc = await cdp.send('DOM.getDocument', { depth: 1 });
  const node2 = await cdp.send('DOM.querySelector', { nodeId: cdpDoc.root.nodeId, selector: '#audioInput' });
  await cdp.send('DOM.setFileInputFiles', { nodeId: node2.nodeId, files: [path.resolve(txt)] });
  await sleep(900);
  const afterTxt = await cdp.eval(`(() => { const t = state.tracks[0]; return { tab: state.tab, lines: (t.lines || []).length, lang: t.lang, langInfo: t.langInfo && { code: t.langInfo.code, name: t.langInfo.name, wordCount: t.langInfo.wordCount }, title: t.title, toasts: Array.from(document.querySelectorAll('.toast')).map(x => x.textContent.trim()) }; })()`);
  console.log('txt attach:', JSON.stringify(afterTxt));
  check('upload: plain .txt attach adds lines & detects language', afterTxt.lines >= 4 && afterTxt.langInfo && afterTxt.langInfo.code === 'en', afterTxt);

  // remove the imported track via its .track-remove
  const rm = await cdp.eval(`(() => { const b = document.querySelector('.track-remove[data-remove="${tr.id}"]'); return !!b; })()`);
  check('upload: track-remove button present', rm);
  if (rm) {
    await cdp.eval(`(() => { const b = document.querySelector('.track-remove[data-remove="${tr.id}"]'); if (b) b.scrollIntoView({block:'center'}); return b ? b.getBoundingClientRect().toJSON() : null; })()`);
    await sleep(120);
    await cdp.clickSel(`.track-remove[data-remove="${tr.id}"]`);
    await cdp.waitFor(`!state.tracks.some(t => t.id === ${JSON.stringify(tr.id)})`, 6000);
    await cdp.waitFor(`!state.loading && !!state.activeId && state.activeId !== ${JSON.stringify(tr.id)}`, 40000);
    await sleep(400);
    const after = await cdp.eval(READ_ANALYSIS);
    check('upload: after remove, falls back to a demo with analysis', !after.skeleton && after.activeId !== tr.id && after.chips.length >= 3, { id: after.activeId, chips: after.chips.length });
  }
  const errs = cdp.consoleErrors();
  check('upload: no console errors', errs.length === 0, errs);
}

async function sectionMeta(cdp) {
  const ids = await cdp.eval('SARGAM_DEMOS.map(d => d.id)');
  let prevTitle = null;
  for (const id of ids) {
    if (await cdp.eval('state.activeId') !== id) await selectDemo(cdp, id);
    await sleep(250);
    const m = await cdp.eval(`(() => {
      const t = SargamApp.activeTrack();
      const nt = document.getElementById('nowTitle');
      return {
        id: t.id, title: t.title, titleNative: t.titleNative, lang: t.lang, artist: t.artist, album: t.album, year: t.year, genre: t.genre,
        nowTitle: nt.textContent, nowTitleAttr: nt.getAttribute('title'), nowTitleDir: nt.dir, nowTitleClass: nt.className,
        nowArtist: document.getElementById('nowArtist').textContent, badge: document.getElementById('nowLangBadge').textContent,
        stageMood: document.getElementById('stageMood').textContent, renderSub: document.getElementById('renderSub').textContent,
        coverCaption: document.getElementById('coverCaption').textContent, docTitle: document.title,
        metaTitle: document.getElementById('metaTitle').value, metaArtist: document.getElementById('metaArtist').value, metaAlbum: document.getElementById('metaAlbum').value, metaLang: document.getElementById('metaLang').value,
        trackListActive: Array.from(document.querySelectorAll('.track-card.is-active')).map(c => c.dataset.id)
      };
    })()`);
    console.log(`meta[${id}]`, JSON.stringify(m));
    const expectTitle = (m.lang !== 'en' && m.titleNative && m.titleNative !== m.title) ? m.titleNative : m.title;
    check(`meta[${id}]: nowTitle`, m.nowTitle === expectTitle && m.trackListActive.length === 1 && m.trackListActive[0] === id, `${m.nowTitle} vs ${expectTitle}`);
    check(`meta[${id}]: native title not duplicated`, m.nowTitle.split(m.titleNative || '\u0000').length <= 2 && (m.nowTitleAttr || '').split(m.titleNative || '\u0000').length <= 2, `${m.nowTitle} / ${m.nowTitleAttr}`);
    check(`meta[${id}]: artist/album/badge`, m.nowArtist.includes(m.artist) && m.nowArtist.includes(m.album) && m.badge === m.lang.toUpperCase(), m.nowArtist + ' / ' + m.badge);
    check(`meta[${id}]: stage mood/renderSub/coverCaption`, !!m.stageMood && m.renderSub.includes(m.title) && /Live visualiser/.test(m.coverCaption) && m.docTitle.startsWith(m.title), m.stageMood + ' | ' + m.renderSub);
    check(`meta[${id}]: meta form fields`, m.metaTitle === m.title && m.metaArtist === m.artist && m.metaAlbum === m.album && m.metaLang === m.lang, `${m.metaTitle}/${m.metaArtist}/${m.metaAlbum}/${m.metaLang}`);
    if (prevTitle) check(`meta[${id}]: nowTitle changed from previous`, prevTitle !== m.nowTitle, `${prevTitle} -> ${m.nowTitle}`);
    prevTitle = m.nowTitle;
    // year/genre shown somewhere? check track fields are sane
    check(`meta[${id}]: year/genre sane`, /^\d{4}$/.test(String(m.year)) && !!m.genre && !/undefined|NaN/.test(String(m.year) + m.genre), `${m.year} / ${m.genre}`);
  }
}

async function sectionSizes(cdp) {
  if (await cdp.eval('state.activeId') !== 'chaand-ki-guftagu') await selectDemo(cdp, 'chaand-ki-guftagu');
  await cdp.eval(`document.getElementById('inspector').scrollTop = 0`);
  await sleep(200);
  for (const [w, h, label] of [[1600, 1000, '1600'], [1440, 900, '1440'], [1000, 700, '1000'], [390, 844, '390']]) {
    await cdp.resize(w, h);
    await sleep(450);
    if (w <= 1320) {
      const hasDrawer = await cdp.eval(`!!document.getElementById('btnInspector') && getComputedStyle(document.getElementById('btnInspector')).display !== 'none'`);
      if (hasDrawer) { await cdp.clickSel('#btnInspector'); await sleep(450); }
      if (w <= 900) {
        // at <=900 the library drawer may overlay; inspector should be on top when opened via btnInspector
      }
    }
    await cdp.eval(`(() => { const t = document.querySelector('.tab-btn[data-tab="analyze"]'); if (t) t.click(); })()`);
    await sleep(500);
    const info = await cdp.eval(`(() => {
      const host = document.getElementById('analysisContent');
      const insp = document.getElementById('inspector');
      const cv = document.getElementById('energyCanvas');
      const hr = host.getBoundingClientRect(), ir = insp.getBoundingClientRect();
      const out = { winW: innerWidth, winH: innerHeight, drawerOpen: insp.classList.contains('is-open'), inspRect: { x: Math.round(ir.left), w: Math.round(ir.width), h: Math.round(ir.height) }, hostW: host.clientWidth, hostScrollW: host.scrollWidth, hostScrollH: host.scrollHeight, hostClientH: host.clientHeight, docScrollW: document.documentElement.scrollWidth, docScrollH: document.documentElement.scrollHeight };
      // any element inside analysis overflowing the host horizontally?
      const over = [];
      host.querySelectorAll('*').forEach(el => { const r = el.getBoundingClientRect(); if (r.width && (r.right > hr.right + 1 || r.left < hr.left - 1)) over.push((el.className || el.tagName) + ':' + Math.round(r.left) + '-' + Math.round(r.right)); });
      out.overflowers = over.slice(0, 8);
      if (cv) {
        const cr = cv.getBoundingClientRect(), wrap = cv.parentElement;
        const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let ne = 0; for (let i = 3; i < d.length; i += 4 * 41) if (d[i] > 0) ne++;
        out.canvas = { cw: Math.round(cr.width), ch: Math.round(cr.height), wrapW: wrap.clientWidth, wrapH: wrap.clientHeight, bw: cv.width, bh: cv.height, dpr: devicePixelRatio, nonEmpty: ne };
      }
      // chips wrapping check
      out.chips = Array.from(host.querySelectorAll('.section-chip')).map(c => { const r = c.getBoundingClientRect(); return { right: Math.round(r.right), top: Math.round(r.top), clipped: c.scrollWidth > c.clientWidth + 1 }; });
      // every metric value/sub must be fully visible (no ellipsis clipping)
      out.metrics = Array.from(host.querySelectorAll('.metric-card')).map(c => {
        const v = c.querySelector('.metric-value'), s = c.querySelector('.metric-sub'), r = c.getBoundingClientRect();
        return { label: (c.querySelector('.metric-label') || {}).textContent, cardW: Math.round(r.width), value: v && v.textContent.trim(), vClip: v ? (v.scrollWidth > v.clientWidth + 1) : null, sub: s && s.textContent.trim(), sClip: s ? (s.scrollWidth > s.clientWidth + 1 || s.scrollHeight > s.clientHeight + 1) : null, sH: s ? Math.round(s.getBoundingClientRect().height) : null, sW: s ? Math.round(s.getBoundingClientRect().width) : null, sSW: s ? s.scrollWidth : null };
      });
      return out;
    })()`);
    console.log(`\n[size ${label}]`, JSON.stringify(info));
    const tag = label === '1600' ? '1600x1000' : label === '1440' ? '1440x900' : label === '1000' ? '1000x700' : '390x844';
    await cdp.shot(path.join(OUT, `ana-size-${tag}.jpg`), { quality: 80 });
    const keyM = info.metrics && info.metrics[1];
    check(`size ${tag}: key sub reads "Camelot …% match" and is not clipped`, !!keyM && /^Camelot \d+[AB] · \d+% match$/.test(keyM.sub || '') && keyM.sClip === false, keyM);
    check(`size ${tag}: no metric value/sub clipped`, !!info.metrics && info.metrics.every(m => m.vClip === false && m.sClip === false), (info.metrics || []).filter(m => m.vClip !== false || m.sClip !== false));
    check(`size ${tag}: ${w <= 1320 ? 'drawer open' : 'panel visible'}`, w <= 1320 ? info.drawerOpen : info.inspRect.w > 200, info.inspRect);
    check(`size ${tag}: no horizontal overflow`, info.hostScrollW <= info.hostW + 1 && info.docScrollW <= info.winW + 1 && info.overflowers.length === 0, { host: [info.hostScrollW, info.hostW], doc: [info.docScrollW, info.winW], over: info.overflowers });
    check(`size ${tag}: canvas fits wrap`, info.canvas && Math.abs(info.canvas.cw - info.canvas.wrapW) <= 2 && Math.abs(info.canvas.ch - info.canvas.wrapH) <= 2 && Math.abs(info.canvas.bw - Math.round(info.canvas.cw * Math.min(info.canvas.dpr, 2))) <= 1 && info.canvas.nonEmpty > 10, info.canvas);
    check(`size ${tag}: chips within host`, info.chips.every(c => c.right <= info.inspRect.x + info.inspRect.w + 1 && !c.clipped), info.chips.filter(c => c.right > info.inspRect.x + info.inspRect.w + 1 || c.clipped).length);
    if (w !== 1600) {
      // close drawers for the next resize
      await cdp.eval(`(() => { if (window.closeDrawers) closeDrawers(); })()`);
      await sleep(150);
    }
  }
  // DPR 2 check
  await cdp.resize(1600, 1000);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 2, mobile: false });
  await sleep(400);
  await cdp.eval(`(() => { if (window.drawEnergyChart) drawEnergyChart(SargamApp.audioEl.currentTime || 0, state.duration); })()`);
  await sleep(300);
  const dpr2 = await cdp.eval(`(() => { const cv = document.getElementById('energyCanvas'); const wrap = cv.parentElement; const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let ne = 0; for (let i = 3; i < d.length; i += 4 * 97) if (d[i] > 0) ne++; return { dpr: devicePixelRatio, bw: cv.width, bh: cv.height, cw: wrap.clientWidth, ch: wrap.clientHeight, nonEmpty: ne }; })()`);
  check('DPR 2: canvas backing store = 2x css, non-blank', dpr2.dpr === 2 && Math.abs(dpr2.bw - dpr2.cw * 2) <= 2 && Math.abs(dpr2.bh - dpr2.ch * 2) <= 2 && dpr2.nonEmpty > 20, dpr2);
  // during loading / no analysis: drawEnergyChart & updateSectionNow must not throw
  const guard = await cdp.eval(`(() => { const r = {}; try { drawEnergyChart(1, 10); r.noAnalysis = 'ok'; } catch (e) { r.noAnalysis = String(e); } try { updateSectionNow(1); r.section = 'ok'; } catch (e) { r.section = String(e); } return r; })()`);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  check('robustness: drawEnergyChart/updateSectionNow safe without analysis', guard.noAnalysis === 'ok' && guard.section === 'ok', guard);
}

async function sectionRobust(cdp) {
  // --- loading overlay + skeleton during an uncached demo load
  await cdp.goto(URL);
  await cdp.waitFor('document.documentElement.classList.contains("is-ready")', 15000);
  await cdp.waitFor('window.state && state.tracks[0].ready && !state.loading', 40000);
  await cdp.clickSel('.tab-btn[data-tab="analyze"]');
  await sleep(300);
  const order = await cdp.eval('SARGAM_DEMOS.map(d => d.id)');
  await cdp.eval(`(() => { window.__loadLog = []; const el = document.getElementById('stageLoadingText'); let last = ''; window.__lt = setInterval(() => { const o = document.getElementById('stageLoading'); const tx = el ? el.textContent : ''; const sk = !!document.querySelector('#analysisContent .analysis-skeleton'); if (!o.hidden && (tx !== last || sk)) { if (!window.__loadLog.some(x => x.text === tx)) window.__loadLog.push({ text: tx, skeleton: sk, overlayDisplay: getComputedStyle(o).display }); last = tx; } }, 10); })()`);
  // double click the same uncached demo quickly (tests duplicate-synthesis cost + consistent end state)
  const D = order[1];
  const t0 = Date.now();
  await cdp.clickSel(`.track-card[data-id="${D}"]`);
  await sleep(80);
  await cdp.clickSel(`.track-card[data-id="${D}"]`);
  await cdp.waitFor(`state.activeId === ${JSON.stringify(D)} && !state.loading && !!state.tracks.find(t => t.id === ${JSON.stringify(D)} && t.ready)`, 60000);
  const dblMs = Date.now() - t0;
  await sleep(350);
  const log = await cdp.eval('window.__loadLog');
  await cdp.eval('clearInterval(window.__lt)');
  const sD = await cdp.eval(READ_ANALYSIS);
  console.log('double-click same uncached demo:', dblMs + 'ms', JSON.stringify(log));
  check('robust: demo loading overlay text is "Composing …"', log.some(x => /^Composing “.+”…$/.test(x.text)) && log.every(x => x.overlayDisplay !== 'none'), log);
  check('robust: skeleton shown while loading', log.some(x => x.skeleton), log.map(x => x.skeleton));
  check(`robust: double-click same uncached demo ends ready (${dblMs}ms)`, sD.activeId === D && !sD.loading && sD.loadingHidden && !sD.skeleton && sD.chips.length >= 5, { id: sD.activeId, chips: sD.chips.length });
  check('robust: double-click same uncached demo took < 1.9x single synth', dblMs < 11000, dblMs);

  // --- re-click the active, ready card while paused resumes playback; while playing keeps playing
  await pause(cdp);
  await cdp.clickSel(`.track-card[data-id="${D}"]`);
  await sleep(500);
  const playing = await cdp.eval('!SargamApp.audioEl.paused && state.activeId === ' + JSON.stringify(D) + ' && !state.loading');
  check('robust: re-click active ready card resumes playback without reloading', playing, playing);
  await cdp.clickSel(`.track-card[data-id="${D}"]`);
  await sleep(300);
  const stillPlaying = await cdp.eval('!SargamApp.audioEl.paused && state.activeId === ' + JSON.stringify(D));
  check('robust: re-click active playing card keeps playing', stillPlaying, stillPlaying);
  await pause(cdp);

  // --- switching tracks while exporting is refused
  const before = await cdp.eval('state.activeId');
  await cdp.eval('state.exporting = true');
  await cdp.clickSel(`.track-card[data-id="${order[0]}"]`);
  await sleep(350);
  const after = await cdp.eval('({ id: state.activeId, toasts: Array.from(document.querySelectorAll(".toast")).map(x => x.textContent.trim()), loading: state.loading })');
  await cdp.eval('state.exporting = false');
  check('robust: track switch refused while exporting (toast, activeId unchanged)', after.id === before && after.toasts.some(t => /render is in progress/i.test(t)) && !after.loading, after);

  // --- playback redraws energy chart + section chip (hash changes while playing at same section)
  await cdp.eval(`(() => { SargamApp.seek(12); })()`);
  await sleep(250);
  await cdp.clickSel('#btnPlay');
  const h0 = await cdp.eval(READ_STATE);
  await sleep(700);
  const h1 = await cdp.eval(READ_STATE);
  await sleep(500);
  const h2 = await cdp.eval(READ_STATE);
  await pause(cdp);
  check('robust: playback advances and chart redraws (hash changes)', h1.t > h0.t && h2.t > h1.t && (h0.hash !== h1.hash || h1.hash !== h2.hash), `t ${h0.t.toFixed(2)}→${h1.t.toFixed(2)}→${h2.t.toFixed(2)}`);
  check('robust: active chip + lyric line track during playback', [h0, h1, h2].every(s => s.nowIdx === expectedChip(s.chips, s.t) && s.activeLine === s.domActiveLine), [h0, h1, h2].map(s => `${s.t.toFixed(2)}:${s.nowIdx}/${expectedChip(s.chips, s.t)}:${s.activeLine}/${s.domActiveLine}`));

  // --- corrupt upload: error toast, no stuck overlay, track removed, falls back to a demo
  const bad = path.join(TMP, 'broken.wav');
  fs.writeFileSync(bad, Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(400, 0x55)]));
  const doc = await cdp.send('DOM.getDocument', { depth: 1 });
  const node = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#audioInput' });
  const activeBefore = await cdp.eval('state.activeId');
  const nTracksBefore = await cdp.eval('state.tracks.length');
  await cdp.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [path.resolve(bad)] });
  let settled = false;
  try {
    await cdp.waitFor(`state.tracks.length === ${nTracksBefore} && !state.loading && !!state.activeId`, 20000);
    settled = true;
  } catch (e) { settled = false; }
  await sleep(500);
  const bs = await cdp.eval(`(() => ({ id: state.activeId, loading: state.loading, overlayHidden: document.getElementById('stageLoading').hidden, tracks: state.tracks.length, toasts: Array.from(document.querySelectorAll('.toast')).map(x => x.textContent.trim()), analysisOk: !!document.querySelector('#analysisContent .mood-word') && !document.querySelector('#analysisContent .analysis-skeleton') }))()`);
  console.log('broken upload:', JSON.stringify(bs));
  check('robust: corrupt upload rejected with error toast, overlay cleared, falls back to demo', settled && bs.id && bs.id !== activeBefore && !bs.loading && bs.overlayHidden && bs.tracks === nTracksBefore && bs.toasts.some(t => /Couldn't load that track/i.test(t)) && bs.analysisOk, bs);
  const errs = cdp.consoleErrors().filter(e => !/Track load failed|EncodingError|Unable to decode/i.test(e));
  check('robust: only the expected decode warning, no unexpected console errors', errs.length === 0, errs);
}

(async () => {
  const want = process.argv.slice(2);
  const runAll = !want.length;
  const cdp = await launch({ width: 1600, height: 1000, port: PORT });
  try {
    await boot(cdp);
    if (runAll || want.includes('demos')) await sectionDemos(cdp);
    if (runAll || want.includes('chips')) await sectionChips(cdp);
    if (runAll || want.includes('chart')) await sectionChart(cdp);
    if (runAll || want.includes('meta')) await sectionMeta(cdp);
    if (runAll || want.includes('sizes')) await sectionSizes(cdp);
    if (runAll || want.includes('race')) await sectionRace(cdp);
    if (runAll || want.includes('upload')) await sectionUpload(cdp);
    if (runAll || want.includes('robust')) await sectionRobust(cdp);
  } catch (e) {
    console.error('SCENARIO FAILED', e);
    process.exitCode = 1;
  } finally {
    console.log('\nconsole errors at end:', JSON.stringify(cdp.consoleErrors()));
    const failed = results.filter(r => !r.ok);
    console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} checks passed`);
    if (failed.length) console.log('FAILED: ' + failed.map(f => f.name).join(' | '));
    await cdp.close();
  }
})();
