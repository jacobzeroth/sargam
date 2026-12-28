'use strict';

/**
 * Sargam word-timing test suite (dependency-free, run with `node tests/word-timing.test.js`).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const WT = require('../src/word-timing.js');

const SRC_PATH = path.join(__dirname, '..', 'src', 'word-timing.js');

const tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }
function approx(actual, expected, eps, msg) {
  eps = eps === undefined ? 1e-9 : eps;
  assert.ok(Math.abs(actual - expected) <= eps, (msg || 'approx') + ': expected ' + expected + ', got ' + actual);
}
function textOf(words) { return words.map((w) => w.text).join(' '); }
function assertValidWords(words, label) {
  assert.ok(Array.isArray(words) && words.length > 0, (label || 'words') + ': non-empty');
  let prevStart = -Infinity;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    assert.strictEqual(typeof w.text, 'string', (label || '') + ' word ' + i + ' text');
    assert.ok(w.text.length > 0, (label || '') + ' word ' + i + ' non-empty');
    assert.ok(isFinite(w.start) && isFinite(w.end), (label || '') + ' word ' + i + ' finite');
    assert.ok(w.end > w.start, (label || '') + ' word ' + i + ' positive duration: ' + JSON.stringify(w));
    assert.ok(w.start >= prevStart - 1e-9, (label || '') + ' word ' + i + ' starts monotonic');
    if (i > 0) assert.ok(w.start >= words[i - 1].end - 1e-9, (label || '') + ' word ' + i + ' does not overlap previous');
    prevStart = w.start;
  }
}

/* ================================================================== *
 *  UMD / exports
 * ================================================================== */
test('UMD: Node require exposes the SargamWords API', function () {
  const keys = ['splitWords', 'cleanSpaces', 'wordsMatchLine', 'buildWordTimings', 'buildLinesWordTimings', 'parseEnhancedLine', 'activeWordIndex', 'lastSpokenIndex', 'wordWeight', 'pauseWeight', 'latinSyllables'];
  for (const k of keys) assert.strictEqual(typeof WT[k], 'function', 'missing function ' + k);
  assert.strictEqual(WT.version, '1.0.0');
});

test('UMD: browser-like VM attaches window.SargamWords (not sandbox global)', function () {
  const src = fs.readFileSync(SRC_PATH, 'utf8');
  const win = {};
  const sandbox = { window: win, console: console };
  vm.runInNewContext(src, sandbox, { filename: 'word-timing.js' });
  assert.ok(win.SargamWords, 'window.SargamWords missing');
  assert.strictEqual(typeof win.SargamWords.buildWordTimings, 'function');
  assert.strictEqual(sandbox.SargamWords, undefined);
  assert.strictEqual(win.SargamWords.splitWords('  a   b  ').join('|'), 'a|b');
});

test('UMD: no-window VM context falls back to globalThis', function () {
  const src = fs.readFileSync(SRC_PATH, 'utf8');
  const sandbox = { console: console };
  vm.runInNewContext(src, sandbox, { filename: 'word-timing.js' });
  assert.ok(sandbox.SargamWords);
  assert.strictEqual(sandbox.SargamWords.splitWords('').length, 0);
});

/* ================================================================== *
 *  cleanSpaces + splitWords
 * ================================================================== */
test('cleanSpaces: collapses whitespace and normalises NBSP/ZWSP/BOM, NFC', function () {
  assert.strictEqual(WT.cleanSpaces('  hello\u00a0\u200b  world\ufeff '), 'hello world');
  assert.strictEqual(WT.cleanSpaces('a\n\tb'), 'a b');
  assert.strictEqual(WT.cleanSpaces(null), '');
  assert.strictEqual(WT.cleanSpaces(undefined), '');
});

test('splitWords: keeps punctuation, apostrophes, hyphens and native scripts intact', function () {
  assert.deepStrictEqual(WT.splitWords('  Last bus humming, down Lantern Avenue!  '), ['Last', 'bus', 'humming,', 'down', 'Lantern', 'Avenue!']);
  assert.deepStrictEqual(WT.splitWords("Now the whole city's counting in beats"), ['Now', 'the', 'whole', "city's", 'counting', 'in', 'beats']);
  assert.deepStrictEqual(WT.splitWords('well-known fact'), ['well-known', 'fact']);
  assert.deepStrictEqual(WT.splitWords(''), []);
  assert.deepStrictEqual(WT.splitWords('   '), []);
  assert.deepStrictEqual(WT.splitWords(null), []);
});

test('splitWords: Tamil, Devanagari, Urdu (RTL), Gurmukhi tokens survive 1:1', function () {
  const ta = 'நிலவு பேசும் இரவில் நீ இல்லை...';
  const hi = 'बारिश के रंग, तुम्हारे संग';
  const ur = 'چاند کی گفتگو رات بھر';
  const pa = 'ਸੋਹਣੀ ਧਰਤੀ ਪੰਜਾਬ ਦੀ';
  for (const line of [ta, hi, ur, pa]) {
    const tokens = WT.splitWords(line);
    const text = tokens.join(' ');
    const words = tokens.map((t, i) => ({ text: t, start: i, end: i + 0.5 }));
    assert.ok(WT.wordsMatchLine(words, text), 'match: ' + line);
    assert.strictEqual(tokens.length, line.split(' ').length, 'no token lost: ' + line);
  }
  assert.deepStrictEqual(WT.splitWords(ta), ['நிலவு', 'பேசும்', 'இரவில்', 'நீ', 'இல்லை...']);
  assert.deepStrictEqual(WT.splitWords(hi), ['बारिश', 'के', 'रंग,', 'तुम्हारे', 'संग']);
  assert.deepStrictEqual(WT.splitWords(ur), ['چاند', 'کی', 'گفتگو', 'رات', 'بھر']);
  assert.deepStrictEqual(WT.splitWords(pa), ['ਸੋਹਣੀ', 'ਧਰਤੀ', 'ਪੰਜਾਬ', 'ਦੀ']);
});

/* ================================================================== *
 *  wordsMatchLine
 * ================================================================== */
test('wordsMatchLine: true only for exact 1:1 token mapping', function () {
  const words = [{ text: 'one', start: 0, end: 1 }, { text: 'two,', start: 1, end: 2 }, { text: 'three!', start: 2, end: 3 }];
  assert.strictEqual(WT.wordsMatchLine(words, 'one two, three!'), true);
  assert.strictEqual(WT.wordsMatchLine(words, '  one   two,  three!  '), true);
  assert.strictEqual(WT.wordsMatchLine(words, 'one two three'), false, 'punctuation mismatch');
  assert.strictEqual(WT.wordsMatchLine(words, 'one two,'), false, 'count mismatch');
  assert.strictEqual(WT.wordsMatchLine(words.slice(0, 2), 'one two, three!'), false);
  assert.strictEqual(WT.wordsMatchLine([{ text: 'One', start: 0, end: 1 }], 'one'), false, 'case sensitive');
  assert.strictEqual(WT.wordsMatchLine([], 'one'), false);
  assert.strictEqual(WT.wordsMatchLine(null, 'one'), false);
  assert.strictEqual(WT.wordsMatchLine([null], 'one'), false);
  assert.strictEqual(WT.wordsMatchLine([{ text: 42 }], '42'), false);
});

/* ================================================================== *
 *  weights
 * ================================================================== */
test('latinSyllables / wordWeight: plausible syllable weighting', function () {
  assert.strictEqual(WT.latinSyllables('a'), 1);
  assert.strictEqual(WT.latinSyllables('cat'), 1);
  assert.strictEqual(WT.latinSyllables('hello'), 2);
  assert.strictEqual(WT.latinSyllables('beautiful'), 3);
  assert.strictEqual(WT.latinSyllables('little'), 2, '-le keeps syllable');
  assert.strictEqual(WT.latinSyllables('table'), 2);
  assert.strictEqual(WT.latinSyllables('123'), 1);
  assert.ok(WT.wordWeight('beautiful') > WT.wordWeight('cat'));
  assert.ok(WT.wordWeight('extraordinary') <= 7);
  assert.ok(WT.wordWeight('...') < 1, 'punctuation-only is light');
  assert.ok(WT.wordWeight('இரவில்') > 0);
  assert.ok(WT.wordWeight('गीत') > 0);
  assert.ok(WT.wordWeight('گفتگو') > 0);
});

test('pauseWeight: ellipsis > sentence end > comma > dash > none', function () {
  assert.ok(WT.pauseWeight('இல்லை...') > WT.pauseWeight('இல்லை.'));
  assert.ok(WT.pauseWeight('wait...') > WT.pauseWeight('wait.'));
  assert.ok(WT.pauseWeight('wait.') > WT.pauseWeight('wait,'));
  assert.ok(WT.pauseWeight('wait,') > WT.pauseWeight('wait-'));
  assert.ok(WT.pauseWeight('wait-') > WT.pauseWeight('wait'));
  assert.strictEqual(WT.pauseWeight('wait'), 0);
  assert.strictEqual(WT.pauseWeight(''), 0);
  assert.ok(WT.pauseWeight('"wait."') > 0, 'trailing quotes ignored');
  assert.ok(WT.pauseWeight('क्या?') > 0);
  assert.ok(WT.pauseWeight('ٹھیک؟') > 0);
});

/* ================================================================== *
 *  buildWordTimings
 * ================================================================== */
test('buildWordTimings: exact 1:1 tokens inside [start,end], monotonic, no overlap', function () {
  const line = { text: 'Last bus humming down Lantern Avenue', start: 4, end: 9.5 };
  const words = WT.buildWordTimings(line);
  assert.strictEqual(textOf(words), line.text);
  assertValidWords(words, 'english line');
  assert.ok(WT.wordsMatchLine(words, line.text));
  assert.ok(words[0].start >= 4 - 1e-9);
  assert.ok(words[words.length - 1].end <= 9.5 + 1e-9);
  approx(words[0].start, 4, 1e-9);
  assert.ok(words[words.length - 1].start < 9.5);
});

test('buildWordTimings: longer words get longer slots than short words', function () {
  const words = WT.buildWordTimings({ text: 'go extraordinary sun', start: 0, end: 6 });
  const d = words.map((w) => w.end - w.start);
  assert.ok(d[1] > d[0] * 2, 'extraordinary much longer than go');
  assert.ok(d[1] > d[2], 'extraordinary longer than sun');
  // Speech fills the window minus the small end-of-line breath (capped at 0.12 s).
  approx(d[0] + d[1] + d[2], 6 - 0.12, 0.02);
  assert.ok(words[2].end <= 6 && words[2].end >= 5.8, 'last word ends near the window end');
});

test('buildWordTimings: punctuation creates a pause before the next word', function () {
  const plain = WT.buildWordTimings({ text: 'one two three four', start: 0, end: 8 });
  const punct = WT.buildWordTimings({ text: 'one two... three four', start: 0, end: 8 });
  approx(plain[2].start - plain[1].end, 0, 1e-6);
  assert.ok(punct[2].start - punct[1].end > 0.2, 'ellipsis pause');
  assert.ok(WT.lastSpokenIndex(punct, punct[1].end + 0.05) === 1, 'previous word stays spoken through pause');
  assert.strictEqual(WT.activeWordIndex(punct, punct[1].end + 0.05), -1, 'no active word during pause');
});

test('buildWordTimings: Tamil / Hindi / Urdu / Gurmukhi lines stay 1:1 and fit the window', function () {
  const samples = [
    { text: 'நிலவு பேசும் இரவில் நீ இல்லை...', start: 10, end: 15.5 },
    { text: 'बारिश के रंग, तुम्हारे संग', start: 2, end: 7.2 },
    { text: 'چاند کی گفتگو رات بھر', start: 20, end: 24.4 },
    { text: 'ਸੋਹਣੀ ਧਰਤੀ ਪੰਜਾਬ ਦੀ', start: 0, end: 4 }
  ];
  for (const s of samples) {
    const words = WT.buildWordTimings(s);
    assert.strictEqual(textOf(words), s.text, s.text);
    assert.ok(WT.wordsMatchLine(words, s.text), 'match: ' + s.text);
    assertValidWords(words, s.text);
    assert.ok(words[0].start >= s.start - 1e-9);
    assert.ok(words[words.length - 1].end <= s.end + 1e-9);
  }
});

test('buildWordTimings: invalid/zero-length windows and empty text are safe', function () {
  assert.deepStrictEqual(WT.buildWordTimings({ text: '', start: 0, end: 3 }), []);
  assert.deepStrictEqual(WT.buildWordTimings(null), []);
  assert.deepStrictEqual(WT.buildWordTimings({ text: '   ' }), []);
  // Missing end → estimated from word count.
  const loose = WT.buildWordTimings({ text: 'one two three', start: 3 });
  assert.deepStrictEqual(loose.map((w) => w.text), ['one', 'two', 'three']);
  assert.ok(loose[2].end > loose[0].start);
  // Tiny window still yields valid words.
  const tiny = WT.buildWordTimings({ text: 'a b c d e', start: 5, end: 5.03 });
  assert.strictEqual(tiny.length, 5);
  assertValidWords(tiny, 'tiny window');
  // Negative start clamps to 0.
  const neg = WT.buildWordTimings({ text: 'one two', start: -4, end: 2 });
  assert.strictEqual(neg[0].start, 0);
});

test('buildWordTimings: single-word line spans most of its window', function () {
  const words = WT.buildWordTimings({ text: 'Alone', start: 2, end: 4 });
  assert.strictEqual(words.length, 1);
  assert.strictEqual(words[0].text, 'Alone');
  assert.ok(words[0].start === 2);
  assert.ok(words[0].end <= 4 && words[0].end > 3.5, 'covers most of window: ' + words[0].end);
});

/* ================================================================== *
 *  runtime lookups
 * ================================================================== */
test('activeWordIndex: exact word at time, -1 before/between/after', function () {
  const words = [
    { text: 'one', start: 1, end: 2 },
    { text: 'two', start: 2.5, end: 3.5 },
    { text: 'three', start: 4, end: 5 }
  ];
  assert.strictEqual(WT.activeWordIndex(words, 0), -1);
  assert.strictEqual(WT.activeWordIndex(words, 0.999), -1);
  assert.strictEqual(WT.activeWordIndex(words, 1), 0);
  assert.strictEqual(WT.activeWordIndex(words, 1.999), 0);
  assert.strictEqual(WT.activeWordIndex(words, 2), -1, 'end is exclusive');
  assert.strictEqual(WT.activeWordIndex(words, 2.2), -1, 'gap');
  assert.strictEqual(WT.activeWordIndex(words, 2.5), 1);
  assert.strictEqual(WT.activeWordIndex(words, 3.499), 1);
  assert.strictEqual(WT.activeWordIndex(words, 3.5), -1);
  assert.strictEqual(WT.activeWordIndex(words, 4.0), 2);
  assert.strictEqual(WT.activeWordIndex(words, 5.0), -1);
  assert.strictEqual(WT.activeWordIndex(words, 999), -1);
  assert.strictEqual(WT.activeWordIndex([], 1), -1);
  assert.strictEqual(WT.activeWordIndex(null, 1), -1);
  assert.strictEqual(WT.activeWordIndex(words, NaN), -1);
  assert.strictEqual(WT.activeWordIndex([{ text: 'a', start: 2, end: 3 }], 1.5), -1, 'before first word');
});

test('lastSpokenIndex: latest started word, stays through gaps, -1 before first', function () {
  const words = [
    { text: 'one', start: 1, end: 2 },
    { text: 'two', start: 2.5, end: 3.5 },
    { text: 'three', start: 4, end: 5 }
  ];
  assert.strictEqual(WT.lastSpokenIndex(words, 0.5), -1);
  assert.strictEqual(WT.lastSpokenIndex(words, 1), 0);
  assert.strictEqual(WT.lastSpokenIndex(words, 2), 0, 'after end still last spoken');
  assert.strictEqual(WT.lastSpokenIndex(words, 2.49), 0, 'during gap');
  assert.strictEqual(WT.lastSpokenIndex(words, 2.5), 1);
  assert.strictEqual(WT.lastSpokenIndex(words, 3.99), 1);
  assert.strictEqual(WT.lastSpokenIndex(words, 4), 2);
  assert.strictEqual(WT.lastSpokenIndex(words, 500), 2);
  assert.strictEqual(WT.lastSpokenIndex(null, 2), -1);
  assert.strictEqual(WT.lastSpokenIndex(words, NaN), -1);
  assert.strictEqual(WT.lastSpokenIndex([], 5), -1);
});

test('buildLinesWordTimings: attaches words to every line and preserves valid exact words', function () {
  const lines = [
    { text: 'one two three', start: 0, end: 3 },
    { text: 'four five', start: 3.5, end: 5 }
  ];
  WT.buildLinesWordTimings(lines);
  for (const l of lines) {
    assert.ok(Array.isArray(l.words) && l.words.length, 'words attached: ' + l.text);
    assert.ok(WT.wordsMatchLine(l.words, l.text));
    assert.strictEqual(l.wordsExact, false);
    assertValidWords(l.words, l.text);
  }
  // Existing valid exact words survive without force.
  const exact = [{ text: 'four', start: 3.5, end: 4.1 }, { text: 'five', start: 4.2, end: 4.9 }];
  lines[1].words = exact; lines[1].wordsExact = true;
  WT.buildLinesWordTimings(lines);
  assert.strictEqual(lines[1].words, exact);
  assert.strictEqual(lines[1].wordsExact, true);
  // Mismatched existing words are rebuilt.
  lines[0].words = [{ text: 'wrong', start: 0, end: 1 }]; lines[0].wordsExact = true;
  WT.buildLinesWordTimings(lines);
  assert.strictEqual(textOf(lines[0].words), 'one two three');
  assert.strictEqual(lines[0].wordsExact, false);
  // force rebuilds exact valid words too.
  WT.buildLinesWordTimings(lines, { force: true });
  assert.strictEqual(lines[1].wordsExact, false);
  assert.ok(lines[1].words !== exact);
  // Empty text lines are untouched.
  const withEmpty = [{ text: '', start: 0, end: 1 }, { text: 'ok', start: 1, end: 2 }];
  WT.buildLinesWordTimings(withEmpty);
  assert.strictEqual(withEmpty[0].words, undefined);
  assert.strictEqual(withEmpty[1].words.length, 1);
  assert.strictEqual(WT.buildLinesWordTimings(null), null);
});

/* ================================================================== *
 *  parseEnhancedLine
 * ================================================================== */
test('parseEnhancedLine: standard <mm:ss.xx> per-word tags are exact', function () {
  const raw = '<00:10.00>Neon <00:10.45>monsoon, <00:11.20>dance <00:11.70>with <00:12.00>me <00:12.40>tonight';
  const res = WT.parseEnhancedLine(raw, 10, 14, 0);
  assert.ok(res);
  assert.strictEqual(res.text, 'Neon monsoon, dance with me tonight');
  assert.strictEqual(res.exact, true);
  assert.deepStrictEqual(res.words.map((w) => w.text), ['Neon', 'monsoon,', 'dance', 'with', 'me', 'tonight']);
  assert.deepStrictEqual(res.words.map((w) => w.start), [10, 10.45, 11.2, 11.7, 12, 12.4]);
  assert.deepStrictEqual(res.words.map((w) => w.end), [10.45, 11.2, 11.7, 12, 12.4, 14]);
  assert.ok(WT.wordsMatchLine(res.words, res.text));
  assertValidWords(res.words, 'enhanced');
});

test('parseEnhancedLine: trailing closing tag closes last word; offset shifts all stamps', function () {
  const res = WT.parseEnhancedLine('<00:01.00>Hel<00:01.40>lo <00:01.80>world <00:02.50>', 1, 5, 2);
  assert.ok(res);
  assert.strictEqual(res.text, 'Hello world');
  assert.deepStrictEqual(res.words.map((w) => w.text), ['Hello', 'world']);
  // "Hel" starts at 1.00, "lo" is a sub-word tag at 1.40, so "Hello" runs until "world"
  // starts at 1.80; the trailing tag at 2.50 closes "world". All shifted by offset 2.
  assert.deepStrictEqual(res.words.map((w) => [w.start, w.end]), [[3, 3.8], [3.8, 4.5]]);
  assert.ok(res.start >= 3);
});

test('parseEnhancedLine: sub-word tags glue into a single token 1:1 with tag-free text', function () {
  const res = WT.parseEnhancedLine('<00:05.00>Kaa<00:05.30>naa <00:06.00>Pogirai', 5, 8, 0);
  assert.strictEqual(res.text, 'Kaanaa Pogirai');
  assert.deepStrictEqual(res.words.map((w) => w.text), ['Kaanaa', 'Pogirai']);
  assert.deepStrictEqual(res.words.map((w) => [w.start, w.end]), [[5, 6], [6, 8]]);
});

test('parseEnhancedLine: one tag covering several words shares the interval by weight', function () {
  const res = WT.parseEnhancedLine('<00:00.00>one two three <00:03.00>four', 0, 4, 0);
  assert.strictEqual(res.text, 'one two three four');
  assert.strictEqual(res.words.length, 4);
  assertValidWords(res.words, 'multiword tag');
  assert.strictEqual(res.words[0].start, 0);
  assert.ok(res.words[1].start > res.words[0].start);
  assert.ok(res.words[2].start > res.words[1].start);
  assert.ok(res.words[2].end <= 3 + 1e-9, 'last shared word ends by the next tag');
  assert.strictEqual(res.words[3].start, 3);
  assert.strictEqual(res.words[3].end, 4);
});

test('parseEnhancedLine: RTL and Tamil enhanced tags keep tokens intact', function () {
  const ur = WT.parseEnhancedLine('<00:00.50>چاند <00:01.00>کی <00:01.50>گفتگو <00:02.20>رات <00:02.80>بھر', 0, 3.5, 0);
  assert.strictEqual(ur.text, 'چاند کی گفتگو رات بھر');
  assert.deepStrictEqual(ur.words.map((w) => w.text), ['چاند', 'کی', 'گفتگو', 'رات', 'بھر']);
  assert.ok(WT.wordsMatchLine(ur.words, ur.text));
  const ta = WT.parseEnhancedLine('<00:00.20>நிலவு <00:00.80>பேசும் <00:01.40>இரவில்...', 0, 2.5, 0);
  assert.strictEqual(ta.text, 'நிலவு பேசும் இரவில்...');
  assert.deepStrictEqual(ta.words.map((w) => w.text), ['நிலவு', 'பேசும்', 'இரவில்...']);
  assert.strictEqual(ta.words[2].end, 2.5);
});

test('parseEnhancedLine: rejects untimed prefix, returns null for no tags/empty', function () {
  assert.strictEqual(WT.parseEnhancedLine('plain line', 0, 3, 0), null);
  assert.strictEqual(WT.parseEnhancedLine('oops <00:01.00>late', 0, 3, 0), null, 'untagged prefix');
  assert.strictEqual(WT.parseEnhancedLine('<00:01.00>', 0, 3, 0), null, 'no words');
  assert.strictEqual(WT.parseEnhancedLine('', 0, 3, 0), null);
  assert.strictEqual(WT.parseEnhancedLine(null, 0, 3, 0), null);
});

test('parseEnhancedLine: out-of-order tags clamp forward and never produce invalid words', function () {
  const res = WT.parseEnhancedLine('<00:03.00>one <00:01.00>two <00:04.00>three', 0, 5, 0);
  assert.ok(res);
  assert.strictEqual(res.text, 'one two three');
  assertValidWords(res.words, 'clamped');
  assert.ok(res.words[1].start >= res.words[0].start);
  // Same timestamp for two separate words: no zero-length slot.
  const same = WT.parseEnhancedLine('<00:02.00>a <00:02.00>b <00:02.50>c', 0, 4, 0);
  assertValidWords(same.words, 'same stamp');
  assert.ok(same.words[2].start >= same.words[1].start);
});

/* ================================================================== *
 *  integration: app demo lines receive 1:1 word timings
 * ================================================================== */
test('makeDemoTracks(): every demo line gets 1:1 word timings inside its own window', function () {
  const root = path.join(__dirname, '..', 'src');
  const sandbox = {
    console: console,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    document: { getElementById: function () { return null; } },
    localStorage: { getItem: function () { return '{}'; }, setItem: function () {} }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const f of ['language-engine.js', 'word-timing.js', 'demo-tracks.js', 'app/01-core.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), sandbox, { filename: f });
  }
  const App = sandbox.SargamApp;
  assert.ok(App && typeof App.makeDemoTracks === 'function', 'SargamApp.makeDemoTracks missing');
  const tracks = App.makeDemoTracks();
  assert.strictEqual(tracks.length, 5);
  for (const track of tracks) {
    assert.ok(track.lines.length > 0, track.id + ' has lines');
    for (const line of track.lines) {
      assert.ok(Array.isArray(line.words), track.id + ': words array on "' + line.text + '"');
      assert.strictEqual(WT.wordsMatchLine(line.words, line.text), true, track.id + ': 1:1 mapping on "' + line.text + '"');
      assert.strictEqual(line.wordsExact, false, track.id + ': demo timings are estimated, not exact tags');
      assertValidWords(line.words, track.id + ' "' + line.text + '"');
      assert.ok(line.words[0].start >= line.start - 1e-6, track.id + ': starts inside line');
      assert.ok(line.words[line.words.length - 1].end <= line.end + 1e-6, track.id + ': ends inside line');
      // Every token has a positive slice and the highlight advances monotonically across the line.
      let last = -1;
      for (const w of line.words) {
        const idx = WT.activeWordIndex(line.words, (w.start + w.end) / 2);
        assert.ok(idx > last, track.id + ': active word advances at midpoint of "' + w.text + '"');
        last = idx;
      }
      assert.strictEqual(WT.activeWordIndex(line.words, line.start - 0.01), -1, 'not active before line');
      assert.strictEqual(WT.activeWordIndex(line.words, line.words[line.words.length - 1].end + 0.001), -1, 'not active after last word');
    }
  }
  const urdu = tracks.find((t) => t.id === 'chaand-ki-guftagu') || tracks.find((t) => t.lang === 'ur');
  assert.ok(urdu, 'Urdu demo present');
  assert.ok(urdu.lines.every((l) => WT.wordsMatchLine(l.words, l.text)), 'Urdu 1:1');
});

/* ================================================================== *
 *  runner
 * ================================================================== */
let passed = 0;
const failures = [];
for (const t of tests) {
  try {
    t.fn();
    passed++;
    console.log('  ok   ' + t.name);
  } catch (err) {
    failures.push({ name: t.name, err: err });
    console.log('  FAIL ' + t.name + '\n       ' + (err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n       ') : err));
  }
}
console.log('\nword-timing: ' + passed + ' passed, ' + failures.length + ' failed (of ' + tests.length + ')');
process.exit(failures.length ? 1 : 0);
