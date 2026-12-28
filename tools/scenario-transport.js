// Scenario: transport + player behaviour QA (owned by transport agent).
// Usage: node tools/scenario-transport.js [sectionFilter]
// Drives headless Chrome via CDP on port 9354 against http://127.0.0.1:8765/sargam.html
const path = require('path');
const fs = require('fs');
const { launch, sleep } = require('./cdp-lib');

const PORT = 9354;
const URL = 'http://127.0.0.1:8765/sargam.html';
const OUT = 'C:/Users/raymo/AppData/Local/Temp/opencode/shots';
const REPORT_DIR = path.join(__dirname, 'reports');
const SHOT = (n) => path.join(OUT, 'tr-' + n + '.jpg');

const results = [];
function record(id, ok, detail) {
  results.push({ id, ok: !!ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + id + (detail !== undefined ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
}
function eq(id, actual, expected, extra) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  record(id, ok, ok ? (extra || String(actual)) : { actual, expected, ...(extra ? { extra } : {}) });
  return ok;
}
function near(id, actual, expected, tol, extra) {
  const ok = Math.abs(actual - expected) <= tol;
  record(id, ok, ok ? `${Number(actual).toFixed(3)} ≈ ${Number(expected).toFixed(3)} (±${tol})${extra ? ' ' + extra : ''}` : { actual, expected, tol, ...(extra ? { extra } : {}) });
  return ok;
}

// Page-side helpers injected once after load
const HELPERS = `
window.__qa = {
  A: () => window.SargamApp,
  al: () => window.SargamApp.audioEl,
  snap() {
    const A = window.SargamApp, al = A.audioEl, st = A.state, act = A.activeTrack();
    const q = (id) => document.getElementById(id);
    return {
      paused: al.paused, ended: al.ended, cur: +(al.currentTime || 0).toFixed(2), dur: +(al.duration || 0).toFixed(2),
      duration: +st.duration.toFixed(2), readyState: al.readyState, src: (al.currentSrc || '').slice(0, 12),
      rate: al.playbackRate, vol: +al.volume.toFixed(2), muted: al.muted, volState: st.volume, mutedState: st.muted,
      playing: st.playing, loading: st.loading, exporting: !!st.exporting, run: !!st.run,
      activeId: st.activeId, activeIdx: st.tracks.findIndex((t) => t.id === st.activeId), activeTitle: act ? act.title : null,
      activeReady: act ? !!act.ready : false,
      body: document.body.className,
      shuffle: st.shuffle, repeat: st.repeat, speedIdx: st.speedIdx, tab: st.tab, modal: st.modal,
      btnPlayLabel: q('btnPlay') && q('btnPlay').getAttribute('aria-label'),
      btnShuffleOn: q('btnShuffle').classList.contains('is-on'), btnShufflePressed: q('btnShuffle').getAttribute('aria-pressed'),
      btnRepeatOn: q('btnRepeat').classList.contains('is-on'), btnRepeatOne: q('btnRepeat').classList.contains('mode-one'), btnRepeatPressed: q('btnRepeat').getAttribute('aria-pressed'), btnRepeatTitle: q('btnRepeat').title,
      btnSpeedText: q('btnSpeed').textContent, btnSpeedChanged: q('btnSpeed').classList.contains('is-changed'), btnSpeedTitle: q('btnSpeed').title,
      btnMuteTitle: q('btnMute').title,
      volSlider: document.querySelector('.vol-slider') ? document.querySelector('.vol-slider').style.getPropertyValue('--vol') : null,
      cardPlaying: document.querySelectorAll('.track-card.is-playing').length,
      cardActive: document.querySelectorAll('.track-card.is-active').length,
      toasts: Array.from(document.querySelectorAll('#toastHost .toast')).map((t) => ({ text: t.textContent, cls: t.className })),
      activeLine: st.activeLine, activeUI: st.lastUI.active,
      domActive: (() => { const el = document.querySelector('.lyric-line.is-active'); return el ? +el.dataset.index : -1; })(),
      domAriaCurrent: (() => { const els = document.querySelectorAll('.lyric-line[aria-current="true"]'); return els.length === 1 ? +els[0].dataset.index : ('count:' + els.length); })(),
      lineCount: document.querySelectorAll('.lyric-line').length,
      transform: q('lyricsTrack').style.transform,
      kicker: q('lyricKicker').textContent, counter: q('lyricCounter').textContent, stamp: q('lyricStamp').textContent,
      timeCur: q('timeCurrent').textContent, timeTot: q('timeTotal').textContent, stampTime: q('stampTime') ? q('stampTime').textContent : null,
      waveNow: q('waveCanvas').getAttribute('aria-valuenow'), waveMax: q('waveCanvas').getAttribute('aria-valuemax'),
      tipHidden: q('waveTip').hidden, tipVisible: q('waveTip').classList.contains('is-visible'), tipText: q('waveTip').textContent, tipLeft: q('waveTip').style.left,
      lines: (st.lines || []).map((l) => ({ start: +l.start.toFixed(2), end: +l.end.toFixed(2), text: String(l.text || '').slice(0, 18) })),
      tracks: st.tracks.map((t) => ({ id: t.id, title: t.title, ready: !!t.ready, isDemo: !!t.isDemo, lang: t.lang }))
    };
  },
  canvases() {
    const sum = (id) => {
      const cv = document.getElementById(id); if (!cv) return null;
      const ctx = cv.getContext('2d'); const w = cv.width, h = cv.height;
      if (!w || !h) return { w, h, err: 'zero-size' };
      try {
        const d = ctx.getImageData(0, 0, w, h).data;
        let a = 0, non = 0, r = 0, g = 0, b = 0;
        const step = Math.max(1, Math.floor(d.length / 4 / 4000));
        for (let i = 0; i < d.length; i += 4 * step) {
          const al = d[i + 3]; a = (a + (d[i] * 31 + d[i + 1] * 17 + d[i + 2] * 7 + al * 3) * ((i / 4) % 97 + 1)) % 2147483647;
          if (al > 0 && (d[i] + d[i + 1] + d[i + 2]) > 0) non++;
          r += d[i]; g += d[i + 1]; b += d[i + 2];
        }
        const n = Math.ceil(d.length / (4 * step));
        const css = cv.getBoundingClientRect();
        return { w, h, cssW: Math.round(css.width), cssH: Math.round(css.height), hash: a, nonZero: non, avg: [Math.round(r / n), Math.round(g / n), Math.round(b / n)] };
      } catch (e) { return { w, h, err: String(e.message || e) }; }
    };
    return { cover: sum('coverCanvas'), wave: sum('waveCanvas'), bg: sum('bgCanvas'), energy: sum('energyCanvas') };
  },
  rect(sel) { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, cx: b.x + b.width / 2, cy: b.y + b.height / 2, top: b.top, bottom: b.bottom, left: b.left, right: b.right }; },
  async wait(expr, ms = 6000) { const t0 = performance.now(); while (performance.now() - t0 < ms) { try { if (eval(expr)) return true; } catch (e) {} await new Promise((r) => setTimeout(r, 60)); } return false; }
};
true`;

async function main() {
  const filter = process.argv[2] || '';
  const cdp = await launch({ width: 1600, height: 1000, port: PORT });
  const E = (expr) => cdp.eval(expr);
  const snap = () => E('window.__qa.snap()');
  const sleepMs = sleep;
  const want = (name) => !filter || filter.split(',').includes(name);

  async function click(sel) { await cdp.clickSel(sel); await sleepMs(120); }

  try {
    await cdp.goto(URL);
    await cdp.waitFor('document.documentElement.classList.contains("is-ready")', 15000);
    await cdp.waitFor('window.state && state.tracks[0].ready && !state.loading', 60000);
    await sleepMs(500);
    await E(HELPERS);

    /* ───────── Section 1: transport buttons ───────── */
    if (want('1')) {
      let s = await snap();
      const nTracks = s.tracks.length;
      record('1.0 boot state', s.paused && !/is-playing/.test(s.body) && s.btnPlayLabel === 'Play' && s.activeReady, { paused: s.paused, label: s.btnPlayLabel, active: s.activeTitle, nTracks, dur: s.dur, duration: s.duration });

      // Play
      await click('#btnPlay');
      await E('window.__qa.wait("!window.__qa.al().paused", 4000)');
      await sleepMs(350);
      s = await snap();
      eq('1.1 play starts audio + body.is-playing', { paused: s.paused, playingClass: /is-playing/.test(s.body), label: s.btnPlayLabel, statePlaying: s.playing, cardPlaying: s.cardPlaying }, { paused: false, playingClass: true, label: 'Pause', statePlaying: true, cardPlaying: 1 });
      await cdp.shot(SHOT('playing'));
      // Pause
      await click('#btnPlay');
      await E('window.__qa.wait("window.__qa.al().paused", 4000)');
      await sleepMs(250);
      s = await snap();
      eq('1.2 play again pauses + clears is-playing', { paused: s.paused, playingClass: /is-playing/.test(s.body), label: s.btnPlayLabel, statePlaying: s.playing, cardPlaying: s.cardPlaying }, { paused: true, playingClass: false, label: 'Play', statePlaying: false, cardPlaying: 0 });

      // Shuffle
      await click('#btnShuffle');
      s = await snap();
      eq('1.3 shuffle on', { st: s.shuffle, on: s.btnShuffleOn, pressed: s.btnShufflePressed, toast: s.toasts.length > 0 }, { st: true, on: true, pressed: 'true', toast: true });
      await click('#btnShuffle');
      s = await snap();
      eq('1.4 shuffle off', { st: s.shuffle, on: s.btnShuffleOn, pressed: s.btnShufflePressed }, { st: false, on: false, pressed: 'false' });

      // Repeat cycle
      await click('#btnRepeat');
      s = await snap();
      eq('1.5 repeat all', { st: s.repeat, on: s.btnRepeatOn, one: s.btnRepeatOne, pressed: s.btnRepeatPressed, title: s.btnRepeatTitle, lastToast: s.toasts[s.toasts.length - 1].text }, { st: 1, on: true, one: false, pressed: 'true', title: 'Repeat: all songs', lastToast: 'Repeat all songs in the library' });
      await click('#btnRepeat');
      s = await snap();
      eq('1.6 repeat one', { st: s.repeat, on: s.btnRepeatOn, one: s.btnRepeatOne, pressed: s.btnRepeatPressed, title: s.btnRepeatTitle, lastToast: s.toasts[s.toasts.length - 1].text }, { st: 2, on: true, one: true, pressed: 'true', title: 'Repeat: this song', lastToast: 'Repeat one — this song will loop' });
      await click('#btnRepeat');
      s = await snap();
      eq('1.7 repeat off', { st: s.repeat, on: s.btnRepeatOn, one: s.btnRepeatOne, pressed: s.btnRepeatPressed, title: s.btnRepeatTitle, lastToast: s.toasts[s.toasts.length - 1].text }, { st: 0, on: false, one: false, pressed: 'false', title: 'Repeat: off', lastToast: 'Repeat off' });

      // Speed cycle
      const speeds = [[1.25, '1.25×', true], [1.5, '1.5×', true], [0.75, '0.75×', true], [1, '1×', false]];
      for (let i = 0; i < speeds.length; i++) {
        await click('#btnSpeed');
        s = await snap();
        eq('1.8.' + (i + 1) + ' speed cycle → ' + speeds[i][1], { idx: s.speedIdx, rate: s.rate, text: s.btnSpeedText, changed: s.btnSpeedChanged, title: s.btnSpeedTitle }, { idx: i + 1 === 4 ? 0 : i + 1, rate: speeds[i][0], text: speeds[i][1], changed: speeds[i][2], title: 'Playback speed: ' + speeds[i][0] + '×' });
      }

      // Mute
      await click('#btnMute');
      s = await snap();
      eq('1.9 mute on', { muted: s.muted, st: s.mutedState, cls: /is-muted/.test(s.body), title: s.btnMuteTitle }, { muted: true, st: true, cls: true, title: 'Unmute (M)' });
      await click('#btnMute');
      s = await snap();
      eq('1.10 mute off', { muted: s.muted, st: s.mutedState, cls: /is-muted/.test(s.body), title: s.btnMuteTitle }, { muted: false, st: false, cls: false, title: 'Mute (M)' });

      // Volume slider: programmatic input event + real keyboard on focused range
      await E('(() => { const r = document.getElementById("volumeRange"); r.value = "0.35"; r.dispatchEvent(new Event("input", { bubbles: true })); return true; })()');
      await sleepMs(80);
      s = await snap();
      eq('1.11 volume range input → audioEl.volume + --vol', { vol: s.vol, st: s.volState, cssVar: s.volSlider }, { vol: 0.35, st: 0.35, cssVar: '35%' });
      await E('(() => { const r = document.getElementById("volumeRange"); r.focus(); return document.activeElement.id; })()');
      const curBeforeKey = (await snap()).cur;
      await cdp.key('ArrowRight', 'ArrowRight', 39);
      await sleepMs(150);
      s = await snap();
      eq('1.12 vol slider ArrowRight → 0.36, no seek', { vol: s.vol, cur: s.cur, cssVar: s.volSlider }, { vol: 0.36, cur: curBeforeKey, cssVar: '36%' });
      // clamp checks
      await E('(() => { SargamApp.applyVolume(3); const hi = SargamApp.audioEl.volume; SargamApp.applyVolume(-2); const lo = SargamApp.audioEl.volume; SargamApp.applyVolume(0.82); return [hi, lo]; })()').then((r) => eq('1.13 applyVolume clamps 0..1', r, [1, 0]));
      // Reset to defaults for later sections
      await E('(() => { SargamApp.applyVolume(0.82, false); SargamApp.cycleSpeed(); return true; })()'); // 1× → 1.25 ... need 3 more clicks to return to 1×
      await E('(() => { SargamApp.cycleSpeed(); SargamApp.cycleSpeed(); SargamApp.cycleSpeed(); return SargamApp.state.speedIdx; })()').then((r) => eq('1.14 speed reset to idx 0', r, 0));
    }

    /* ───────── Section 2: scrubbing ───────── */
    if (want('2')) {
      let s = await snap();
      const dur = s.duration;
      const r = await E('window.__qa.rect("#waveWrap")');
      record('2.0 wave wrap rect', r && r.w > 200 && r.h > 10, r);
      const xAt = (frac) => r.x + r.w * frac;
      // click at 25%
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xAt(0.25), y: r.cy });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: xAt(0.25), y: r.cy, button: 'left', buttons: 1, clickCount: 1 });
      await sleepMs(120);
      s = await snap();
      near('2.1 wave click 25% → currentTime', s.cur, dur * 0.25, 0.35, `dur=${dur}`);
      eq('2.1c timeCurrent label follows seek', s.timeCur, Math.floor(dur * 0.25 / 60) + ':' + String(Math.floor(dur * 0.25) % 60).padStart(2, '0'));
      // tiny drag to 25.5% → tooltip should appear while dragging
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xAt(0.255), y: r.cy, button: 'left', buttons: 1 });
      await sleepMs(80);
      s = await snap();
      record('2.1b waveTip visible while dragging', s.tipVisible === true && s.tipHidden === false, { tipVisible: s.tipVisible, tipHidden: s.tipHidden, text: s.tipText, left: s.tipLeft });
      record('2.1d waveTip shows time under cursor', /^\d+:\d\d$/.test(s.tipText) && Math.abs(parseFloat(s.tipLeft) - r.w * 0.255) < 4, { text: s.tipText, left: s.tipLeft, expectLeft: r.w * 0.255 });
      // drag to 60%
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xAt(0.4), y: r.cy, button: 'left', buttons: 1 });
      await sleepMs(60);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xAt(0.6), y: r.cy, button: 'left', buttons: 1 });
      await sleepMs(120);
      s = await snap();
      near('2.2 wave drag 60% → currentTime', s.cur, dur * 0.6, 0.35, `dur=${dur}`);
      record('2.2b waveTip follows drag', s.tipVisible === true && s.tipHidden === false && parseFloat(s.tipLeft) > r.w * 0.5 && parseFloat(s.tipLeft) < r.w * 0.7, { tipVisible: s.tipVisible, tipLeft: s.tipLeft, text: s.tipText, w: r.w });
      await cdp.shot(SHOT('scrub'));
      // release
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: xAt(0.6), y: r.cy, button: 'left', buttons: 0, clickCount: 1 });
      await sleepMs(400);
      s = await snap();
      record('2.3 waveTip hides after release', s.tipVisible === false && s.tipHidden === true, { tipVisible: s.tipVisible, tipHidden: s.tipHidden });
      // Drag past the edges clamps
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: xAt(0.5), y: r.cy, button: 'left', buttons: 1, clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x - 200, y: r.cy, button: 'left', buttons: 1 });
      await sleepMs(100);
      const lo = await snap();
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x + r.w + 300, y: r.cy, button: 'left', buttons: 1 });
      await sleepMs(100);
      const hi = await snap();
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x + r.w + 300, y: r.cy, button: 'left', buttons: 0, clickCount: 1 });
      await sleepMs(300);
      record('2.4 drag clamps to [0, dur-0.03]', lo.cur >= 0 && lo.cur <= 0.2 && hi.cur >= dur - 0.1 && hi.cur <= dur, { lo: lo.cur, hi: hi.cur, dur });

      // Active lyric follows seek: choose time in the middle of a later line
      s = await snap();
      const midIdx = Math.min(s.lines.length - 2, Math.max(2, Math.floor(s.lines.length / 2)));
      const mid = s.lines[midIdx];
      const frac = (mid.start + (mid.end - mid.start) * 0.5) / dur;
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: xAt(frac), y: r.cy, button: 'left', buttons: 1, clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: xAt(frac), y: r.cy, button: 'left', buttons: 0, clickCount: 1 });
      await sleepMs(300);
      s = await snap();
      const nLines = s.lines.length, counterExp = String(midIdx + 1).padStart(2, '0') + ' / ' + String(nLines).padStart(2, '0') + ' lines';
      eq('2.5 seek → active lyric follows (mid line ' + midIdx + ')', { activeLine: s.activeLine, domActive: s.domActive, aria: s.domAriaCurrent, counter: s.counter }, { activeLine: midIdx, domActive: midIdx, aria: midIdx, counter: counterExp });
      record('2.5b kicker non-empty', s.kicker.length > 0 && s.kicker !== 'Intro', s.kicker);
      eq('2.5d wave aria-valuenow updated', true, Math.abs(parseFloat(s.waveNow) - s.cur) < 0.5, { now: s.waveNow, cur: s.cur });

      // Keyboard on wave canvas
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: xAt(0.5), y: r.cy, button: 'left', buttons: 1, clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: xAt(0.5), y: r.cy, button: 'left', buttons: 0, clickCount: 1 });
      await sleepMs(250);
      const focusId = await E('(() => { const w = document.getElementById("waveCanvas"); w.focus(); return document.activeElement && document.activeElement.id; })()');
      eq('2.6 waveCanvas focusable', focusId, 'waveCanvas');
      const before = (await snap()).cur;
      await cdp.key('ArrowRight', 'ArrowRight', 39);
      await sleepMs(200);
      const afterR = (await snap()).cur;
      near('2.7 wave ArrowRight seeks +dur/200 only', afterR - before, dur / 200, 0.08, `before=${before} after=${afterR}`);
      await cdp.key('ArrowLeft', 'ArrowLeft', 37);
      await sleepMs(200);
      const afterL = (await snap()).cur;
      near('2.8 wave ArrowLeft seeks -dur/200 only', afterL - afterR, -dur / 200, 0.08, `afterR=${afterR} afterL=${afterL}`);
      // Shift+ArrowLeft on wave: should not also trigger track switch from global handler
      const idBefore = (await snap()).activeId;
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, nativeVirtualKeyCode: 37, modifiers: 8 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, nativeVirtualKeyCode: 37, modifiers: 8 });
      await sleepMs(1500);
      s = await snap();
      const afterL2 = s.cur;
      record('2.9 wave Shift+ArrowLeft stays on track, single seek', s.activeId === idBefore && Math.abs((afterL2 - afterL) + dur / 200) < 0.12 && s.activeId === idBefore && !s.loading, { idBefore, idAfter: s.activeId, delta: +(afterL2 - afterL).toFixed(3), expect: -dur / 200 });
      await E('(() => { document.activeElement && document.activeElement.blur && document.activeElement.blur(); return true; })()');
    }

    /* ───────── Section 3: lyric line clicks + auto-scroll ───────── */
    if (want('3')) {
      // The lyrics track slides with a .72s CSS transform transition; headless Chrome barely produces frames, so
      // emulate reduced motion (styles-3c collapses transitions to .01ms) and force a frame before measuring layout.
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const frame = async () => { await cdp.shot(path.join(OUT, '_tr-frame.jpg'), { quality: 20 }); await sleepMs(120); await E('new Promise((r) => requestAnimationFrame(() => r(true)))'); };
      // make sure we start section 3 paused at the top of the active track
      await E('(() => { const al = window.SargamApp.audioEl; if (!al.paused) al.pause(); return al.paused; })()');
      await sleepMs(200);
      let s = await snap();
      const vis = (idx) => E(`(() => { const v = document.getElementById("lyricsViewport").getBoundingClientRect(); const el = document.querySelector('.lyric-line[data-index="${idx}"]'); if (!el) return null; const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), vTop: Math.round(v.top), vBottom: Math.round(v.bottom), inView: b.top >= v.top - 1 && b.bottom <= v.bottom + 1, h: Math.round(b.height), vh: Math.round(v.height) }; })()`);
      const n = s.lines.length;
      const settle = async () => { await sleepMs(90); await frame(); };
      const clickInPlace = async (sel) => { const rr = await E(`window.__qa.rect(${JSON.stringify(sel)})`); if (!rr) throw new Error('clickInPlace: missing ' + sel); await cdp.click(rr.cx, rr.cy); await sleepMs(120); };
      // Click the first line (seek to start)
      await E('SargamApp.seek(' + (s.lines[2].start + 0.5).toFixed(2) + ')');
      await settle();
      const t0 = (await snap()).transform;
      await clickInPlace('.lyric-line[data-index="0"]');
      await settle();
      s = await snap();
      near('3.1 click line 0 seeks to its start', s.cur, s.lines[0].start + 0.02, 0.12);
      eq('3.2 line 0 active + aria-current', { activeLine: s.activeLine, domActive: s.domActive, aria: s.domAriaCurrent, moved: s.transform !== t0 }, { activeLine: 0, domActive: 0, aria: 0, moved: true });
      let v = await vis(0);
      record('3.3 line 0 in viewport', v && v.inView, v);

      // Middle line: seek to it ? verify viewport; then click it ? seek back to its start
      const midIdx = Math.floor(n / 2);
      await E('SargamApp.seek(' + (s.lines[midIdx].start + 0.15).toFixed(2) + ')');
      await settle();
      v = await vis(midIdx);
      record('3.4 auto-scroll keeps middle line ' + midIdx + ' in viewport', v && v.inView, v);
      const beforeMid = (await snap()).transform;
      await E('SargamApp.seek(' + (s.lines[midIdx].start + (s.lines[midIdx].end - s.lines[midIdx].start) * 0.45).toFixed(2) + ')');
      await settle();
      await clickInPlace('.lyric-line[data-index="' + midIdx + '"]');
      await settle();
      s = await snap();
      near('3.5 click middle line ' + midIdx + ' seeks to its start', s.cur, s.lines[midIdx].start + 0.02, 0.15);
      eq('3.5b middle line active', { activeLine: s.activeLine, domActive: s.domActive, aria: s.domAriaCurrent }, { activeLine: midIdx, domActive: midIdx, aria: midIdx });
      v = await vis(midIdx);
      record('3.5c middle line in viewport after click', v && v.inView, v);

      // Last line: seek programmatically near it (simulating playback approaching the end), verify viewport + click
      const lastIdx = n - 1;
      await E('SargamApp.seek(' + (s.lines[lastIdx].start + 0.15).toFixed(2) + ')');
      await settle();
      s = await snap();
      eq('3.6 seek into last line activates it', { activeLine: s.activeLine, domActive: s.domActive, aria: s.domAriaCurrent }, { activeLine: lastIdx, domActive: lastIdx, aria: lastIdx });
      v = await vis(lastIdx);
      record('3.7 auto-scroll keeps last line ' + lastIdx + ' in viewport', v && v.inView, v);
      await cdp.shot(SHOT('lyrics-last'));
      await E('SargamApp.seek(' + Math.min(s.dur - 0.5, s.lines[lastIdx].start + (s.lines[lastIdx].end - s.lines[lastIdx].start) * 0.5).toFixed(2) + ')');
      await settle();
      s = await snap();
      v = await vis(lastIdx);
      if (v && v.inView) {
        await clickInPlace('.lyric-line[data-index="' + lastIdx + '"]');
        await settle();
        s = await snap();
        near('3.8 click last line seeks to its start', s.cur, s.lines[lastIdx].start + 0.02, 0.15);
        eq('3.8b last line active', { activeLine: s.activeLine, domActive: s.domActive, aria: s.domAriaCurrent }, { activeLine: lastIdx, domActive: lastIdx, aria: lastIdx });
      } else record('3.8 last line not clickable (out of view before click)', false, v);
      // Intro ? outro states (jump straight from one to the other too)
      await E('SargamApp.seek(0)');
      await sleepMs(250);
      s = await snap();
      record('3.9 intro state: no active line, kicker Intro', s.activeLine === -1 && s.kicker === 'Intro' && s.domActive === -1, { activeLine: s.activeLine, kicker: s.kicker, counter: s.counter, stamp: s.stamp, transform: s.transform });
      await E('SargamApp.seek(' + (s.dur - 0.15).toFixed(2) + ')');
      await sleepMs(250);
      s = await snap();
      record('3.10 intro?outro jump: kicker Outro, counter Until the last note', s.activeLine === -1 && s.kicker === 'Outro' && s.counter === 'Until the last note', { activeLine: s.activeLine, kicker: s.kicker, counter: s.counter, stamp: s.stamp });
      // And from an active line straight past the end
      await E('SargamApp.seek(' + (s.lines[2].start + 0.2).toFixed(2) + ')');
      await sleepMs(250);
      await E('SargamApp.seek(' + (s.dur - 0.1).toFixed(2) + ')');
      await sleepMs(250);
      s = await snap();
      record('3.11 line?outro jump: kicker Outro, stamp cleared', s.activeLine === -1 && s.kicker === 'Outro' && s.counter === 'Until the last note' && s.stamp === '' && s.domActive === -1, { activeLine: s.activeLine, kicker: s.kicker, counter: s.counter, stamp: s.stamp, domActive: s.domActive });
      record('3.11b no lyric line is active in outro', s.domActive === -1, { domActive: s.domActive });
    }

    /* ───────── Section 4: end of track, next/prev, shuffle, repeat modes ───────── */
    if (want('4')) {
      // reset transport prefs: shuffle off, repeat off, speed 1x, paused
      await E('(() => { const A = SargamApp; A.audioEl.pause(); while (A.state.shuffle) A.toggleShuffle(); while (A.state.repeat !== 0) A.cycleRepeat(); while (A.state.speedIdx !== 0) A.cycleSpeed(); return true; })()');
      await sleepMs(200);
      let s = await snap();
      const T = s.tracks;
      const waitIdle = (ms = 45000) => cdp.waitFor('!!window.SargamApp && !state.loading && !!SargamApp.activeTrack() && !!SargamApp.activeTrack().ready', ms, 150);
      const pauseAll = () => E('(() => { const al = SargamApp.audioEl; if (!al.paused) al.pause(); return true; })()');
      record('4.0 library has >= 3 tracks', T.length >= 3, T.map((t) => t.id + (t.ready ? '*' : '')));

      // 4.1 repeat-all auto-advance from track 0 → track 1
      await E('(() => { const A = SargamApp; A.selectTrack(A.state.tracks[0].id, { play: false }); return true; })()');
      await waitIdle(); await sleepMs(300);
      await E('SargamApp.cycleRepeat()'); // repeat all
      s = await snap();
      eq('4.1a repeat all armed', s.repeat, 1);
      const t0 = T[0], t1 = T[1];
      await E(`(() => { const A = SargamApp, al = A.audioEl; al.currentTime = Math.max(0, (al.duration || A.state.duration) - 1.2); return +al.currentTime.toFixed(2); })()`);
      await sleepMs(150);
      await click('#btnPlay');
      await E('window.__qa.wait("!window.__qa.al().paused", 3000)');
      let advanced = false;
      try { await cdp.waitFor(`state.activeId === ${JSON.stringify(t1.id)} && !state.loading && SargamApp.activeTrack() && SargamApp.activeTrack().ready && !SargamApp.audioEl.paused`, 45000, 200); advanced = true; } catch (e) {}
      await sleepMs(500);
      s = await snap();
      record('4.1b end of track with repeat-all advances to next & plays', advanced && s.activeId === t1.id && s.paused === false && /is-playing/.test(s.body) && s.playing === true && s.cardPlaying === 1 && s.cardActive === 1, { advanced, activeId: s.activeId, paused: s.paused, bodyHasPlaying: /is-playing/.test(s.body), statePlaying: s.playing, cur: s.cur, cardPlaying: s.cardPlaying, cardActive: s.cardActive });
      record('4.1c new track lyrics re-rendered + advancing', s.lineCount > 0 && s.lineCount === s.lines.length && (s.domActive >= 0 || s.kicker === 'Intro') && s.activeTitle === t1.title, { lineCount: s.lineCount, domActive: s.domActive, kicker: s.kicker, cur: s.cur, title: s.activeTitle, expectTitle: t1.title });
      await cdp.shot(SHOT('s4-advanced'));
      await pauseAll(); await sleepMs(250);

      // 4.2 Next / Prev wrap-around with explicit clicks
      await E('SargamApp.selectTrack(SargamApp.state.tracks[1].id, { play: false })');
      await waitIdle(); await sleepMs(200);
      await click('#btnNext');
      let okNext = false;
      try { await cdp.waitFor(`state.activeId === ${JSON.stringify(T[2].id)} && !state.loading && SargamApp.activeTrack().ready && !SargamApp.audioEl.paused`, 45000, 200); okNext = true; } catch (e) {}
      s = await snap();
      record('4.2 #btnNext → next track, plays', okNext && s.activeId === T[2].id && !s.paused && /is-playing/.test(s.body), { okNext, activeId: s.activeId, paused: s.paused, cur: s.cur });
      await pauseAll(); await sleepMs(200);
      await click('#btnPrev');
      let okPrev = false;
      try { await cdp.waitFor(`state.activeId === ${JSON.stringify(T[1].id)} && !state.loading && SargamApp.activeTrack().ready && !SargamApp.audioEl.paused`, 45000, 200); okPrev = true; } catch (e) {}
      s = await snap();
      record('4.3 #btnPrev → previous track, plays', okPrev && s.activeId === T[1].id && !s.paused && s.cur < 6, { okPrev, activeId: s.activeId, paused: s.paused, cur: s.cur });
      await pauseAll(); await sleepMs(200);

      // 4.4 Next on the LAST track wraps to the first (explicit navigation)
      await E('SargamApp.selectTrack(SargamApp.state.tracks[SargamApp.state.tracks.length - 1].id, { play: false })');
      await waitIdle(); await sleepMs(200);
      s = await snap();
      eq('4.4a on last track', s.activeIdx, T.length - 1);
      await click('#btnNext');
      let okWrap = false;
      try { await cdp.waitFor(`state.activeId === ${JSON.stringify(T[0].id)} && !state.loading && SargamApp.activeTrack().ready`, 45000, 200); okWrap = true; } catch (e) {}
      await sleepMs(500);
      s = await snap();
      record('4.4b #btnNext on last track wraps to first & plays', okWrap && s.activeId === T[0].id && !s.paused && /is-playing/.test(s.body), { okWrap, activeId: s.activeId, paused: s.paused, cur: s.cur });
      await pauseAll(); await sleepMs(200);

      // 4.5 Prev on the FIRST track wraps to the last (explicit navigation)
      await E('SargamApp.selectTrack(SargamApp.state.tracks[0].id, { play: false })');
      await waitIdle(); await sleepMs(200);
      await click('#btnPrev');
      let okPrevWrap = false;
      try { await cdp.waitFor(`state.activeId === ${JSON.stringify(T[T.length - 1].id)} && !state.loading && SargamApp.activeTrack().ready`, 45000, 200); okPrevWrap = true; } catch (e) {}
      await sleepMs(400);
      s = await snap();
      record('4.5 #btnPrev on first track wraps to last & plays', okPrevWrap && s.activeId === T[T.length - 1].id && s.paused === false, { okPrevWrap, activeId: s.activeId, paused: s.paused });
      await pauseAll(); await sleepMs(200);

      // 4.6 Repeat OFF: playing the last track to its end stops (no auto-advance, no wrap)
      await E('while (SargamApp.state.repeat !== 0) SargamApp.cycleRepeat();');
      s = await snap();
      eq('4.6a repeat off armed', s.repeat, 0);
      const lastId = T[T.length - 1].id;
      await E('(() => { const A = SargamApp, al = A.audioEl; al.currentTime = Math.max(0, (al.duration || A.state.duration) - 1.0); return +al.currentTime.toFixed(2); })()');
      await sleepMs(150);
      await click('#btnPlay');
      let ended = false;
      try { await cdp.waitFor('SargamApp.audioEl.ended === true || (SargamApp.audioEl.paused && SargamApp.audioEl.currentTime >= SargamApp.audioEl.duration - 0.05)', 12000, 150); ended = true; } catch (e) {}
      await sleepMs(900);
      s = await snap();
      record('4.6b end of last track, repeat off → stops, stays on last track', ended && s.activeId === lastId && s.paused === true && !/is-playing/.test(s.body) && s.playing === false && s.cardPlaying === 0 && s.btnPlayLabel === 'Play', { ended, activeId: s.activeId, paused: s.paused, endedFlag: s.ended, bodyHasPlaying: /is-playing/.test(s.body), statePlaying: s.playing, cardPlaying: s.cardPlaying, label: s.btnPlayLabel, cur: s.cur, dur: s.dur });

      // 4.7 Repeat OFF: a non-last track ends → playlist advances to the next track (no wrap at the list end)
      await E('SargamApp.selectTrack(SargamApp.state.tracks[0].id, { play: false })');
      await waitIdle(); await sleepMs(250);
      await E('(() => { const A = SargamApp, al = A.audioEl; al.currentTime = Math.max(0, (al.duration || A.state.duration) - 1.0); return +al.currentTime.toFixed(2); })()');
      await sleepMs(150);
      await click('#btnPlay');
      let okNextAuto = false;
      try { await cdp.waitFor(`state.activeId === ${JSON.stringify(T[1].id)} && !state.loading && SargamApp.activeTrack() && SargamApp.activeTrack().ready && !SargamApp.audioEl.paused`, 45000, 200); okNextAuto = true; } catch (e) {}
      await sleepMs(400);
      s = await snap();
      record('4.7 end of track 0, repeat off → advances to track 1 (playlist) and plays', okNextAuto && s.activeId === T[1].id && s.paused === false && /is-playing/.test(s.body) && s.playing === true && s.cardPlaying === 1, { okNextAuto, activeId: s.activeId, paused: s.paused, statePlaying: s.playing, cardPlaying: s.cardPlaying, cur: s.cur });
      await pauseAll(); await sleepMs(200);

      // 4.8 Repeat ONE: track 0 loops itself
      await E('SargamApp.selectTrack(SargamApp.state.tracks[0].id, { play: false })');
      await waitIdle(); await sleepMs(300);
      await E('while (SargamApp.state.repeat !== 2) SargamApp.cycleRepeat();'); // off → all → one
      s = await snap();
      eq('4.8a repeat one armed on track 0', { id: s.activeId, paused: s.paused, r: s.repeat, one: s.btnRepeatOne, on: s.btnRepeatOn }, { id: T[0].id, paused: true, r: 2, one: true, on: true });
      await E('(() => { const A = SargamApp, al = A.audioEl; al.currentTime = Math.max(0, (al.duration || A.state.duration) - 0.9); return +al.currentTime.toFixed(2); })()');
      await sleepMs(150);
      await click('#btnPlay');
      let looped = false;
      try {
        await cdp.waitFor('(() => { const al = SargamApp.audioEl; return SargamApp.state.activeId === ' + JSON.stringify(T[0].id) + ' && !al.paused && al.currentTime < 6 && (al.duration > 10); })()', 12000, 120);
        looped = true;
      } catch (e) {}
      await sleepMs(500);
      s = await snap();
      record('4.8b repeat one loops same track & keeps playing', looped && s.activeId === T[0].id && s.paused === false && /is-playing/.test(s.body) && s.cur < 8, { looped, activeId: s.activeId, paused: s.paused, cur: s.cur, bodyHasPlaying: /is-playing/.test(s.body), statePlaying: s.playing });
      // let it play to the end a second time to prove it loops repeatedly, then pause
      await E('(() => { const al = SargamApp.audioEl; al.currentTime = Math.max(0, (al.duration || SargamApp.state.duration) - 0.8); return +al.currentTime.toFixed(2); })()');
      let looped2 = false;
      try { await cdp.waitFor('(() => { const al = SargamApp.audioEl; return !al.paused && !al.ended && al.currentTime < 6 && SargamApp.state.activeId === ' + JSON.stringify(T[0].id) + '; })()', 12000, 120); looped2 = true; } catch (e) {}
      await sleepMs(300);
      s = await snap();
      record('4.8c repeat one loops a second time', looped2 && s.activeId === T[0].id && !s.paused, { looped2, activeId: s.activeId, paused: s.paused, cur: s.cur });
      await pauseAll(); await sleepMs(250);
      await E('while (SargamApp.state.repeat !== 0) SargamApp.cycleRepeat();');
      eq('4.8d repeat back to off', (await snap()).repeat, 0);

      // 4.9 Shuffle: Next picks a different track at random, and auto-advance at end also picks another track
      await E('SargamApp.toggleShuffle()');
      s = await snap();
      eq('4.9a shuffle on', { sh: s.shuffle, on: s.btnShuffleOn }, { sh: true, on: true });
      const beforeShuf = s.activeId;
      await click('#btnNext');
      let okShuf = false;
      try { await cdp.waitFor(`state.activeId !== ${JSON.stringify(beforeShuf)} && !state.loading && SargamApp.activeTrack() && SargamApp.activeTrack().ready`, 45000, 200); okShuf = true; } catch (e) {}
      await sleepMs(400);
      s = await snap();
      record('4.9b shuffle Next switches to a different track', okShuf && s.activeId !== beforeShuf && T.some((t) => t.id === s.activeId) && !s.paused, { beforeShuf, after: s.activeId, paused: s.paused });
      await pauseAll(); await sleepMs(200);
      // shuffle + auto end (repeat off): should still auto-pick some OTHER track
      const curShufId = s.activeId;
      await E('(() => { const A = SargamApp, al = A.audioEl; al.currentTime = Math.max(0, (al.duration || A.state.duration) - 0.9); return +al.currentTime.toFixed(2); })()');
      await sleepMs(120);
      await click('#btnPlay');
      let okShufAuto = false;
      try { await cdp.waitFor(`state.activeId !== ${JSON.stringify(curShufId)} && !state.loading && SargamApp.activeTrack() && SargamApp.activeTrack().ready && !SargamApp.audioEl.paused`, 45000, 200); okShufAuto = true; } catch (e) {}
      await sleepMs(400);
      s = await snap();
      record('4.9c shuffle auto-advance at end picks another track', okShufAuto && s.activeId !== curShufId && !s.paused && /is-playing/.test(s.body), { curShufId, after: s.activeId, paused: s.paused });
      await pauseAll();
      await E('while (SargamApp.state.shuffle) SargamApp.toggleShuffle(); while (SargamApp.state.repeat !== 0) SargamApp.cycleRepeat();'); // shuffle off, repeat off
      s = await snap();
      eq('4.9d state reset shuffle off repeat off', { sh: s.shuffle, r: s.repeat }, { sh: false, r: 0 });
    }

    const errs = cdp.consoleErrors();
    record('console errors (sections so far)', errs.length === 0, errs.slice(0, 6));
    await cdp.shot(SHOT('final-state'));
  } catch (e) {
    console.error('SCENARIO ERROR', e && e.stack || e);
    record('scenario-exception', false, String(e && e.message || e));
    try { await cdp.shot(SHOT('exception')); } catch (e2) {}
  } finally {
    try { await cdp.close(); } catch (e) {}
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} passed, ${failed.length} failed`);
  if (failed.length) console.log('FAILED IDS: ' + failed.map((f) => f.id).join(' | '));
  try { fs.mkdirSync(REPORT_DIR, { recursive: true }); fs.writeFileSync(path.join(REPORT_DIR, 'transport-results.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2)); } catch (e) {}
  process.exit(failed.length ? 2 : 0);
}
main();
