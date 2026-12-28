// Rough benchmark of demo synthesis + analysis at several sample rates (Node).
const fs = require('fs');
const vm = require('vm');
const ctx = { console, performance, Math, Float32Array, Int16Array, Uint8Array, ArrayBuffer, TextEncoder, setTimeout };
ctx.window = ctx; ctx.globalThis = ctx;
for (const f of ['src/demo-tracks.js', 'src/demo-synth.js', 'src/audio-analysis.js']) {
  vm.runInNewContext(fs.readFileSync(f, 'utf8'), ctx, { filename: f });
}
const d = ctx.SARGAM_DEMOS[0];
for (const sr of [44100, 32000, 24000, 22050]) {
  const t0 = Date.now();
  const pcm = ctx.SargamSynth.renderPCM({ id: d.id, bpm: d.bpm, rootPc: d.rootPc, mode: d.mode, introBars: d.introBars, beatsPerLine: d.beatsPerLine, outroBars: d.outroBars, lines: d.lines, lang: d.lang, title: d.title, artist: d.artist }, { sampleRate: sr });
  const t1 = Date.now();
  const bytes = ctx.SargamSynth.wavBytes(pcm.left, pcm.right, pcm.sampleRate);
  const t2 = Date.now();
  const an = ctx.SargamAudio.analyzeBuffer({ sampleRate: pcm.sampleRate, numberOfChannels: 2, length: pcm.left.length, duration: pcm.duration, getChannelData(ch) { return ch === 1 ? pcm.right : pcm.left; } });
  const t3 = Date.now();
  console.log(`sr=${sr}  synth=${t1 - t0}ms  wav=${t2 - t1}ms (${(bytes.length / 1048576).toFixed(1)}MB)  analyze=${t3 - t2}ms  total=${t3 - t0}ms  bpm=${an.bpm} key=${an.key} mood=${an.mood} sections=${an.sections.length}`);
}
