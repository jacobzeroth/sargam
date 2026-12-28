'use strict';

/**
 * Sargam per-song camera choreography contract tests (dependency-free).
 *
 * Validates src/film-renderer.js `buildCameraPlan` / `cameraAt`:
 *  - deterministic plans seeded by track id; different songs → different move styles
 *  - cuts follow detected sections (or tempo-aligned bars as a fallback)
 *  - keyframes sorted, first at 0, last at duration, inside the safe camera envelope
 *  - quintic-smooth interpolation, boundary clamping, degenerate-input safety
 *  - coupled cover-zoom floor: scene layer covers all four corners for every aspect
 *  - damped typography layer stays inside title-safe horizontal margins
 *  - plan cache key reacts to duration, output size and re-analysis
 *
 * Run with: node D:\zeroth\sargam\tests\camera.test.js
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const F = require(path.join(__dirname, '..', 'src', 'film-renderer.js'));

const { buildCameraPlan, cameraAt, CAMERA_STYLES, cameraCoverZoom, cameraLayers, cameraPlanKey, wrapText,
  CAMERA_TYPE_ZOOM_DAMP, CAMERA_TYPE_PAN_DAMP, CAMERA_TYPE_ROLL_DAMP, CAMERA_BASS_BOOST } = F;
const MIN_Z = 1.022, MAX_Z = 1.13, MAX_PAN = 0.016, MAX_ROLL = 0.008;
const ASPECTS = [[1920, 1080], [1280, 720], [1080, 1920], [720, 1280], [1080, 1080], [720, 720]];
function inversePoint(layer, W, H, sx, sy) {
  const cx = W / 2, cy = H / 2, c = Math.cos(layer.rot || 0), s = Math.sin(layer.rot || 0);
  const dx = sx - cx - layer.x * W, dy = sy - cy - layer.y * H;
  return { x: cx + (dx * c + dy * s) / layer.zoom, y: cy + (-dx * s + dy * c) / layer.zoom };
}
function transformPoint(layer, W, H, px, py) {
  const cx = W / 2, cy = H / 2, c = Math.cos(layer.rot || 0), s = Math.sin(layer.rot || 0);
  const dx = (px - cx) * layer.zoom, dy = (py - cy) * layer.zoom;
  return { x: cx + dx * c - dy * s + layer.x * W, y: cy + dx * s + dy * c + layer.y * H };
}
function assertSceneCovers(layer, W, H, label) {
  assert.ok(layer.zoom >= 1, 'scene zoom must be ≥ 1');
  for (const [sx, sy] of [[0, 0], [W, 0], [0, H], [W, H]]) {
    const p = inversePoint(layer, W, H, sx, sy);
    assert.ok(p.x >= -1e-6 && p.x <= W + 1e-6 && p.y >= -1e-6 && p.y <= H + 1e-6,
      label + ' uncovered at corner ' + sx + ',' + sy + ' → source ' + p.x.toFixed(2) + ',' + p.y.toFixed(2) + ' in ' + W + '×' + H);
  }
}
let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('  ok  ' + name);
}
function curve(dur, fn) {
  const pts = [];
  for (let i = 0; i < 40; i++) { const t = (i + 0.5) * dur / 40; pts.push({ t, v: fn(t / dur) }); }
  return pts;
}
function makeTrack(id, o) {
  o = o || {};
  const dur = o.duration || 80;
  return {
    id, bpm: o.bpm || 96,
    analysis: {
      bpm: o.bpm || 96,
      sections: o.sections || [{ start: 0 }, { start: 9 }, { start: 24 }, { start: 41 }, { start: 60 }],
      energyCurve: curve(dur, (p) => 0.35 + 0.5 * Math.abs(Math.sin(p * Math.PI * 2)))
    }
  };
}
function sig(plan) { return JSON.stringify(plan); }

console.log('camera choreography');

test('exports 8 camera styles', () => {
  assert.ok(Array.isArray(CAMERA_STYLES));
  assert.equal(CAMERA_STYLES.length, 8);
  assert.equal(new Set(CAMERA_STYLES).size, 8);
  assert.equal(typeof buildCameraPlan, 'function');
  assert.equal(typeof cameraAt, 'function');
});

test('a plan is deterministic for the same track', () => {
  const tr = makeTrack('neon-monsoon');
  assert.equal(sig(buildCameraPlan(tr, 75.3)), sig(buildCameraPlan(tr, 75.3)));
});

test('keyframes: sorted, start at 0, end at duration, ≥ 4 keys', () => {
  for (const style of CAMERA_STYLES) {
    const tr = makeTrack('song-' + style);
    const plan = buildCameraPlan(tr, 75.3);
    assert.ok(plan.keys.length >= 4, 'too few keys');
    assert.equal(plan.keys[0].t, 0);
    assert.equal(plan.keys[plan.keys.length - 1].t, 75.3);
    for (let i = 1; i < plan.keys.length; i++) assert.ok(plan.keys[i].t > plan.keys[i - 1].t, 'keys not strictly increasing');
    for (let i = 0; i < plan.keys.length; i++) assert.equal(plan.keys[i].t, plan.cuts[i]);
  }
});

test('cuts follow detected section starts when there are enough of them', () => {
  const tr = makeTrack('x', { sections: [{ start: 0 }, { start: 11 }, { start: 27.5 }, { start: 44 }, { start: 63 }] });
  const plan = buildCameraPlan(tr, 80);
  assert.deepEqual(plan.cuts, [0, 11, 27.5, 44, 63, 80]);
  assert.equal(plan.keys.length, 6);
});

test('cuts fall back to bar-aligned grid without section data', () => {
  const tr = { id: 'no-analysis' };
  const plan = buildCameraPlan(tr, 64);
  assert.equal(plan.keys[0].t, 0);
  assert.equal(plan.keys[plan.keys.length - 1].t, 64);
  assert.ok(plan.keys.length >= 4 && plan.keys.length <= 9);
  for (let i = 1; i < plan.cuts.length - 1; i++) {
    assert.ok(Math.abs(plan.cuts[i] - 64 * i / (plan.cuts.length - 1)) < 1e-9);
  }
});

test('too-few / crowded section markers fall back cleanly', () => {
  const crowded = [0, 0.5, 1, 2, 3].map((s) => ({ start: s })); // all inside the first 5 % of 80 s
  const plan = buildCameraPlan(makeTrack('crowded', { sections: crowded }), 80);
  assert.ok(plan.cuts.length >= 5);
  for (let i = 1; i < plan.cuts.length; i++) assert.ok(plan.cuts[i] - plan.cuts[i - 1] > 80 * 0.049);
  const sparse = buildCameraPlan(makeTrack('sparse', { sections: [{ start: 0 }, { start: 40 }] }), 80);
  assert.ok(sparse.cuts.length >= 5);
});

test('every keyframe and interpolated pose stays inside the safe camera envelope', () => {
  for (const style of CAMERA_STYLES) {
    for (const bpm of [62, 96, 148]) {
      const tr = makeTrack('env-' + style + '-' + bpm, { bpm, sections: [{ start: 0 }, { start: 6 }, { start: 19 }, { start: 33 }, { start: 52 }, { start: 70 }] });
      const dur = 90;
      const plan = buildCameraPlan(tr, dur);
      for (const k of plan.keys) {
        assert.ok(k.zoom >= MIN_Z - 1e-12 && k.zoom <= MAX_Z + 1e-12, 'key zoom out of range: ' + k.zoom);
        assert.ok(Math.abs(k.x) <= MAX_PAN + 1e-12 && Math.abs(k.y) <= MAX_PAN + 1e-12, 'key pan out of range');
        assert.ok(Math.abs(k.rot) <= MAX_ROLL + 1e-12, 'key roll out of range');
      }
      for (let i = 0; i <= 240; i++) {
        const c = cameraAt(plan, (dur + 4) * i / 240 - 2); // also probes t < 0 and t > duration
        assert.ok(c.zoom >= MIN_Z - 1e-12 && c.zoom <= MAX_Z + 1e-12, 'sample zoom out of range: ' + c.zoom);
        assert.ok(Math.abs(c.x) <= MAX_PAN + 1e-12 && Math.abs(c.y) <= MAX_PAN + 1e-12, 'sample pan out of range');
        assert.ok(Math.abs(c.rot) <= MAX_ROLL + 1e-12, 'sample roll out of range');
        assert.ok([c.zoom, c.x, c.y, c.rot].every(Number.isFinite));
      }
    }
  }
});

test('cameraAt hits keyframe values exactly and clamps outside the song', () => {
  const plan = buildCameraPlan(makeTrack('exact'), 90);
  for (const k of plan.keys) {
    const c = cameraAt(plan, k.t);
    assert.equal(c.zoom, k.zoom); assert.equal(c.x, k.x); assert.equal(c.y, k.y); assert.equal(c.rot, k.rot);
  }
  const first = cameraAt(plan, -50), last = cameraAt(plan, 5000);
  const k0 = plan.keys[0], kN = plan.keys[plan.keys.length - 1];
  assert.deepEqual(first, { zoom: k0.zoom, x: k0.x, y: k0.y, rot: k0.rot });
  assert.deepEqual(last, { zoom: kN.zoom, x: kN.x, y: kN.y, rot: kN.rot });
});

test('interpolation is eased (slow at keyframes, faster mid-span)', () => {
  // Use a synthetic 2-key plan so the ease shape is easy to measure.
  const plan = { keys: [{ t: 0, zoom: 1.0, x: 0, y: 0, rot: 0 }, { t: 10, zoom: 2.0, x: 1, y: 0, rot: 0 }] };
  const q1 = cameraAt(plan, 1).zoom - 1.0;       // 10 % through
  const qm = cameraAt(plan, 5).zoom;              // midpoint must be exactly halfway
  const q9 = 2.0 - cameraAt(plan, 9).zoom;        // 10 % from the end
  assert.ok(q1 > 0 && q1 < 0.01, 'ease-in too fast: ' + q1);
  assert.ok(Math.abs(qm - 1.5) < 1e-12, 'midpoint not symmetric: ' + qm);
  assert.ok(Math.abs(q1 - q9) < 1e-12, 'not symmetric around midpoint');
  const lin = 0.1;
  assert.ok(q1 < lin, 'not eased: ' + q1);
});

test('cameraAt tolerates empty / degenerate plans and timestamps', () => {
  assert.deepEqual(cameraAt(null, 3), { zoom: 1, x: 0, y: 0, rot: 0 });
  assert.deepEqual(cameraAt({ keys: [] }, 3), { zoom: 1, x: 0, y: 0, rot: 0 });
  const zero = buildCameraPlan(makeTrack('z'), 0);
  assert.ok(zero.keys.length >= 4);
  assert.ok(Math.abs(zero.duration - 1) < 1e-12);
  const single = { keys: [{ t: 2, zoom: 1.05, x: 0.01, y: -0.01, rot: 0.002 }] };
  assert.deepEqual(cameraAt(single, 0), { zoom: 1.05, x: 0.01, y: -0.01, rot: 0.002 });
  assert.deepEqual(cameraAt(single, 99), { zoom: 1.05, x: 0.01, y: -0.01, rot: 0.002 });
});

// Find one representative track id per camera style (style is seeded by id).
const styleSample = new Map();
for (let i = 0; i < 2000 && styleSample.size < CAMERA_STYLES.length; i++) {
  const id = 'move-' + i;
  const p = buildCameraPlan(makeTrack(id), 80);
  if (!styleSample.has(p.style)) styleSample.set(p.style, { id, plan: p });
}

test('cover zoom matches the analytic pan + roll worst case per aspect', () => {
  // Closed-form coverage floor at the envelope corner (x = y = 0.016, rot = 0.008).
  const expect = [[1920, 1080, 1.0457], [1080, 1920, 1.0466], [1080, 1080, 1.0402]];
  for (const [W, H, base] of expect) {
    const z = cameraCoverZoom(W, H, MAX_PAN, MAX_PAN, MAX_ROLL);
    assert.ok(z >= base && z <= base * 1.001 + 0.0005, W + '×' + H + ' cover zoom ' + z + ' expected ≈ ' + base);
    const layer = cameraLayers({ zoom: MIN_Z, x: MAX_PAN, y: MAX_PAN, rot: MAX_ROLL }, W, H).scene;
    assert.ok(Math.abs(layer.zoom - Math.max(MIN_Z, z)) < 1e-12, 'scene zoom must be lifted to cover floor');
    assertSceneCovers(layer, W, H, 'analytic ' + W + '×' + H);
  }
  // No pan / roll → only the hairline safety margin.
  for (const [W, H] of ASPECTS) {
    const z = cameraCoverZoom(W, H, 0, 0, 0);
    assert.ok(z > 1 && z < 1.001, 'identity cover zoom should be just above 1, got ' + z);
  }
});

test('scene layer covers all four corners across aspects, styles, bass boost and envelope corners', () => {
  // 1 · Every real style plan, sampled across its full length, with maximum live bass boost.
  for (const style of CAMERA_STYLES) {
    const plan = styleSample.get(style).plan;
    for (const [W, H] of ASPECTS) {
      for (let i = 0; i <= 60; i++) {
        const c = cameraAt(plan, 80 * i / 60);
        c.zoom *= 1 + CAMERA_BASS_BOOST;
        const layers = cameraLayers(c, W, H);
        assert.ok(layers.scene.zoom >= c.zoom - 1e-12, 'scene zoom dropped below camera zoom');
        assertSceneCovers(layers.scene, W, H, style + '@' + W + '×' + H + ' t=' + (80 * i / 60).toFixed(1));
      }
    }
  }
  // 2 · The eight corners of the (x, y, rot, zoom) envelope, every aspect, max bass boost.
  for (const [W, H] of ASPECTS) {
    for (const x of [-MAX_PAN, 0, MAX_PAN]) for (const y of [-MAX_PAN, 0, MAX_PAN]) for (const rot of [-MAX_ROLL, 0, MAX_ROLL]) {
      for (const zoom of [MIN_Z, MAX_Z * (1 + CAMERA_BASS_BOOST)]) {
        const layers = cameraLayers({ zoom, x, y, rot }, W, H);
        assertSceneCovers(layers.scene, W, H, `corner x=${x} y=${y} rot=${rot} z=${zoom}`);
      }
    }
  }
});

test('typography layer is damped and stays inside horizontal title-safe margins', () => {
  const cam = { zoom: MAX_Z * (1 + CAMERA_BASS_BOOST), x: MAX_PAN, y: -MAX_PAN, rot: MAX_ROLL };
  const t = cameraLayers(cam, 1920, 1080).type;
  assert.ok(t.zoom < 1.065 && t.zoom > 1.022, 'damped type zoom out of range: ' + t.zoom);
  assert.ok(Math.abs(t.x) <= MAX_PAN * CAMERA_TYPE_PAN_DAMP + 1e-12);
  assert.ok(Math.abs(t.y) <= MAX_PAN * CAMERA_TYPE_PAN_DAMP + 1e-12);
  assert.ok(Math.abs(t.rot) <= MAX_ROLL * CAMERA_TYPE_ROLL_DAMP + 1e-12);
  // Layout columns of the three FilmRenderer layouts (see _layout): lyrX, lyrW, targetY, u.
  const layouts = [
    { name: 'landscape', W: 1920, H: 1080, lyrX: 104, lyrW: 1310, targetY: 590, u: 1 },
    { name: 'portrait', W: 1080, H: 1920, lyrX: 86, lyrW: 908, targetY: 1215, u: 1 },
    { name: 'square', W: 1080, H: 1080, lyrX: 72, lyrW: 640, targetY: 600, u: 1 },
  ];
  for (const Ly of layouts) {
    for (const sign of [1, -1]) {
      const pose = { zoom: cam.zoom, x: sign * cam.x, y: sign * cam.y, rot: sign * cam.rot };
      const layer = cameraLayers(pose, Ly.W, Ly.H).type;
      // Column rectangle spanning the vertical zone where title cards and active lyrics live.
      const y0 = Ly.targetY - 320 * Ly.u, y1 = Ly.targetY + 320 * Ly.u;
      let minX = Infinity, maxX = -Infinity;
      for (const [px, py] of [[Ly.lyrX, y0], [Ly.lyrX + Ly.lyrW, y0], [Ly.lyrX, y1], [Ly.lyrX + Ly.lyrW, y1]]) {
        const q = transformPoint(layer, Ly.W, Ly.H, px, py);
        minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x);
      }
      assert.ok(minX >= 28, Ly.name + ' text column enters left margin: ' + minX.toFixed(1) + 'px');
      assert.ok(maxX <= Ly.W - 28, Ly.name + ' text column enters right margin: ' + (Ly.W - maxX).toFixed(1) + 'px');
    }
  }
});

test('cameraAt guards non-finite time and tolerates duplicate keys without NaNs', () => {
  const plan = { keys: [{ t: 0, zoom: 1.02, x: 0, y: 0, rot: 0 }, { t: 5, zoom: 1.1, x: 0.01, y: 0, rot: 0 }, { t: 5, zoom: 1.12, x: 0.02, y: 0, rot: 0 }, { t: 10, zoom: 1.2, x: 0.03, y: 0, rot: 0 }] };
  assert.deepEqual(cameraAt(plan, NaN), { zoom: 1, x: 0, y: 0, rot: 0 });
  assert.deepEqual(cameraAt(plan, undefined), { zoom: 1, x: 0, y: 0, rot: 0 });
  assert.deepEqual(cameraAt(plan, 'nope'), { zoom: 1, x: 0, y: 0, rot: 0 });
  const mid = cameraAt(plan, 2.5);
  assert.ok(Math.abs(mid.zoom - 1.06) < 1e-9 && Math.abs(mid.x - 0.005) < 1e-9, 'midpoint before duplicate key wrong: ' + JSON.stringify(mid));
  const before = cameraAt(plan, 4.999);
  assert.ok(before.zoom < 1.1 + 1e-9 && before.x < 0.01 + 1e-9, 'approach to duplicated key jumped: ' + JSON.stringify(before));
  for (const tt of [-5, 0, 4.9999, 5, 5.0001, 7.5, 10, 50]) {
    const c = cameraAt(plan, tt);
    assert.ok([c.zoom, c.x, c.y, c.rot].every(Number.isFinite), 'non-finite pose at t=' + tt);
  }
  // Strictly inside the song clamps ±Infinity to the first / last key.
  assert.deepEqual(cameraAt(plan, -Infinity), { zoom: 1.02, x: 0, y: 0, rot: 0 });
  assert.deepEqual(cameraAt(plan, Infinity), { zoom: 1.2, x: 0.03, y: 0, rot: 0 });
});

test('cameraPlanKey reacts to exact duration, output size and re-analysis for the same track id', () => {
  const a = makeTrack('same-id');
  const k0 = cameraPlanKey(a, 80, 1920, 1080);
  assert.equal(k0, cameraPlanKey(makeTrack('same-id'), 80, 1920, 1080), 'identical inputs must share a key');
  assert.notEqual(k0, cameraPlanKey(a, 80.004, 1920, 1080), 'sub-0.1s duration change should not collide');
  assert.notEqual(k0, cameraPlanKey(a, 81, 1920, 1080));
  assert.notEqual(k0, cameraPlanKey(a, 80, 1080, 1920), 'aspect change must rebuild the plan');
  const b = makeTrack('same-id'); b.analysis.bpm = 141;
  assert.notEqual(k0, cameraPlanKey(b, 80, 1920, 1080), 'bpm change must rebuild');
  const c = makeTrack('same-id', { sections: [{ start: 0 }, { start: 12 }, { start: 30 }, { start: 48 }, { start: 66 }] });
  assert.notEqual(k0, cameraPlanKey(c, 80, 1920, 1080), 'section change must rebuild');
  const e = makeTrack('same-id'); e.analysis.energyCurve[0].v = 0.97;
  assert.notEqual(k0, cameraPlanKey(e, 80, 1920, 1080), 'energy-curve change must rebuild');
});

test('wrapText wraps words and hard-breaks over-long tokens without overflow', () => {
  const ctx = { measureText: (s) => ({ width: String(s).length }) };
  assert.deepEqual(wrapText(ctx, '', 5), ['']);
  assert.deepEqual(wrapText(ctx, '   ', 5), ['']);
  assert.deepEqual(wrapText(ctx, 'aa bb cc', 5), ['aa bb', 'cc']);
  assert.deepEqual(wrapText(ctx, 'aa bb cc', 2), ['aa', 'bb', 'cc']);
  assert.deepEqual(wrapText(ctx, 'abcdefghij', 4), ['abcd', 'efgh', 'ij']);
  assert.deepEqual(wrapText(ctx, 'hi abcdefghij yo', 4), ['hi', 'abcd', 'efgh', 'ij', 'yo']);
  assert.deepEqual(wrapText(ctx, 'abcde fg', 4), ['abcd', 'e fg']);
  // No wrapped line may exceed maxW unless it is a single unbreakable grapheme.
  for (const [text, maxW] of [['supercalifragilistic expialidocious', 6], ['aa bbbbbbbbbbbbb c', 5], ['കക്കക്കക്കക്കക്ക', 2]]) {
    for (const line of wrapText(ctx, text, maxW)) {
      assert.ok(ctx.measureText(line).width <= maxW || Array.from(line).length === 1, 'line overflow: "' + line + '" > ' + maxW);
    }
  }
});

test('every style produces real movement across a song', () => {
  for (const style of CAMERA_STYLES) {
    const sample = styleSample.get(style);
    assert.ok(sample, 'no sample id found for style ' + style);
    const plan = sample.plan;
    assert.equal(plan.style, style);
    const cs = [];
    for (let i = 0; i <= 160; i++) cs.push(cameraAt(plan, 80 * i / 160));
    const dz = Math.max(...cs.map((c) => c.zoom)) - Math.min(...cs.map((c) => c.zoom));
    const dx = Math.max(...cs.map((c) => c.x)) - Math.min(...cs.map((c) => c.x));
    const dy = Math.max(...cs.map((c) => c.y)) - Math.min(...cs.map((c) => c.y));
    const dr = Math.max(...cs.map((c) => c.rot)) - Math.min(...cs.map((c) => c.rot));
    const peak = Math.max(dz, dx, dy, dr);
    assert.ok(dz > 0.008 || dx > 0.004 || dy > 0.004 || dr > 0.001, style + ' barely moves: ' + JSON.stringify({ dz, dx, dy, dr }));
    assert.ok(peak > 0.002, style + ' static');
  }
});

test('different songs get different styles and motion signatures', () => {
  // All 8 styles must be reachable from track ids alone.
  const seen = new Map();
  for (let i = 0; i < 400 && seen.size < CAMERA_STYLES.length; i++) {
    const tr = makeTrack('track-' + i);
    const p = buildCameraPlan(tr, 80);
    if (!seen.has(p.style)) seen.set(p.style, tr.id);
  }
  assert.equal(seen.size, CAMERA_STYLES.length, 'not every style reachable: ' + Array.from(seen.keys()).join());

  // Two songs with the same analysis but different ids still move differently.
  const a = buildCameraPlan(makeTrack('alpha'), 80);
  const b = buildCameraPlan(makeTrack('beta'), 80);
  const sample = (p) => [0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => cameraAt(p, 80 * f)).map((c) => [c.zoom, c.x, c.y, c.rot].map((v) => v.toFixed(5)).join(',')).join('|');
  assert.notEqual(sample(a), sample(b));
  assert.notEqual(a.style + '|' + sig(a.keys), b.style + '|' + sig(b.keys));
});

test('energy curve and tempo shape the plan (same id, different analysis → different keys)', () => {
  const flat = { id: 'same-id', analysis: { bpm: 96, sections: [{ start: 0 }, { start: 20 }, { start: 40 }, { start: 60 }], energyCurve: curve(80, () => 0.1) } };
  const hype = { id: 'same-id', analysis: { bpm: 150, sections: [{ start: 0 }, { start: 20 }, { start: 40 }, { start: 60 }], energyCurve: curve(80, () => 0.95) } };
  const pa = buildCameraPlan(flat, 80), pb = buildCameraPlan(hype, 80);
  assert.notEqual(sig(pa.keys), sig(pb.keys), 'energy/tempo had no effect on keyframes');
  // The fallback (no sections) cut grid depends on bpm.
  const fa = buildCameraPlan({ id: 'grid', analysis: { bpm: 60 } }, 64);
  const fb = buildCameraPlan({ id: 'grid', analysis: { bpm: 180 } }, 64);
  assert.ok(fa.keys.length >= 4 && fb.keys.length >= 4);
  assert.notEqual(fa.keys.length, fb.keys.length, 'tempo-driven cut count should differ (slow vs fast)');
});

console.log('\n' + passed + ' camera tests passed');
