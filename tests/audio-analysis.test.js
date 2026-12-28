'use strict';

/**
 * Tests for src/audio-analysis.js — synthetic tracks, invariants, edge cases, perf.
 * Run: node tests/audio-analysis.test.js
 */
const assert = require('assert');
const path = require('path');
const SargamAudio = require(path.join(__dirname, '..', 'src', 'audio-analysis.js'));
const { analyzeBuffer, analyzePCM } = SargamAudio;

const SR = 44100;
const MOODS = ['Euphoric', 'Dreamy', 'Romantic', 'Melancholic', 'Intense', 'Serene', 'Nostalgic', 'Playful'];
const SECTION_LABELS = ['Intro', 'Verse', 'Lift', 'Chorus', 'Bridge', 'Outro'];
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const A4 = 440;
const midiHz = (m) => A4 * Math.pow(2, (m - 69) / 12);
const n = (name) => {
  const m = /^([A-G]#?)(-?\d)$/.exec(name);
  return midiHz(NOTE_NAMES.indexOf(m[1]) + 12 * (parseInt(m[2], 10) + 1));
};

// ---------- deterministic PRNG (white noise) ----------
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 4294967296) * 2 - 1;
  };
}

// ---------- buffer helper ----------
function makeBuffer(channels, sampleRate = SR) {
  if (!Array.isArray(channels)) channels = [channels];
  const chans = channels.map((c) => (c instanceof Float32Array ? c : Float32Array.from(c)));
  const length = chans.reduce((m, c) => Math.max(m, c.length), 0);
  return {
    sampleRate,
    numberOfChannels: chans.length,
    length,
    duration: length / sampleRate,
    getChannelData(i) { return chans[i]; },
  };
}
function monoBuffer(seconds, sampleRate = SR) {
  return new Float32Array(Math.round(seconds * sampleRate));
}
function addTone(buf, sr, start, dur, freq, amp, opts = {}) {
  const a = opts.attack == null ? 0.015 : opts.attack;
  const r = opts.release == null ? 0.03 : opts.release;
  const i0 = Math.max(0, Math.floor(start * sr));
  const i1 = Math.min(buf.length, Math.floor((start + dur) * sr));
  const ph = opts.phase || 0;
  for (let i = i0; i < i1; i++) {
    const t = (i - i0) / sr;
    const left = i1 - i;
    let env = 1;
    if (t < a) env = t / a;
    if (left / sr < r) env = Math.min(env, (left / sr) / r);
    buf[i] += Math.sin(2 * Math.PI * freq * t + ph) * amp * env;
  }
}
function addToneAll(bufs, sr, start, dur, freq, amp, opts) {
  for (const b of bufs) addTone(b, sr, start, dur, freq, amp, opts);
}
function addPad(buf, sr, start, dur, freqs, amp) {
  for (const f of freqs) addTone(buf, sr, start, dur, f, amp, { attack: 0.08, release: 0.15 });
}
function addKick(buf, sr, t, amp = 0.8, rng) {
  const dur = 0.18;
  const i0 = Math.max(0, Math.floor(t * sr));
  const i1 = Math.min(buf.length, i0 + Math.floor(dur * sr));
  for (let i = i0; i < i1; i++) {
    const lt = (i - i0) / sr;
    let v = Math.sin(2 * Math.PI * 60 * lt) * Math.exp(-lt * 24) * amp;
    if (lt < 0.012) v += (rng ? rng() : Math.sin(lt * 9000)) * Math.exp(-lt * 380) * amp * 0.55;
    buf[i] += v;
  }
}
function addSnare(buf, sr, t, amp = 0.45, rng) {
  const dur = 0.14;
  const i0 = Math.max(0, Math.floor(t * sr));
  const i1 = Math.min(buf.length, i0 + Math.floor(dur * sr));
  for (let i = i0; i < i1; i++) {
    const lt = (i - i0) / sr;
    let v = rng() * Math.exp(-lt * 32) * amp;
    v += Math.sin(2 * Math.PI * 185 * lt) * Math.exp(-lt * 45) * amp * 0.6;
    buf[i] += v;
  }
}
function addHat(buf, sr, t, amp = 0.16, rng) {
  const dur = 0.045;
  const i0 = Math.max(0, Math.floor(t * sr));
  const i1 = Math.min(buf.length, i0 + Math.floor(dur * sr));
  let prev = 0;
  for (let i = i0; i < i1; i++) {
    const lt = (i - i0) / sr;
    const w = rng();
    const hp = w - prev; // crude high-pass
    prev = w;
    buf[i] += hp * Math.exp(-lt * 95) * amp * 0.6;
  }
}
function master(buf, gain = 0.85) {
  for (let i = 0; i < buf.length; i++) buf[i] *= gain;
  return buf;
}

// ---------- synthetic fixtures ----------
// (a) 10 s, 100 BPM kick/click in 4/4 + C major pad.
function trackCMajor100() {
  const dur = 10, sr = SR, b = monoBuffer(dur, sr), rng = makeRng(1);
  addPad(b, sr, 0, dur, [n('C3'), n('E3'), n('G3'), n('C4')], 0.11);
  // simple C major melody
  const mel = ['C4', 'E4', 'G4', 'C5', 'B4', 'G4', 'E4', 'G4'];
  for (let k = 0; k < 16; k++) addTone(b, sr, k * 0.6, 0.5, n(mel[k % mel.length]), 0.10);
  for (let t = 0; t < dur; t += 0.6) addKick(b, sr, t, 0.8, rng);
  return makeBuffer(master(b), sr);
}

// (b) 12 s, 120 BPM drums + A minor pad and A-minor melody.
function trackAMinor120() {
  const dur = 12, sr = SR, b = monoBuffer(dur, sr), rng = makeRng(2);
  addPad(b, sr, 0, dur, [n('A3'), n('C4'), n('E4')], 0.12);
  const mel = ['A4', 'C5', 'E5', 'D5', 'C5', 'B4', 'A4', 'G4', 'A4', 'C5', 'E5', 'A5'];
  for (let k = 0; k < 24; k++) addTone(b, sr, k * 0.5, 0.42, n(mel[k % mel.length]), 0.11);
  const beat = 0.5;
  // 12 s == 6 bars of 4/4 at 120 BPM
  for (let bar = 0; bar < 6; bar++) {
    const t0 = bar * 4 * beat;
    addKick(b, sr, t0, 0.85, rng);
    addKick(b, sr, t0 + 2 * beat, 0.8, rng);
    addKick(b, sr, t0 + 2.5 * beat, 0.45, rng);
    addSnare(b, sr, t0 + 1 * beat, 0.34, rng);
    addSnare(b, sr, t0 + 3 * beat, 0.34, rng);
    for (let e = 0; e < 8; e++) addHat(b, sr, t0 + e * beat * 0.5, e % 2 ? 0.16 : 0.10, rng);
  }
  return makeBuffer(master(b), sr);
}

// (c) 10 s, 96 BPM, D minor pad + arpeggio + clicks.
function trackDMinor96() {
  const dur = 10, sr = SR, b = monoBuffer(dur, sr), rng = makeRng(3);
  addPad(b, sr, 0, dur, [n('D3'), n('F3'), n('A3')], 0.12);
  const arp = ['D4', 'F4', 'A4', 'D5', 'A4', 'F4', 'D4', 'C4'];
  const beat = 60 / 96;
  for (let k = 0; k < Math.floor(dur / (beat / 2)); k++) {
    addTone(b, sr, k * beat / 2, beat * 0.46, n(arp[k % arp.length]), 0.11);
  }
  for (let t = 0; t < dur; t += beat) addKick(b, sr, t, 0.8, rng);
  return makeBuffer(master(b), sr);
}

// (d) 9 s, G major pad + melody, light 90 BPM pulse.
function trackGMajor() {
  const dur = 9, sr = SR, b = monoBuffer(dur, sr), rng = makeRng(4);
  addPad(b, sr, 0, dur, [n('G3'), n('B3'), n('D4')], 0.12);
  const mel = ['G4', 'A4', 'B4', 'D5', 'B4', 'A4', 'G4', 'D4', 'G4', 'B4', 'D5', 'G5'];
  for (let k = 0; k < 20; k++) addTone(b, sr, k * 0.45, 0.38, n(mel[k % mel.length]), 0.12);
  for (let t = 0; t < dur; t += 60 / 92) addKick(b, sr, t, 0.55, rng);
  return makeBuffer(master(b), sr);
}

// Ambient pad: slow chord swells, no percussion.
function trackAmbient() {
  const dur = 14, sr = SR, b = monoBuffer(dur, sr);
  const chords = [
    [n('C3'), n('G3'), n('E4')],
    [n('A2'), n('E3'), n('C4')],
    [n('F2'), n('C3'), n('A3')],
    [n('G2'), n('D3'), n('B3')],
  ];
  for (let k = 0; k < 4; k++) addPad(b, sr, k * 3.5 + 0.05, 3.5, chords[k], 0.16);
  return makeBuffer(master(b, 0.8), sr);
}

// Dynamic 64 s track: quiet intro, verses, two big choruses, bridge dip, outro.
function trackDynamicForm() {
  const dur = 64, sr = SR, b = monoBuffer(dur, sr), rng = makeRng(5);
  const chords = [
    [n('C3'), n('E3'), n('G3'), n('C4')],
    [n('A2'), n('C3'), n('E3'), n('A3')],
    [n('F2'), n('A2'), n('C3'), n('F3')],
    [n('G2'), n('B2'), n('D3'), n('G3')],
  ];
  const sections = [
    { start: 0, end: 6, amp: 0.035, kick: 0, snare: 0, hat: 0 },       // intro
    { start: 6, end: 20, amp: 0.075, kick: 0.4, snare: 0.12, hat: 0.04 }, // verse
    { start: 20, end: 28, amp: 0.13, kick: 0.85, snare: 0.3, hat: 0.15 }, // chorus 1
    { start: 28, end: 36, amp: 0.055, kick: 0.2, snare: 0, hat: 0.02 },   // bridge dip
    { start: 36, end: 46, amp: 0.075, kick: 0.4, snare: 0.12, hat: 0.04 },// verse 2
    { start: 46, end: 56, amp: 0.14, kick: 0.9, snare: 0.32, hat: 0.16 }, // chorus 2
    { start: 56, end: 64, amp: 0.035, kick: 0, snare: 0, hat: 0 },        // outro
  ];
  const bpm = 112, beat = 60 / bpm;
  for (const sec of sections) {
    // pad chords every bar
    for (let t = sec.start, bar = 0; t < sec.end - 0.01; t += 4 * beat, bar++) {
      const len = Math.min(4 * beat, sec.end - t);
      addPad(b, sr, t, len, chords[bar % 4], sec.amp);
    }
    // simple melody on 8ths
    const mel = ['E4', 'G4', 'C5', 'G4', 'A4', 'C5', 'E5', 'C5', 'F4', 'A4', 'C5', 'A4', 'G4', 'B4', 'D5', 'B4'];
    if (sec.amp > 0.05) {
      for (let t = sec.start, k = 0; t < sec.end - 0.01; t += beat * 0.5, k++) {
        addTone(b, sr, t, beat * 0.42, n(mel[k % mel.length]), sec.amp * 0.85);
      }
    }
    // drums
    const startBeat = Math.ceil(sec.start / beat - 1e-9);
    const endBeat = Math.floor(sec.end / beat + 1e-9);
    for (let bi = startBeat; bi < endBeat; bi++) {
      const t = bi * beat;
      if (sec.kick > 0) {
        if (bi % 4 === 0 || bi % 4 === 2) addKick(b, sr, t, sec.kick, rng);
        if (bi % 8 === 7 || bi % 8 === 3) addKick(b, sr, t, sec.kick * 0.55, rng);
      }
      if (sec.snare > 0 && (bi % 4 === 1 || bi % 4 === 3)) addSnare(b, sr, t, sec.snare, rng);
      if (sec.hat > 0) { addHat(b, sr, t, sec.hat, rng); addHat(b, sr, t + beat * 0.5, sec.hat * 0.7, rng); }
    }
  }
  return makeBuffer(master(b, 0.82), sr);
}

// ---------- invariant checks ----------
function checkFiniteDeep(obj, pathStr = 'result') {
  if (typeof obj === 'number') {
    assert.ok(Number.isFinite(obj), `${pathStr} must be finite, got ${obj}`);
  } else if (Array.isArray(obj)) {
    obj.forEach((v, i) => checkFiniteDeep(v, `${pathStr}[${i}]`));
  } else if (obj && typeof obj === 'object') {
    for (const k of Object.keys(obj)) checkFiniteDeep(obj[k], `${pathStr}.${k}`);
  }
}

function validateResult(res, { silent = false } = {}) {
  const keys = ['duration', 'sampleRate', 'channels', 'bpm', 'bpmConfidence', 'beatOffset', 'beats',
    'key', 'keyRoot', 'keyMode', 'keyConfidence', 'keyCamelot', 'energy', 'loudnessDb', 'peakDb',
    'dynamicRangeDb', 'mood', 'moodNote', 'peaks', 'energyCurve', 'sections', 'stats'];
  for (const k of keys) assert.ok(k in res, `missing key ${k}`);
  checkFiniteDeep(res);

  assert.ok(Number.isFinite(res.duration) && res.duration >= 0);
  assert.ok(res.sampleRate > 0);
  assert.ok(Number.isInteger(res.channels) && res.channels >= 1);
  assert.ok(res.bpm >= 50 && res.bpm <= 200, `bpm out of range: ${res.bpm}`);
  assert.ok(res.bpmConfidence >= 0 && res.bpmConfidence <= 1);
  assert.ok(res.beatOffset >= 0 && res.beatOffset <= 60 / res.bpm + 1e-9, `beatOffset ${res.beatOffset}`);

  // beats increasing, in range, spaced by beat period
  assert.ok(Array.isArray(res.beats));
  const period = 60 / res.bpm;
  for (let i = 0; i < res.beats.length; i++) {
    assert.ok(res.beats[i] >= 0 && res.beats[i] <= res.duration + 1e-6);
    if (i > 0) assert.ok(Math.abs((res.beats[i] - res.beats[i - 1]) - period) < 0.01, 'beat spacing');
  }

  // key
  assert.ok(/^[A-G]#? (Major|Minor)$/.test(res.key), `bad key string: ${res.key}`);
  assert.strictEqual(res.key, `${NOTE_NAMES[res.keyRoot]} ${res.keyMode}`);
  assert.ok(Number.isInteger(res.keyRoot) && res.keyRoot >= 0 && res.keyRoot <= 11);
  assert.ok(res.keyMode === 'Major' || res.keyMode === 'Minor');
  assert.ok(res.keyConfidence >= 0 && res.keyConfidence <= 1);
  assert.ok(/^(?:[1-9]|1[0-2])[AB]$/.test(res.keyCamelot), `bad camelot ${res.keyCamelot}`);

  assert.ok(res.energy >= 0 && res.energy <= 100);
  assert.ok(res.loudnessDb <= 6 && res.loudnessDb >= -60);
  assert.ok(res.peakDb <= 12 && res.peakDb >= -60);
  assert.ok(res.dynamicRangeDb >= 0 && res.dynamicRangeDb <= 40);
  assert.ok(MOODS.includes(res.mood), `bad mood ${res.mood}`);
  assert.ok(typeof res.moodNote === 'string' && res.moodNote.length > 0);

  // peaks
  assert.strictEqual(res.peaks.length, 180);
  let pmax = 0;
  for (const p of res.peaks) { assert.ok(p >= 0 && p <= 1); if (p > pmax) pmax = p; }
  if (!silent) assert.ok(Math.abs(pmax - 1) < 1e-9, `peaks max should normalize to 1, got ${pmax}`);
  else assert.strictEqual(pmax, 0);

  // energy curve
  if (res.duration > 0) {
    assert.ok(res.energyCurve.length >= 80 && res.energyCurve.length <= 200, `curve len ${res.energyCurve.length}`);
  } else {
    assert.strictEqual(res.energyCurve.length, 0);
  }
  let prevT = -Infinity;
  for (const pt of res.energyCurve) {
    assert.ok(pt.t > prevT, 'curve t must be strictly increasing');
    assert.ok(pt.t >= 0 && pt.t <= res.duration + 1e-9);
    for (const k of ['v', 'bass', 'mid', 'high']) assert.ok(pt[k] >= 0 && pt[k] <= 1.0000001, `${k} norange`);
    prevT = pt.t;
  }
  if (silent) {
    for (const pt of res.energyCurve) assert.deepStrictEqual(pt, { t: pt.t, v: 0, bass: 0, mid: 0, high: 0 });
  }

  // sections
  assert.ok(Array.isArray(res.sections));
  if (res.duration === 0) {
    assert.strictEqual(res.sections.length, 0);
    assert.ok(res.stats && typeof res.stats === 'object');
    return;
  }
  assert.ok(res.sections.length >= 1);
  assert.ok(Math.abs(res.sections[0].start) < 1e-9, 'sections must start at 0');
  assert.ok(Math.abs(res.sections[res.sections.length - 1].end - res.duration) < 1e-6, 'sections must end at duration');
  for (let i = 0; i < res.sections.length; i++) {
    const s = res.sections[i];
    assert.ok(SECTION_LABELS.includes(s.label), `bad label ${s.label}`);
    assert.ok(s.end > s.start, 'section must be nonempty');
    assert.ok(s.energy >= 0 && s.energy <= 100);
    if (i > 0) assert.ok(Math.abs(s.start - res.sections[i - 1].end) < 1e-9, 'sections must be contiguous');
  }
  if (res.duration >= 20 && res.energy > 0) {
    assert.ok(res.sections.length >= 4 && res.sections.length <= 9, `expected 4-9 sections, got ${res.sections.length}`);
  }
  if (res.duration <= 8 && res.duration > 0) {
    assert.ok(res.sections.length <= 3, `<=8s should have <=3 sections, got ${res.sections.length}`);
  }
  assert.ok(res.stats && typeof res.stats === 'object');
  for (const k of ['zeroCrossingRate', 'spectralCentroid', 'onsetDensity', 'avgRms']) {
    assert.ok(Number.isFinite(res.stats[k]), `stats.${k} finite`);
  }
}

function logResult(label, res, ms) {
  const secs = res.sections.map((s) => `${s.label}(${s.start.toFixed(0)}-${s.end.toFixed(0)})`).join(' ');
  console.log(
    `${label.padEnd(22)} bpm=${String(res.bpm).padStart(5)} conf=${res.bpmConfidence.toFixed(2)} ` +
    `key=${res.key.padEnd(8)} kconf=${res.keyConfidence.toFixed(2)} energy=${res.energy.toFixed(1).padStart(5)} ` +
    `mood=${res.mood.padEnd(10)} dyn=${res.dynamicRangeDb.toFixed(1)} ` +
    `[db=${res.loudnessDb.toFixed(0)} cent=${res.stats.spectralCentroid} od=${res.stats.onsetDensity.toFixed(2)} rms=${res.stats.avgRms.toFixed(3)}] ` +
    `sections=${res.sections.length} [${secs}]` +
    (ms != null ? ` ${ms.toFixed(1)}ms` : '')
  );
}

// ===========================================================================
// Tests
// ===========================================================================
console.log('Sargam audio analysis tests\n');

// --- a) 100 BPM C major ---
{
  const buf = trackCMajor100();
  const t0 = performance.now();
  const res = analyzeBuffer(buf);
  const ms = performance.now() - t0;
  logResult('a) C major 100bpm', res, ms);
  validateResult(res);
  assert.ok(Math.abs(res.bpm - 100) <= 1.5, `expected BPM 100±1.5, got ${res.bpm}`);
  assert.ok(res.bpmConfidence > 0.4, `expected decent bpm confidence, got ${res.bpmConfidence}`);
  assert.strictEqual(res.key, 'C Major', `expected C Major, got ${res.key}`);
  assert.ok(res.keyConfidence > 0.2, `expected key confidence, got ${res.keyConfidence}`);
  assert.strictEqual(res.keyCamelot, '8B');
  assert.strictEqual(res.channels, 1);
  assert.strictEqual(res.sampleRate, SR);
  assert.ok(Math.abs(res.duration - 10) < 1e-6);
  assert.ok(res.beats.length >= 15 && res.beats.length <= 18, `beat count ${res.beats.length}`);
  assert.ok(res.energy > 10 && res.energy <= 100);
  assert.ok(res.loudnessDb < 0 && res.loudnessDb >= -60);
  assert.ok(res.peakDb >= res.loudnessDb);
  console.log('   PASS a');
}

// --- b) 120 BPM A minor ---
{
  const buf = trackAMinor120();
  const t0 = performance.now();
  const res = analyzeBuffer(buf);
  const ms = performance.now() - t0;
  logResult('b) A minor 120bpm', res, ms);
  validateResult(res);
  assert.ok(Math.abs(res.bpm - 120) <= 2, `expected BPM 120±2, got ${res.bpm}`);
  assert.strictEqual(res.key, 'A Minor', `expected A Minor, got ${res.key}`);
  assert.strictEqual(res.keyCamelot, '8A');
  assert.strictEqual(res.keyRoot, 9);
  assert.strictEqual(res.keyMode, 'Minor');
  assert.ok(res.beats.length >= 22 && res.beats.length <= 26, `beat count ${res.beats.length}`);
  console.log('   PASS b');

  // Am-F-C-G progression (may legitimately be C major or A minor depending on weighting)
  const dur = 12, sr = SR, p = monoBuffer(dur, sr), rng = makeRng(22);
  const prog = [['A3', 'C4', 'E4'], ['F3', 'A3', 'C4'], ['C3', 'E3', 'G3'], ['G3', 'B3', 'D4']];
  for (let k = 0; k < 8; k++) {
    const ch = prog[k % 4];
    addPad(p, sr, k * 1.5, 1.5, ch.map(n), 0.16);
    addTone(p, sr, k * 1.5, 1.4, n(ch[0]) / 2, 0.12);
    const t0b = k * 1.5;
    // 3 beats per chord at 120 BPM
    for (let j = 0; j < 3; j++) {
      addKick(p, sr, t0b + j * 0.5, 0.65, rng);
      addHat(p, sr, t0b + j * 0.5 + 0.25, 0.1, rng);
    }
  }
  const pr = analyzeBuffer(makeBuffer(master(p), sr));
  logResult('b2) Am-F-C-G 120', pr, null);
  validateResult(pr);
  assert.ok(Math.abs(pr.bpm - 120) <= 2, `progression BPM expected 120±2, got ${pr.bpm}`);
  assert.ok(pr.key === 'A Minor' || pr.key === 'C Major', `progression key should be relative pair, got ${pr.key}`);
  console.log('   PASS b2');
}

// --- c) 96 BPM D minor ---
{
  const buf = trackDMinor96();
  const t0 = performance.now();
  const res = analyzeBuffer(buf);
  const ms = performance.now() - t0;
  logResult('c) D minor 96bpm', res, ms);
  validateResult(res);
  assert.ok(Math.abs(res.bpm - 96) <= 1.5, `expected BPM ~96, got ${res.bpm}`);
  assert.strictEqual(res.key, 'D Minor', `expected D Minor, got ${res.key}`);
  assert.strictEqual(res.keyCamelot, '7A');
  assert.strictEqual(res.keyRoot, 2);
  assert.strictEqual(res.keyMode, 'Minor');
  console.log('   PASS c');
}

// --- d) G major ---
{
  const buf = trackGMajor();
  const t0 = performance.now();
  const res = analyzeBuffer(buf);
  const ms = performance.now() - t0;
  logResult('d) G major 92bpm', res, ms);
  validateResult(res);
  assert.strictEqual(res.key, 'G Major', `expected G Major, got ${res.key}`);
  assert.ok(Math.abs(res.bpm - 92) <= 2, `expected BPM ~92, got ${res.bpm}`);
  assert.strictEqual(res.keyCamelot, '9B');
  console.log('   PASS d');
}

// --- e) Invariants on all synthetic fixtures ---
{
  const fixtures = [
    ['a', trackCMajor100()], ['b', trackAMinor120()], ['c', trackDMinor96()],
    ['d', trackGMajor()], ['ambient', trackAmbient()], ['dynamic', trackDynamicForm()],
  ];
  for (const [name, buf] of fixtures) {
    const r = analyzeBuffer(buf);
    validateResult(r, { silent: false });
    if (name === 'dynamic') {
      const s = r.sections;
      logResult('e) dynamic form', r, null);
      assert.ok(s.length >= 4 && s.length <= 9, `dynamic sections ${s.length}`);
      for (let i = 0; i < s.length; i++) {
        const d = s[i].end - s[i].start;
        assert.ok(d >= 5.99, `dynamic section too short: ${d.toFixed(2)}s`);
      }
      const labels = s.map((x) => x.label);
      assert.ok(labels.includes('Chorus'), `dynamic should include Chorus: ${labels}`);
      assert.ok(labels.includes('Intro'), `dynamic should include Intro: ${labels}`);
      assert.ok(labels.includes('Outro'), `dynamic should include Outro: ${labels}`);
      const chor = s.filter((x) => x.label === 'Chorus');
      const nonChor = s.filter((x) => x.label !== 'Chorus');
      const minChor = Math.min(...chor.map((x) => x.energy));
      const maxNon = Math.max(...nonChor.map((x) => x.energy));
      assert.ok(minChor > maxNon, `choruses (${minChor}) should be highest-energy vs (${maxNon})`);
    }
    if (name === 'ambient') {
      logResult('e) ambient', r, null);
      assert.ok(r.bpm >= 85 && r.bpm <= 115, `ambient bpm should hover 90-110, got ${r.bpm}`);
      assert.ok(r.bpmConfidence < 0.5, `ambient bpm confidence should be low, got ${r.bpmConfidence}`);
    }
    // JSON-safe
    const clone = JSON.parse(JSON.stringify(r));
    assert.deepStrictEqual(clone, r, `${name} result must be JSON-safe (no undefined/NaN)`);
  }
  console.log('   PASS e');
}

// --- f) Stereo with different L/R channels ---
{
  const dur = 10, sr = SR;
  const L = monoBuffer(dur, sr), R = monoBuffer(dur, sr), rngL = makeRng(11), rngR = makeRng(12);
  // Left: C major arpeggio + kicks. Right: A minor arpeggio (different content) + softer snare.
  const lmel = ['C4', 'E4', 'G4', 'C5', 'G4', 'E4', 'C4', 'G4'];
  const rmel = ['A3', 'C4', 'E4', 'A4', 'E4', 'C4', 'A3', 'E4'];
  addPad(L, sr, 0, dur, [n('C3'), n('E3'), n('G3')], 0.10);
  addPad(R, sr, 0, dur, [n('A2'), n('E3'), n('C4')], 0.08);
  for (let k = 0; k < 16; k++) {
    addTone(L, sr, k * 0.6, 0.5, n(lmel[k % lmel.length]), k % 3 === 0 ? 0.10 : 0.21);
    addTone(R, sr, k * 0.6, 0.5, n(rmel[k % rmel.length]), 0.13);
  }
  for (let t = 0; t < dur; t += 0.6) { addKick(L, sr, t, 0.75, rngL); addSnare(R, sr, t + 0.3, 0.2, rngR); }
  // Hard-pan a transient in right only near 4.0s
  addKick(R, sr, 4.03, 0.9, rngR);
  const buf = makeBuffer([master(L), master(R)], sr);
  const res = analyzeBuffer(buf);
  logResult('f) stereo L/R', res, null);
  validateResult(res);
  assert.strictEqual(res.channels, 2);
  assert.ok(Math.abs(res.duration - dur) < 1e-6);
  assert.ok(Math.abs(res.bpm - 100) <= 2, `stereo bpm ~100, got ${res.bpm}`);
  assert.ok(res.peaks.some((p) => p > 0.2));
  // analyzePCM helper works with plain arrays / Float32Array channel lists.
  const pcm = analyzePCM([L, R], sr);
  validateResult(pcm);
  assert.strictEqual(pcm.channels, 2);
  assert.strictEqual(pcm.key, res.key);
  const pcmMono = analyzePCM(L, sr);
  assert.strictEqual(pcmMono.channels, 1);
  validateResult(pcmMono);
  console.log('   PASS f');
}

// --- g) Edge cases ---
{
  // Exact 5 s silence.
  const sil = analyzeBuffer(makeBuffer(new Float32Array(5 * SR)));
  logResult('g) silence 5s', sil, null);
  validateResult(sil, { silent: true });
  assert.strictEqual(sil.energy, 0);
  assert.strictEqual(sil.loudnessDb, -60);
  assert.strictEqual(sil.peakDb, -60);
  assert.strictEqual(sil.bpm, 90);
  assert.strictEqual(sil.bpmConfidence, 0);
  assert.strictEqual(sil.key, 'C Major');
  assert.strictEqual(sil.keyConfidence, 0);
  assert.deepStrictEqual(sil.sections, [{ label: 'Verse', start: 0, end: 5, energy: 0 }]);
  assert.ok(sil.peaks.every((p) => p === 0));
  assert.ok(sil.energyCurve.every((p) => p.v === 0 && p.bass === 0 && p.mid === 0 && p.high === 0));
  assert.deepStrictEqual(sil.beats, []);

  // 0.2 s buffer with a tiny tone must not throw.
  const tiny = monoBuffer(0.2, SR), rngT = makeRng(9);
  addTone(tiny, SR, 0.01, 0.18, 220, 0.5);
  for (let i = 0; i < tiny.length; i++) tiny[i] += rngT() * 0.01;
  const tr = analyzeBuffer(makeBuffer(tiny));
  logResult('g) tiny 0.2s', tr, null);
  validateResult(tr, { silent: false });
  assert.ok(Math.abs(tr.duration - 0.2) < 1e-6);

  // 0.2 s silence.
  const ts = analyzeBuffer(makeBuffer(new Float32Array(Math.round(0.2 * SR))));
  validateResult(ts, { silent: true });
  assert.strictEqual(ts.energy, 0);
  assert.strictEqual(ts.bpmConfidence, 0);

  // Odd inputs: null, undefined, {}, broken getChannelData, NaN samples, 8 kHz, 48 kHz.
  for (const odd of [null, undefined, {}, 42, 'nope', { sampleRate: 44100 }, { sampleRate: NaN, numberOfChannels: 0, getChannelData() { throw new Error('boom'); } }]) {
    const r = analyzeBuffer(odd);
    validateResult(r, { silent: true });
    assert.strictEqual(r.energy, 0);
  }
  const bad = new Float32Array(4096);
  bad[10] = NaN; bad[20] = Infinity; bad[30] = -Infinity; bad[40] = 0.25;
  const br = analyzeBuffer({ sampleRate: 44100, numberOfChannels: 1, length: bad.length, getChannelData: () => bad });
  validateResult(br);
  assert.ok(Number.isFinite(br.peakDb));

  // 8 kHz and 48 kHz tiny-to-short buffers
  for (const sr of [8000, 48000]) {
    const b2 = monoBuffer(3.2, sr), rg = makeRng(31);
    for (let t = 0; t < 3.0; t += 0.5) addKick(b2, sr, t, 0.8, rg);
    addTone(b2, sr, 0, 3.2, 261.63, 0.15);
    const r2 = analyzeBuffer(makeBuffer(master(b2), sr));
    validateResult(r2);
    assert.strictEqual(r2.sampleRate, sr);
  }

  // maxAnalyzeSeconds option should be accepted without changing duration.
  const capped = analyzeBuffer(trackCMajor100(), { maxAnalyzeSeconds: 4 });
  validateResult(capped);
  assert.ok(Math.abs(capped.duration - 10) < 1e-6);

  // Empty channels array / zero-length.
  const empty = analyzeBuffer(makeBuffer([new Float32Array(0)]));
  validateResult(empty, { silent: true });
  console.log('   PASS g');
}

// --- h) Performance ---
{
  function buildPerfTrack(seconds, sr, withPad) {
    const b = monoBuffer(seconds, sr), rng = makeRng(77);
    const beat = 60 / 124;
    if (withPad) addPad(b, sr, 0, seconds, [n('D3'), n('A3'), n('F4')], 0.07);
    for (let t = 0; t < seconds; t += beat) addKick(b, sr, t, 0.7, rng);
    for (let t = beat * 0.5; t < seconds; t += beat) addHat(b, sr, t, 0.1, rng);
    return makeBuffer(b, sr);
  }
  // Warm up JIT/caches.
  analyzeBuffer(makeBuffer(trackCMajor100().getChannelData(0).slice(0, SR * 2)));

  const sixty = buildPerfTrack(60, 44100, true);
  const t0 = performance.now();
  const r60 = analyzeBuffer(sixty);
  const ms60 = performance.now() - t0;
  logResult('h) perf 60s mono', r60, ms60);
  validateResult(r60);
  assert.ok(ms60 < 2500, `60s analysis too slow: ${ms60.toFixed(1)}ms`);

  // 70 s stereo 44.1 kHz (the stated demo budget is ~0.6 s; allow 1500 ms in CI).
  const L70 = buildPerfTrack(70, 44100, true), R70 = buildPerfTrack(70, 44100, false);
  const st70 = makeBuffer([L70.getChannelData(0), R70.getChannelData(0)], 44100);
  const t1 = performance.now();
  const r70 = analyzeBuffer(st70);
  const ms70 = performance.now() - t1;
  logResult('h) perf 70s stereo', r70, ms70);
  validateResult(r70);
  assert.ok(ms70 < 1500, `70s stereo analysis too slow: ${ms70.toFixed(1)}ms`);

  // 4-minute stereo 44.1 kHz (stated budget ~2.5 s on a normal laptop).
  const L240 = buildPerfTrack(240, 44100, true), R240 = buildPerfTrack(240, 44100, true);
  const st240 = makeBuffer([L240.getChannelData(0), R240.getChannelData(0)], 44100);
  const t2 = performance.now();
  const r240 = analyzeBuffer(st240);
  const ms240 = performance.now() - t2;
  logResult('h) perf 4min stereo', r240, ms240);
  validateResult(r240);
  assert.ok(ms240 < 2500, `4-minute analysis too slow: ${ms240.toFixed(1)}ms`);
  console.log(`   PASS h (60s mono ${ms60.toFixed(0)}ms, 70s stereo ${ms70.toFixed(0)}ms, 4min stereo ${ms240.toFixed(0)}ms)`);
}

console.log('\nAll audio-analysis tests passed.');
