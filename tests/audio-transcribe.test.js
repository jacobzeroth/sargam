'use strict';

/**
 * Sargam on-device transcription tests (dependency-free, no network).
 * Run: node tests/audio-transcribe.test.js
 * Covers the pure pipeline: language mapping/hints, chunk planning,
 * Whisper chunk normalisation, core-word selection, line grouping and the
 * Enhanced-LRC round-trip through SargamWords (the exact 1:1 word mapping
 * the player + film renderer require before word-by-word highlighting).
 */
const assert = require('assert');
const IT = require('../src/language-engine.js'); // sets global.SargamLang
const WT = require('../src/word-timing.js');
const TR = require('../src/audio-transcribe.js');

const tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }
function approx(actual, expected, msg) {
  assert.ok(Math.abs(actual - expected) <= 1e-6, (msg || 'approx') + ': expected ' + expected + ', got ' + actual);
}

/* ------------------------------------------------------------------ *
 *  Constants + language mapping
 * ------------------------------------------------------------------ */
test('constants: pinned Transformers.js + Whisper models', () => {
  assert.strictEqual(TR.TRANSFORMERS_VERSION, '3.7.6');
  assert.ok(TR.CDN_URL.endsWith('@3.7.6'));
  assert.strictEqual(TR.MODELS.base, 'Xenova/whisper-base');
  assert.strictEqual(TR.MODELS.tiny, 'Xenova/whisper-tiny');
  assert.strictEqual(TR.SAMPLE_RATE, 16000);
  assert.ok(TR.WHISPER_LANGS.includes('ta') && TR.WHISPER_LANGS.includes('ur'));
  assert.ok(!TR.WHISPER_LANGS.includes('pnb'), 'pnb is not a Whisper code');
  assert.ok(!TR.WHISPER_LANGS.includes('or'), 'or is not a Whisper code');
});

test('mapLanguage: region subtags, aliases, names, unsupported', () => {
  assert.deepStrictEqual(
    (({ code, supported, mapped }) => ({ code, supported, mapped }))(TR.mapLanguage('ta-IN')),
    { code: 'ta', supported: true, mapped: false });
  assert.strictEqual(TR.mapLanguage('en-US').code, 'en');
  assert.strictEqual(TR.mapLanguage('hi').code, 'hi');
  const pnb = TR.mapLanguage('pnb');
  assert.strictEqual(pnb.code, 'ur'); assert.strictEqual(pnb.mapped, true); assert.strictEqual(pnb.supported, true);
  const or = TR.mapLanguage('or');
  assert.strictEqual(or.code, null); assert.strictEqual(or.supported, false);
  assert.strictEqual(TR.mapLanguage('yue').code, 'zh');
  assert.strictEqual(TR.mapLanguage('Tamil').code, 'ta');
  assert.strictEqual(TR.mapLanguage('english').code, 'en');
  assert.strictEqual(TR.mapLanguage('xx').code, null);
  assert.strictEqual(TR.mapLanguage('').code, null);
  assert.strictEqual(TR.mapLanguage(null).code, null);
});

/* ------------------------------------------------------------------ *
 *  languageHint resolution order
 * ------------------------------------------------------------------ */
test('languageHint: explicit override wins; unsupported explicit stops', () => {
  const track = { transcribeLang: 'hi', langOverride: 'ur', langInfo: { code: 'bn', confidence: 0.9 } };
  assert.strictEqual(TR.languageHint(track, 'ta').code, 'ta');
  assert.strictEqual(TR.languageHint(track, 'ta').source, 'override');
  assert.strictEqual(TR.languageHint(track).code, 'hi');
  assert.strictEqual(TR.languageHint(track).source, 'track');
  const noTrack = { langOverride: 'ur', langInfo: { code: 'bn', confidence: 0.9 } };
  assert.strictEqual(TR.languageHint(noTrack).code, 'ur');
  const bad = TR.languageHint({ transcribeLang: 'or', langInfo: { code: 'ta', confidence: 0.9 } });
  assert.strictEqual(bad.code, null); assert.strictEqual(bad.needsLanguage, true);
});

test('languageHint: fresh upload default en/conf 0 never forces English', () => {
  const fresh = { title: 'Some Song', artist: 'Someone', lang: 'en', langInfo: { code: 'en', confidence: 0 } };
  const hint = TR.languageHint(fresh);
  assert.strictEqual(hint.code, null);
  assert.strictEqual(hint.needsLanguage, true);
});

test('languageHint: confident metadata guesses accepted, weak en rejected', () => {
  const taGuess = { transcribeAutoLang: { code: 'ta', confidence: 0.8, method: 'script' } };
  const h1 = TR.languageHint(taGuess);
  assert.strictEqual(h1.code, 'ta'); assert.strictEqual(h1.source, 'guess');
  const weakEn = { transcribeAutoLang: { code: 'en', confidence: 0.62, method: 'fallback' } };
  assert.strictEqual(TR.languageHint(weakEn).code, null);
  const strongEn = { transcribeAutoLang: { code: 'en', confidence: 0.95, method: 'lexical' } };
  assert.strictEqual(TR.languageHint(strongEn).code, 'en');
  const lowTa = { transcribeAutoLang: { code: 'ta', confidence: 0.4, method: 'script' } };
  assert.strictEqual(TR.languageHint(lowTa).code, null);
});

test('languageHint: langInfo needs confidence >= 0.5; computed Tamil title guess', () => {
  const li = { langInfo: { code: 'hi', confidence: 0.9 } };
  assert.strictEqual(TR.languageHint(li).code, 'hi');
  assert.strictEqual(TR.languageHint(li).source, 'langInfo');
  const low = { langInfo: { code: 'hi', confidence: 0.3 } };
  assert.strictEqual(TR.languageHint(low).code, null);
  const nativeTitle = { title: 'தமிழ் பாடல்', artist: '', langInfo: { code: 'en', confidence: 0 } };
  const computed = TR.languageHint(nativeTitle);
  assert.strictEqual(computed.code, 'ta');
  assert.ok(computed.source === 'computed-guess' || computed.source === 'guess');
});

/* ------------------------------------------------------------------ *
 *  Chunk planning + core selection
 * ------------------------------------------------------------------ */
test('planChunks: single window for short audio', () => {
  const one = TR.planChunks(12);
  assert.strictEqual(one.length, 1);
  assert.strictEqual(one[0].coreStart, 0); assert.strictEqual(one[0].coreEnd, 12); assert.strictEqual(one[0].isLast, true);
  assert.strictEqual(TR.planChunks(30).length, 1);
  assert.deepStrictEqual(TR.planChunks(0), []);
  assert.deepStrictEqual(TR.planChunks(-5), []);
});

test('planChunks: 65s windows step 20s with seamless cores', () => {
  const plans = TR.planChunks(65);
  assert.strictEqual(plans.length, 3);
  assert.deepStrictEqual(plans.map((p) => p.start), [0, 20, 40]);
  assert.deepStrictEqual(plans.map((p) => p.end), [30, 50, 65]);
  assert.deepStrictEqual(plans.map((p) => p.coreStart), [0, 25, 45]);
  assert.deepStrictEqual(plans.map((p) => p.coreEnd), [25, 45, 65]);
  const p31 = TR.planChunks(31);
  assert.strictEqual(p31.length, 2);
  assert.strictEqual(p31[1].coreStart, 25); assert.strictEqual(p31[1].coreEnd, 31);
});

test('selectCoreWords: hard partition at expand=0; expanded core overlaps by design', () => {
  const plans = TR.planChunks(65);
  const words = [
    { text: 'a', start: 0, end: 0.4 }, { text: 'b', start: 24.9, end: 25.2 },
    { text: 'c', start: 25, end: 25.4 }, { text: 'd', start: 44.9, end: 45.2 },
    { text: 'e', start: 45, end: 45.4 }, { text: 'f', start: 64.9, end: 65 }
  ];
  assert.deepStrictEqual(TR.selectCoreWords(words, plans[0], 0).map((w) => w.text), ['a', 'b']);
  assert.deepStrictEqual(TR.selectCoreWords(words, plans[1], 0).map((w) => w.text), ['c', 'd']);
  assert.deepStrictEqual(TR.selectCoreWords(words, plans[2], 0).map((w) => w.text), ['e', 'f']);
  // Default expanded core (±0.6s) keeps boundary words from both windows;
  // mergeWords clustering removes the resulting cross-chunk copies.
  assert.deepStrictEqual(TR.selectCoreWords(words, plans[0]).map((w) => w.text), ['a', 'b', 'c']);
  assert.deepStrictEqual(TR.selectCoreWords(words, plans[1]).map((w) => w.text), ['b', 'c', 'd', 'e']);
  assert.deepStrictEqual(TR.selectCoreWords(words, plans[2]).map((w) => w.text), ['d', 'e', 'f']);
});

/* ------------------------------------------------------------------ *
 *  Word chunk normalisation
 * ------------------------------------------------------------------ */
test('normalizeWordChunks: leading-space words, punctuation kept, junk dropped', () => {
  const words = TR.normalizeWordChunks([
    { text: ' Hello', timestamp: [0.5, 0.9] },
    { text: ' world.', timestamp: [1.0, 1.6] },
    { text: '[BLANK_AUDIO]', timestamp: [1.7, 2.0] },
    { text: ' ♪', timestamp: [2.1, 2.3] },
    { text: ' ...', timestamp: [2.4, 2.5] },
    { text: '', timestamp: [2.6, 2.7] }
  ]);
  assert.deepStrictEqual(words.map((w) => w.text), ['Hello', 'world.']);
  approx(words[0].start, 0.5); approx(words[1].end, 1.6);
  assert.strictEqual(TR.chunksToWords, TR.normalizeWordChunks);
});

test('normalizeWordChunks: no sub-word gluing (upstream collates) + multi-token split + null end', () => {
  const frags = TR.normalizeWordChunks([
    { text: 'Hel', timestamp: [1.0, 1.3] },
    { text: 'lo', timestamp: [1.3, 1.6] }
  ]);
  // Word-mode output is collated upstream; fragments stay separate tokens here.
  // (Gluing would merge segment-initial words and whole CJK phrases.)
  assert.deepStrictEqual(frags.map((w) => w.text), ['Hel', 'lo']);
  const split = TR.normalizeWordChunks([{ text: 'one two three', timestamp: [2, 5] }]);
  assert.deepStrictEqual(split.map((w) => w.text), ['one', 'two', 'three']);
  assert.ok(split[0].start >= 2 && split[2].end <= 5 && split[0].end <= split[1].start + 1e-9);
  const nullEnd = TR.normalizeWordChunks([{ text: ' word', timestamp: [3, null] }]);
  assert.strictEqual(nullEnd.length, 1);
  assert.ok(nullEnd[0].end > nullEnd[0].start);
});

test('normalizeWordChunks: native-script tokens survive intact', () => {
  const words = TR.normalizeWordChunks([
    { text: ' வானம்', timestamp: [0.2, 0.8] },
    { text: ' नीला', timestamp: [0.9, 1.4] },
    { text: ' محبت', timestamp: [1.5, 2.0] }
  ]);
  assert.deepStrictEqual(words.map((w) => w.text), ['வானம்', 'नीला', 'محبت']);
});

/* ------------------------------------------------------------------ *
 *  Merge + grouping + Enhanced LRC round-trip
 * ------------------------------------------------------------------ */
test('mergeWords: sorts, dedupes overlap copies, clamps overlapping ends', () => {
  const merged = TR.mergeWords([
    { text: 'b', start: 1.0, end: 1.5 },
    { text: 'a', start: 0.2, end: 1.2 },
    { text: 'a', start: 0.21, end: 1.1 },
    { text: 'c', start: 1.4, end: 2.0 }
  ]);
  assert.deepStrictEqual(merged.map((w) => w.text), ['a', 'b', 'c']);
  approx(merged[0].end, 1.0); // clamped to next start so highlight moves on
  approx(merged[1].end, 1.4);
});

test('groupWordsIntoLines: pause, sentence and length breaks', () => {
  const words = [
    { text: 'Hello', start: 0, end: 0.5 }, { text: 'world.', start: 0.6, end: 1.1 },
    { text: 'Again', start: 1.2, end: 1.6 }, { text: 'now', start: 1.7, end: 2.0 },
    { text: 'After', start: 3.5, end: 3.9 }, { text: 'pause', start: 4.0, end: 4.5 }
  ];
  const lines = TR.groupWordsIntoLines(words);
  assert.deepStrictEqual(lines.map((l) => l.text), ['Hello world.', 'Again now', 'After pause']);
  approx(lines[0].start, 0); approx(lines[0].end, 1.1); approx(lines[2].start, 3.5);
  const many = [];
  for (let i = 0; i < 12; i++) many.push({ text: 'w' + i, start: i * 0.4, end: i * 0.4 + 0.3 });
  const split = TR.groupWordsIntoLines(many);
  assert.ok(split.length >= 2 && split[0].words.length <= 10);
});

test('Enhanced LRC round-trip: parseEnhancedLine maps 1:1 with exact times', () => {
  const words = [
    { text: 'Hello', start: 0.5, end: 0.9 }, { text: 'beautiful', start: 0.95, end: 1.5 },
    { text: 'world.', start: 1.55, end: 2.1 },
    { text: 'வானம்', start: 3.0, end: 3.6 }, { text: 'நீலம்.', start: 3.7, end: 4.3 }
  ];
  const lines = TR.groupWordsIntoLines(words, { maxGapS: 0.5 });
  const lrc = TR.linesToEnhancedLRC(lines);
  assert.ok(/^\[\d{2}:\d{2}\.\d{2}\] <\d{2}:\d{2}\.\d{2}>/.test(lrc), 'LRC shape: ' + lrc);
  const lrcLines = lrc.split('\n');
  lines.forEach((line, i) => {
    const body = lrcLines[i].replace(/^\[[^\]]+\]\s*/, '');
    const parsed = WT.parseEnhancedLine(body, line.start, line.end, 0);
    assert.ok(parsed, 'parsed line ' + i);
    assert.ok(WT.wordsMatchLine(parsed.words, line.text), 'wordsMatchLine line ' + i);
    parsed.words.forEach((w, wi) => {
      approx(w.start, line.words[wi].start, 'word ' + wi + ' start');
      // Enhanced LRC encodes start tags only: a word runs until the next
      // word starts (existing word-timing.js semantics); the trailing tag
      // closes the last word at its exact whisper end.
      const expectedEnd = wi + 1 < line.words.length ? line.words[wi + 1].start : line.words[wi].end;
      approx(w.end, expectedEnd, 'word ' + wi + ' end');
    });
  });
});

test('Enhanced LRC round-trip: Urdu (RTL) tokens stay 1:1', () => {
  const words = [
    { text: 'محبت', start: 1.0, end: 1.6 }, { text: 'کی', start: 1.7, end: 2.0 },
    { text: 'کہانی۔', start: 2.1, end: 2.8 }
  ];
  const lines = TR.groupWordsIntoLines(words);
  const lrc = TR.linesToEnhancedLRC(lines);
  const body = lrc.split('\n')[0].replace(/^\[[^\]]+\]\s*/, '');
  const parsed = WT.parseEnhancedLine(body, lines[0].start, lines[0].end, 0);
  assert.ok(WT.wordsMatchLine(parsed.words, lines[0].text));
});

/* ------------------------------------------------------------------ *
 *  Resampling, buffer mixing, plain-text fallback
 * ------------------------------------------------------------------ */
test('resampleLinear: 8k -> 16k doubles samples with interpolation', () => {
  const out = TR.resampleLinear(Float32Array.from([0, 1, 2, 3]), 8000, 16000);
  assert.strictEqual(out.length, 7);
  const expected = [0, 0.5, 1, 1.5, 2, 2.5, 3];
  out.forEach((v, i) => approx(v, expected[i], 'sample ' + i));
  assert.strictEqual(TR.resampleLinear(Float32Array.from([1, 2]), 16000, 16000).length, 2);
});

test('bufferToMono16k: stereo mixdown at 16k and resample from 8k', () => {
  const fakeStereo = {
    numberOfChannels: 2, sampleRate: 16000, length: 3,
    getChannelData(c) { return c === 0 ? Float32Array.from([1, 0, -1]) : Float32Array.from([0, 1, -1]); }
  };
  const mono = TR.bufferToMono16k(fakeStereo);
  assert.deepStrictEqual(Array.from(mono), [0.5, 0.5, -1]);
  const fake8k = {
    numberOfChannels: 1, sampleRate: 8000, length: 3,
    getChannelData() { return Float32Array.from([0, 1, 0]); }
  };
  assert.strictEqual(TR.bufferToMono16k(fake8k).length, 5);
  assert.throws(() => TR.bufferToMono16k(null), (e) => e.kind === 'decode');
});

test('fallbackPlainLRC + wordsFromPlainText: estimated, never tagged', () => {
  const lrc = TR.fallbackPlainLRC('alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu', 30);
  assert.ok(lrc.includes('[00:') && !lrc.includes('<'), 'plain LRC has no word tags');
  const words = TR.wordsFromPlainText('alpha beta', 2, 4);
  assert.strictEqual(words.length, 2);
  approx(words[0].start, 2); approx(words[1].start, 3); approx(words[1].end, 4);
});

test('assertTranscribable: silent + too-short rejected, quiet normalised', () => {
  assert.throws(() => TR.assertTranscribable(new Float32Array(16000)), (e) => e.kind === 'no-speech');
  assert.throws(() => TR.assertTranscribable(new Float32Array(100)), (e) => e.kind === 'decode');
  const quiet = new Float32Array(16000).fill(0.1);
  const checked = TR.assertTranscribable(quiet);
  assert.ok(Math.abs(checked.samples[0] - 0.8) < 1e-6, 'quiet audio scaled to ~0.8 peak');
});

/* ------------------------------------------------------------------ *
 *  Async guards that must fail (or cancel) before any network/model load
 * ------------------------------------------------------------------ */
test('transcribeSamples: cancelled / needs-language / decode guards need no model', async () => {
  const tone = new Float32Array(16000 * 2).fill(0.1);
  await assert.rejects(
    TR.transcribeSamples(tone, { language: 'ta', isCancelled: () => true }),
    (e) => e.kind === 'cancelled');
  await assert.rejects(
    TR.transcribeSamples(tone, { language: 'or' }),
    (e) => e.kind === 'needs-language');
  await assert.rejects(
    TR.transcribeSamples(tone, {}),
    (e) => e.kind === 'needs-language');
  await assert.rejects(
    TR.transcribeSamples(new Float32Array(10), { language: 'ta' }),
    (e) => e.kind === 'decode');
  await assert.rejects(
    TR.transcribeSamples(new Float32Array(16000 * 2), { language: 'ta', isCancelled: () => true }),
    (e) => e.kind === 'cancelled');
});

test('decodeToMono16k in Node (no Web Audio) fails typed, never raw', async () => {
  await assert.rejects(
    TR.decodeToMono16k(new ArrayBuffer(16)),
    (e) => e.kind === 'unsupported');
});

test('formatError: stable kinds for raw errors', () => {
  assert.strictEqual(TR.formatError(new Error('Failed to fetch')).kind, 'offline');
  assert.strictEqual(TR.formatError(new Error('WebGPU adapter not supported')).kind, 'unsupported');
  assert.strictEqual(TR.formatError(new Error('boom')).kind, 'model');
  const typed = new Error('nope'); typed.kind = 'no-speech';
  assert.deepStrictEqual(TR.formatError(typed), { kind: 'no-speech', message: 'nope' });
});

test('language-engine sanity for hint integration (Tamil script detected)', () => {
  const det = IT.detectLanguage('தமிழ் பாடல் வரிகள்');
  assert.strictEqual(det.code, 'ta');
});

/* ------------------------------------------------------------------ *
 *  Runner
 * ------------------------------------------------------------------ */
test('chunk-boundary jitter: expanded cores keep both estimates, merge clusters them', () => {
  const plans = TR.planChunks(65);
  // Sung at 25.00s: chunk0 estimates 25.03, chunk1 estimates 24.97 (DTW jitter).
  // A hard core edge drops this word from BOTH windows; expanded cores keep both.
  const w0 = [{ text: 'boundary', start: 25.03, end: 25.4, _chunk: 0 }];
  const w1 = [{ text: 'boundary', start: 24.97, end: 25.35, _chunk: 1 }];
  assert.strictEqual(TR.selectCoreWords(w0, plans[0]).length, 1);
  assert.strictEqual(TR.selectCoreWords(w1, plans[1]).length, 1);
  assert.strictEqual(TR.selectCoreWords(w0, plans[0], 0).length, 0);
  assert.strictEqual(TR.selectCoreWords(w1, plans[1], 0).length, 0);
  const merged = TR.mergeWords([...w0, ...w1]);
  assert.strictEqual(merged.length, 1);
  approx(merged[0].start, 25.0);
});

test('mergeWords: same-chunk repeats preserved; punctuation variants clustered; equal-start keeps longer', () => {
  const reps = TR.mergeWords([
    { text: 'la', start: 1.0, end: 1.3, _chunk: 0 },
    { text: 'la', start: 1.35, end: 1.6, _chunk: 0 }
  ]);
  assert.strictEqual(reps.length, 2);
  const punct = TR.mergeWords([
    { text: 'word', start: 10.0, end: 10.4, _chunk: 0 },
    { text: 'word,', start: 10.3, end: 10.6, _chunk: 1 }
  ]);
  assert.strictEqual(punct.length, 1);
  assert.strictEqual(punct[0].text, 'word,');
  const eq = TR.mergeWords([
    { text: 'short', start: 5, end: 5.5 },
    { text: 'longerword', start: 5, end: 5.6 }
  ]);
  assert.strictEqual(eq.length, 1);
  assert.strictEqual(eq[0].text, 'longerword');
  assert.ok(!('_chunk' in eq[0]), '_chunk tag stripped from output');
});

test('normalizeWordChunks: (Music)/[Applause] junk tokens dropped per-token', () => {
  const words = TR.normalizeWordChunks([
    { text: ' (Music)', timestamp: [0.5, 0.9] },
    { text: '[Applause] hello', timestamp: [1.0, 1.8] },
    { text: ' world', timestamp: [2.0, 2.4] }
  ]);
  assert.deepStrictEqual(words.map((w) => w.text), ['hello', 'world']);
});

test('mapLanguage: prototype-safe + ISO3 + name-region', () => {
  assert.strictEqual(TR.mapLanguage('constructor').code, null);
  assert.strictEqual(TR.mapLanguage('toString').code, null);
  assert.strictEqual(TR.mapLanguage('eng').code, 'en');
  assert.strictEqual(TR.mapLanguage('tam').code, 'ta');
  assert.strictEqual(TR.mapLanguage('english-US').code, 'en');
});

test('languageHint: zero-confidence and string guesses never trusted; langInfo en needs strong evidence', () => {
  assert.strictEqual(TR.languageHint({ transcribeAutoLang: { code: 'ta' } }).code, null);
  assert.strictEqual(TR.languageHint({ transcribeAutoLang: { code: 'ta', confidence: 0 } }).code, null);
  assert.strictEqual(TR.languageHint({ transcribeAutoLang: 'en' }).code, null);
  assert.strictEqual(TR.languageHint({ langInfo: { code: 'en', confidence: 0.6, method: 'lexical' } }).code, null);
  assert.strictEqual(TR.languageHint({ langInfo: { code: 'en', confidence: 0.95, method: 'lexical' } }).code, 'en');
});

test('planChunks: oversized custom stride clamped, cores never invert', () => {
  const plans = TR.planChunks(100, { chunkLengthS: 30, strideLengthS: 20 });
  assert.ok(plans.length > 1);
  plans.forEach((p) => assert.ok(p.coreStart <= p.coreEnd, 'core inverted: ' + JSON.stringify(p)));
});

(async () => {
  let passed = 0;
  const failures = [];
  for (const t of tests) {
    try {
      await t.fn();
      passed++;
      console.log('ok   - ' + t.name);
    } catch (e) {
      failures.push(t.name);
      console.error('FAIL - ' + t.name + '\n       ' + (e && e.message ? e.message : e));
    }
  }
  console.log('\n' + passed + '/' + tests.length + ' tests passed' + (failures.length ? ' — FAILURES: ' + failures.join('; ') : ''));
  process.exit(failures.length ? 1 : 0);
})();
