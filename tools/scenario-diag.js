// Diagnostics: rAF cadence, analysis confidence, in-page timing.
const { launch, sleep } = require('./cdp-lib');
(async () => {
  const cdp = await launch({ width: 1600, height: 1000, port: 9341 });
  try {
    await cdp.goto('http://127.0.0.1:8765/sargam.html');
    await cdp.waitFor('document.documentElement.classList.contains("is-ready")', 15000);
    const raf = await cdp.eval(`new Promise((res) => { const ts = []; let n = 0; const t0 = performance.now(); function f() { ts.push(Math.round(performance.now() - t0)); if (++n < 8) requestAnimationFrame(f); else res(ts); } requestAnimationFrame(f); setTimeout(() => res({ timeout: true, ts }), 4000); })`);
    console.log('rAF gaps ms:', JSON.stringify(raf));
    await cdp.waitFor('window.state && state.tracks[0].ready && !state.loading', 40000);
    const an = await cdp.eval('(() => ({ kc: state.analysis.keyConfidence, corr: state.analysis.stats.keyCorrelation, bpmc: state.analysis.bpmConfidence, key: state.analysis.key }))()');
    console.log('analysis:', JSON.stringify(an));
    const tm = await cdp.eval(`(() => { const d = SARGAM_DEMOS[1]; const args = { id: d.id, bpm: d.bpm, rootPc: d.rootPc, mode: d.mode, introBars: d.introBars, beatsPerLine: d.beatsPerLine, outroBars: d.outroBars, lines: d.lines, lang: d.lang, title: d.title, artist: d.artist }; const t0 = performance.now(); const pcm = SargamSynth.renderPCM(args, { sampleRate: 44100 }); const t1 = performance.now(); const b = SargamSynth.wavBytes(pcm.left, pcm.right, pcm.sampleRate); const t2 = performance.now(); const a = SargamAudio.analyzeBuffer({ sampleRate: pcm.sampleRate, numberOfChannels: 2, length: pcm.left.length, duration: pcm.duration, getChannelData(ch) { return ch === 1 ? pcm.right : pcm.left; } }); const t3 = performance.now(); return { synth: Math.round(t1 - t0), wav: Math.round(t2 - t1), analyze: Math.round(t3 - t2), kc: a.keyConfidence, corr: a.stats.keyCorrelation, key: a.key, bpm: a.bpm, energy: a.energy }; })()`);
    console.log('in-page 2nd demo timing:', JSON.stringify(tm));
  } finally { await cdp.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
