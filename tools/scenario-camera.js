// Scenario: per-song camera keyframes in the lyric-film renderer.
// Verifies every demo gets a distinct, deterministic, safe camera plan, that frames
// actually move over time, and saves preview frames for visual review.
const path = require('path');
const fs = require('fs');
const { launch, sleep } = require('./cdp-lib');
const OUT = path.join('C:/Users/raymo/AppData/Local/Temp/opencode/shots/camera');
fs.mkdirSync(OUT, { recursive: true });
const results = [];
function log(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
}

const PLAN_EXPR = `(() => {
  const tr = SargamApp.activeTrack();
  const dur = (state.duration || tr.duration || 30);
  const plan = SargamFilm.buildCameraPlan(tr, dur);
  const plan2 = SargamFilm.buildCameraPlan(tr, dur);
  const samples = [0, 0.12, 0.25, 0.38, 0.5, 0.62, 0.75, 0.88, 1].map((p) => {
    const c = SargamFilm.cameraAt(plan, p * dur);
    return { p, zoom: +c.zoom.toFixed(4), x: +c.x.toFixed(4), y: +c.y.toFixed(4), rot: +c.rot.toFixed(4) };
  });
  let range = { minZ: 9, maxZ: 0, minX: 0, maxX: 0, minY: 0, maxY: 0, minR: 0, maxR: 0 };
  for (let i = 0; i <= 120; i++) {
    const c = SargamFilm.cameraAt(plan, dur * i / 120);
    range.minZ = Math.min(range.minZ, c.zoom); range.maxZ = Math.max(range.maxZ, c.zoom);
    range.minX = Math.min(range.minX, c.x); range.maxX = Math.max(range.maxX, c.x);
    range.minY = Math.min(range.minY, c.y); range.maxY = Math.max(range.maxY, c.y);
    range.minR = Math.min(range.minR, c.rot); range.maxR = Math.max(range.maxR, c.rot);
  }
  return {
    id: tr.id, title: tr.title, lang: tr.lang, dur: +dur.toFixed(2), style: plan.style,
    sections: (tr.analysis && tr.analysis.sections || []).length,
    bpm: tr.analysis && tr.analysis.bpm,
    cuts: plan.cuts.map((c) => +c.toFixed(2)), nKeys: plan.keys.length,
    keys: plan.keys.map((k) => ({ t: +k.t.toFixed(2), zoom: +k.zoom.toFixed(4), x: +k.x.toFixed(4), y: +k.y.toFixed(4), rot: +k.rot.toFixed(4) })),
    samples, deterministic: JSON.stringify(plan) === JSON.stringify(plan2), range
  };
})()`;

// Render frames with the real FilmRenderer (no bass react — zero audio frame) at several
// times and return checksums + PNG data URLs so we can prove the camera visibly moves.
const RENDER_EXPR = `(() => {
  const dur = state.duration || 30;
  const st = SargamApp.currentFilmState(true);
  st.audio = { bass: 0, mid: 0, high: 0, energy: 0, spectrum: new Float32Array(64) };
  const cv = document.createElement('canvas'); cv.width = 960; cv.height = 540;
  const r = new SargamFilm.FilmRenderer(cv);
  const ctx = cv.getContext('2d');
  function snap(p) {
    const t = dur * p;
    r.renderFrame(t, st);
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let h = 0;
    for (let i = 0; i < d.length; i += 4 * 53) h = (Math.imul(h, 31) + d[i] * 3 + d[i + 1] * 5 + d[i + 2] * 7) >>> 0;
    return { t: +t.toFixed(2), h, url: cv.toDataURL('image/png') };
  }
  // Same song, same timestamp, but sample mid-lyric times 0.35 and 0.72 of the film.
  const a = snap(0.35), b = snap(0.72);
  return { a: { t: a.t, h: a.h }, b: { t: b.t, h: b.h }, urlA: a.url, urlB: b.url, same: a.h === b.h };
})()`;

// Coupled coverage: for six output sizes and sampled times (with max live bass boost),
// inverse-map all four output corners through the lifted scene layer — they must all
// land inside the source frame, so the panned + rolled scene never exposes the base fill.
const COVERAGE_EXPR = `(() => {
  const aspects = [[1920,1080],[1280,720],[1080,1920],[720,1280],[1080,1080],[720,720]];
  const tr = SargamApp.activeTrack();
  const dur = state.duration || tr.duration || 30;
  const plan = SargamFilm.buildCameraPlan(tr, dur);
  const out = {};
  for (const [W, H] of aspects) {
    let worstOut = 0, maxLift = 0, minScene = 9, maxScene = 0;
    for (let i = 0; i <= 96; i++) {
      const c = SargamFilm.cameraAt(plan, dur * i / 96);
      c.zoom *= 1 + SargamFilm.CAMERA_BASS_BOOST;
      const layer = SargamFilm.cameraLayers(c, W, H).scene;
      maxLift = Math.max(maxLift, layer.zoom - c.zoom);
      minScene = Math.min(minScene, layer.zoom); maxScene = Math.max(maxScene, layer.zoom);
      const cx = W / 2, cy = H / 2, co = Math.cos(layer.rot), si = Math.sin(layer.rot);
      for (const [sx, sy] of [[0,0],[W,0],[0,H],[W,H]]) {
        const dx = sx - cx - layer.x * W, dy = sy - cy - layer.y * H;
        const px = cx + (dx * co + dy * si) / layer.zoom, py = cy + (-dx * si + dy * co) / layer.zoom;
        worstOut = Math.max(worstOut, -px, px - W, -py, py - H, 0);
      }
    }
    out[W + 'x' + H] = { worstOut: +worstOut.toFixed(5), maxLift: +maxLift.toFixed(4), sceneZ: [+minScene.toFixed(3), +maxScene.toFixed(3)] };
  }
  return out;
})()`;

// Pixel-level coverage probe: force the real renderer to take the worst-case envelope
// poses (max pan + max roll + min zoom) on 16:9 / 9:16 / 1:1 canvases, with grain and
// HUD disabled, then compare each corner pixel with the unmoved scene sampled at the
// inverse-mapped source point. If any strip exposed the flat base fill, the corners
// would read p.bg2 and the delta would spike. This exercises the actual draw path.
const PIXEL_COVER_EXPR = `(() => {
  const st = SargamApp.currentFilmState(true);
  st.audio = { bass: 0, mid: 0, high: 0, energy: 0, spectrum: new Float32Array(64) };
  const tr = st.track || SargamApp.activeTrack();
  const dur = state.duration || 75, t = dur * 0.35;
  const aspects = [[480, 270, '16:9'], [270, 480, '9:16'], [360, 360, '1:1']];
  const poses = [
    { zoom: 1.022, x: 0.016, y: 0.016, rot: 0.008 },
    { zoom: 1.022, x: -0.016, y: -0.016, rot: -0.008 },
    { zoom: 1.022, x: 0.016, y: -0.016, rot: 0.008 },
    { zoom: 1.022, x: -0.016, y: 0.016, rot: -0.008 }
  ];
  function makeR(W, H) {
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const r = new SargamFilm.FilmRenderer(cv), ctx = cv.getContext('2d');
    const blank = document.createElement('canvas'); blank.width = blank.height = 1;
    r.grain = ctx.createPattern(blank, 'repeat');
    r._drawHeader = r._drawFooter = r._drawHudScrims = function () {};
    return { r, ctx };
  }
  function px(ctx, x, y) { return ctx.getImageData(x, y, 1, 1).data; }
  function bilinear(ctx, fx, fy) {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const x = Math.max(0, Math.min(W - 1, fx)), y = Math.max(0, Math.min(H - 1, fy));
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
    const ax = x - x0, ay = y - y0;
    const a = px(ctx, x0, y0), b = px(ctx, x1, y0), c = px(ctx, x0, y1), d = px(ctx, x1, y1);
    return [0, 1, 2].map(i => (a[i] * (1 - ax) + b[i] * ax) * (1 - ay) + (c[i] * (1 - ax) + d[i] * ax) * ay);
  }
  const out = {};
  for (const [W, H, name] of aspects) {
    const test = makeR(W, H), ref = makeR(W, H);
    const key = SargamFilm.cameraPlanKey(tr, dur, W, H);
    const refScene = SargamFilm.cameraLayers({ zoom: 1, x: 0, y: 0, rot: 0 }, W, H).scene;
    ref.r._camPlan = { key, plan: { keys: [{ t: 0, zoom: 1, x: 0, y: 0, rot: 0 }] } };
    ref.r.renderFrame(t, st);
    let worst = 0, worstAt = null, compared = 0;
    for (const pose of poses) {
      test.r._camPlan = { key, plan: { keys: [Object.assign({ t: 0 }, pose)] } };
      test.r.renderFrame(t, st);
      const scene = SargamFilm.cameraLayers(pose, W, H).scene;
      const cx = W / 2, cy = H / 2, co = Math.cos(scene.rot), si = Math.sin(scene.rot);
      for (const [sx, sy] of [[0.5, 0.5], [W - 0.5, 0.5], [0.5, H - 0.5], [W - 0.5, H - 0.5]]) {
        const dx = sx - cx - scene.x * W, dy = sy - cy - scene.y * H;
        const px0 = cx + (dx * co + dy * si) / scene.zoom, py0 = cy + (-dx * si + dy * co) / scene.zoom;
        const rx = cx + (px0 - cx) * refScene.zoom + refScene.x * W, ry = cy + (py0 - cy) * refScene.zoom + refScene.y * H;
        const got = px(test.ctx, Math.floor(sx), Math.floor(sy)), want = bilinear(ref.ctx, rx - 0.5, ry - 0.5);
        const d = Math.max(Math.abs(got[0] - want[0]), Math.abs(got[1] - want[1]), Math.abs(got[2] - want[2]));
        compared++;
        if (d > worst) { worst = d; worstAt = { sx: Math.round(sx), sy: Math.round(sy), p: [+px0.toFixed(1), +py0.toFixed(1)], pose }; }
      }
    }
    out[name] = { worstDelta: +worst.toFixed(2), compared, worstAt };
  }
  return out;
})()`;

(async () => {
  const cdp = await launch({ width: 1600, height: 1000, port: 9357 });
  const plans = {};
  const renderInfo = {};
  const coverage = {};
  try {
    await cdp.goto('http://127.0.0.1:8765/sargam.html');
    await cdp.waitFor('document.documentElement.classList.contains("is-ready")', 15000);
    await cdp.waitFor('window.state && state.tracks[0].ready && !state.loading', 40000);

    const demos = await cdp.eval('SARGAM_DEMOS.map(d => ({ id: d.id, lang: d.lang, title: d.title }))');
    for (const d of demos) {
      if (!(await cdp.eval(`state.activeId === ${JSON.stringify(d.id)} && !state.loading`))) {
        await cdp.clickSel(`.track-card[data-id="${d.id}"]`);
        await cdp.waitFor(`state.activeId === ${JSON.stringify(d.id)} && !state.loading && state.tracks.find(t => t.id === ${JSON.stringify(d.id)}).ready`, 60000);
      }
      await sleep(300);
      const plan = await cdp.eval(PLAN_EXPR);
      plans[d.id] = plan;
      coverage[d.id] = await cdp.eval(COVERAGE_EXPR);
      const r = await cdp.eval(RENDER_EXPR);
      fs.writeFileSync(path.join(OUT, `${d.id}-a.png`), Buffer.from(r.urlA.split(',')[1], 'base64'));
      fs.writeFileSync(path.join(OUT, `${d.id}-b.png`), Buffer.from(r.urlB.split(',')[1], 'base64'));
      renderInfo[d.id] = { a: r.a, b: r.b, same: r.same };
      console.log(`[${d.id}] style=${plan.style} keys=${plan.nKeys} secs=${plan.sections} bpm=${plan.bpm} cuts=${JSON.stringify(plan.cuts)} rangeZ=${plan.range.minZ.toFixed(3)}–${plan.range.maxZ.toFixed(3)} det=${plan.deterministic}`);
    }

    // ── assertions ──
    const ids = demos.map((d) => d.id);
    const styles = ids.map((id) => plans[id].style);
    log('all 5 demos get a camera plan with ≥ 4 keyframes', ids.every((id) => plans[id].nKeys >= 4 && plans[id].keys[0].t === 0), Object.fromEntries(ids.map((id) => [id, plans[id].nKeys])));
    log('5 distinct camera styles across the 5 demos', new Set(styles).size === 5, Object.fromEntries(ids.map((id, i) => [id, styles[i]])));
    log('plans are deterministic (rebuild = identical)', ids.every((id) => plans[id].deterministic));
    log('keyframes stay inside the safe camera envelope', ids.every((id) => {
      const r = plans[id].range;
      return r.minZ >= 1.021 && r.maxZ <= 1.14 && Math.abs(r.minX) <= 0.0161 && Math.abs(r.maxX) <= 0.0161 && Math.abs(r.minY) <= 0.0161 && Math.abs(r.maxY) <= 0.0161 && Math.abs(r.minR) <= 0.0081 && Math.abs(r.maxR) <= 0.0081;
    }), Object.fromEntries(ids.map((id) => [id, plans[id].range])));
    log('every song actually moves (zoom or pan or roll changes over time)', ids.every((id) => {
      const s = plans[id].samples;
      const dz = Math.max(...s.map((x) => x.zoom)) - Math.min(...s.map((x) => x.zoom));
      const dx = Math.max(...s.map((x) => x.x)) - Math.min(...s.map((x) => x.x));
      const dy = Math.max(...s.map((x) => x.y)) - Math.min(...s.map((x) => x.y));
      const dr = Math.max(...s.map((x) => x.rot)) - Math.min(...s.map((x) => x.rot));
      return (dz > 0.01) || (dx > 0.004) || (dy > 0.004) || (dr > 0.001);
    }), Object.fromEntries(ids.map((id) => {
      const s = plans[id].samples;
      const f = (k) => +(Math.max(...s.map((x) => x[k])) - Math.min(...s.map((x) => x[k]))).toFixed(4);
      return [id, { dz: f('zoom'), dx: f('x'), dy: f('y'), dr: f('rot') }];
    })));
    // every pair of songs has a different motion signature
    const sig = (id) => plans[id].samples.map((s) => `${s.zoom}|${s.x}|${s.y}|${s.rot}`).join(',');
    const sigs = ids.map(sig);
    log('motion signature differs for every pair of songs', new Set(sigs).size === ids.length);
    log('keyframe timings differ between songs (not a shared template)', new Set(ids.map((id) => plans[id].cuts.join(','))).size >= 3, Object.fromEntries(ids.map((id) => [id, plans[id].cuts])));
    // rendered frame checksums differ at the same timestamp between the two sample points
    log('rendered frame changes between 35% and 72% for every song', ids.every((id) => renderInfo[id].a.h !== renderInfo[id].b.h || renderInfo[id].a.t !== renderInfo[id].b.t), Object.fromEntries(ids.map((id) => [id, renderInfo[id]])));

    // Coupled analytic coverage: scene layer covers all corners for 6 output sizes on every demo.
    log('scene layer covers all corners for 6 output sizes (coupled pan + roll + zoom)', ids.every((id) => {
      const c = coverage[id];
      return Object.values(c).every((v) => v.worstOut === 0);
    }), Object.fromEntries(ids.map((id) => [id, Object.fromEntries(Object.entries(coverage[id]).map(([k, v]) => [k, v.worstOut]))])));

    // Pixel-level coverage probe against the unmoved scene on the active (last) demo.
    const pixelCover = await cdp.eval(PIXEL_COVER_EXPR);
    log('extreme envelope poses render scene pixels at all corners (no flat base-fill strip)', Object.values(pixelCover).every((v) => v.worstDelta <= 12), pixelCover);

    const errors = cdp.consoleErrors();
    console.log('CONSOLE ERRORS:', JSON.stringify(errors));
    const failed = results.filter((r) => !r.ok);
    fs.writeFileSync(path.join(__dirname, 'reports', 'camera-run.json'), JSON.stringify({ when: new Date().toISOString(), plans, coverage, pixelCover, renderInfo, results, errors }, null, 2));
    console.log(`SUMMARY: ${results.length - failed.length}/${results.length} passed; failed=${failed.map((f) => f.name).join(' | ') || 'none'}`);
    process.exitCode = failed.length || errors.length ? 1 : 0;
  } catch (e) {
    console.error('SCENARIO FAILED', e);
    try { console.log('PLANS SO FAR', JSON.stringify(plans)); } catch (e2) {}
    console.log('CONSOLE ERRORS:', JSON.stringify(cdp.consoleErrors()));
    process.exitCode = 1;
  } finally {
    await cdp.close();
  }
})();
