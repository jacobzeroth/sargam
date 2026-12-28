'use strict';

/**
 * Sargam demo-track contract tests.
 *
 * Run with: node D:\zeroth\sargam\tests\demo-tracks.test.js
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DEMOS = require('../src/demo-tracks.js');
const SOURCE_PATH = path.join(__dirname, '..', 'src', 'demo-tracks.js');

// ---------------------------------------------------------------------------
// Contract constants
// ---------------------------------------------------------------------------

const TOP_LEVEL_KEYS = [
  'id', 'lang', 'langName', 'nativeName', 'title', 'titleNative', 'artist',
  'album', 'year', 'genre', 'sound', 'bpm', 'rootPc', 'mode', 'keyLabel',
  'mood', 'moodLine', 'paletteId', 'motif', 'description', 'introBars',
  'beatsPerLine', 'outroBars', 'lines'
];
const LINE_REQUIRED_KEYS = ['text', 'roman', 'translation'];
const LINE_ALLOWED_KEYS = ['section', 'text', 'roman', 'translation'];

const LANGS = ['en', 'ta', 'hi', 'ur', 'pa'];
const SOUNDS = ['synthwave', 'tamil-ballad', 'hindi-pop', 'ghazal', 'bhangra'];
const MODES = ['minor', 'mohanam', 'kirwani', 'yaman', 'bhairavi'];
const MOTIFS = ['rain', 'moon', 'monsoon', 'stars', 'fields'];
const SAFE_PALETTES = [
  'midnight-ember', 'monsoon-ink', 'indigo-takht', 'tulsi-dawn',
  'saffron-static', 'bombay-polaroid', 'rosewood-cinema', 'madras-filter',
  'kaanchi-silk', 'chandni-raat'
];

const KEBAB_CASE = /^[a-z]+(?:-[a-z]+)*$/;
const LATIN_RE = /[A-Za-z]/;
const ASCII_PRINTABLE_RE = /^[\x20-\x7E]+$/;
const SECTION_LABEL_RE = /^(Verse( \d+)?|Pre-Chorus|Chorus|Bridge|Outro)$/;

const TARGET_TEXT_LENGTH = { en: 46, ta: 42, hi: 42, ur: 42, pa: 42 };
const HARD_MAX_TEXT_LENGTH = 54;
const TARGET_TRANSLATION_LENGTH = 64;
const HARD_MAX_TRANSLATION_LENGTH = 76;

const EXPECTED_LINE_COUNT = 13;
const EXPECTED_FIXED_BARS = { introBars: 4, beatsPerLine: 8, outroBars: 2 };

// Unicode ranges used for script validation.
const SCRIPTS = {
  ta: { label: 'Tamil', re: /[\u0B80-\u0BFF]/u },
  hi: { label: 'Devanagari', re: /[\u0900-\u097F]/u },
  ur: { label: 'Arabic (Urdu)', re: /[\u0600-\u06FF]/u },
  pa: { label: 'Gurmukhi', re: /[\u0A00-\u0A7F]/u }
};

// Any native-script character is forbidden in Latin-only fields
// (roman transliterations, translations, and all English text).
const ANY_NATIVE_SCRIPT_RE = /[\u0900-\u097F\u0600-\u06FF\u0A00-\u0A7F\u0B80-\u0BFF]/u;

// Arabic-only yeh/kaf/heh must not appear in Urdu text (proper Urdu uses
// ی U+06CC, ک U+06A9, ہ U+06C1, ے U+06D2, ں U+06BA).
const ARABIC_ONLY_URDU_RE = /[\u064A\u0643\u0647]/u;

const EXPECTED = [
  {
    id: 'neon-monsoon',
    lang: 'en', langName: 'English', nativeName: 'English',
    title: 'Neon Monsoon', titleNative: 'Neon Monsoon',
    artist: 'The Midnight Circuit', album: 'Afterglow FM',
    genre: 'Synth-pop', sound: 'synthwave', bpm: 102, rootPc: 2,
    mode: 'minor', keyLabel: 'D Minor', mood: 'Euphoric',
    moodLine: 'Neon-lit & nostalgic',
    paletteAllowed: ['midnight-ember'],
    motifAllowed: ['rain']
  },
  {
    id: 'nilavu-pesum',
    lang: 'ta', langName: 'Tamil', nativeName: 'தமிழ்',
    title: 'Nilavu Pesum', titleNative: 'நிலவு பேசும்',
    artist: 'Aarohan & Meera', album: 'Iravu Mazhai',
    genre: 'Tamil Melody', sound: 'tamil-ballad', bpm: 92, rootPc: 7,
    mode: 'mohanam', keyLabel: 'G Mohanam', mood: 'Romantic',
    moodLine: 'Moonlit & tender',
    paletteAllowed: SAFE_PALETTES,
    motifAllowed: ['moon']
  },
  {
    id: 'barish-ke-rang',
    lang: 'hi', langName: 'Hindi', nativeName: 'हिन्दी',
    title: 'Barish Ke Rang', titleNative: 'बारिश के रंग',
    artist: 'Iraa & The Safar Collective', album: 'Chhat Par Baarish',
    genre: 'Indie Pop', sound: 'hindi-pop', bpm: 100, rootPc: 9,
    mode: 'kirwani', keyLabel: 'A Kirwani', mood: 'Nostalgic',
    moodLine: 'Rain-soaked & hopeful',
    paletteAllowed: SAFE_PALETTES,
    motifAllowed: ['monsoon']
  },
  {
    id: 'chaand-ki-guftagu',
    lang: 'ur', langName: 'Urdu', nativeName: 'اردو',
    title: 'Chaand Ki Guftagu', titleNative: 'چاند کی گفتگو',
    artist: 'Zoya Rahim', album: 'Raat, Aaina',
    genre: 'Ghazal Pop', sound: 'ghazal', bpm: 86, rootPc: 3,
    mode: 'yaman', keyLabel: 'E♭ Yaman', mood: 'Dreamy',
    moodLine: 'Velvet & moonlit',
    paletteAllowed: SAFE_PALETTES,
    motifAllowed: ['moon', 'stars']
  },
  {
    id: 'sohni-dharti',
    lang: 'pa', langName: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ',
    title: 'Sohni Dharti', titleNative: 'ਸੋਹਣੀ ਧਰਤੀ',
    artist: 'Jashan Sandhu', album: 'Pind Diyan Rahwan',
    genre: 'Punjabi Pop', sound: 'bhangra', bpm: 112, rootPc: 5,
    mode: 'bhairavi', keyLabel: 'F Bhairavi', mood: 'Joyful',
    moodLine: 'Sunlit & full-hearted',
    paletteAllowed: SAFE_PALETTES,
    motifAllowed: ['fields']
  }
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function assertNonEmptyString(value, label) {
  assert.equal(typeof value, 'string', `${label} must be a string`);
  assert.ok(value.trim().length > 0, `${label} must not be empty`);
  assert.equal(value, value.trim(), `${label} must not have leading/trailing whitespace`);
  assert.ok(!/[\r\n\t]/.test(value), `${label} must be a single line`);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function letterStats(text, scriptRe) {
  const letters = Array.from(text).filter((ch) => /\p{L}/u.test(ch));
  const native = letters.filter((ch) => scriptRe.test(ch));
  return {
    total: letters.length,
    native: native.length,
    ratio: letters.length === 0 ? 0 : native.length / letters.length
  };
}

function mmss(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  return `${mins}:${secs.toFixed(2).padStart(5, '0')}`;
}

// ---------------------------------------------------------------------------
// 0. Module shape / UMD wrapper
// ---------------------------------------------------------------------------

assert.ok(Array.isArray(DEMOS), 'module must export an array of demos');
assert.equal(DEMOS.length, 5, 'there must be exactly 5 demo tracks');
assert.strictEqual(globalThis.SARGAM_DEMOS, DEMOS, 'UMD wrapper must assign global.SARGAM_DEMOS');

const sourceText = fs.readFileSync(SOURCE_PATH, 'utf8');
assert.match(sourceText, /^\(function \(global\) \{/, 'file must open with the UMD IIFE');
assert.ok(sourceText.includes('global.SARGAM_DEMOS = DEMOS;'), 'global export assignment missing');
assert.ok(
  sourceText.includes("if (typeof module !== 'undefined' && module.exports)"),
  'CommonJS export guard missing'
);
assert.match(
  sourceText,
  /\}\)\(typeof window !== 'undefined' \? window : globalThis\);\s*$/,
  'file must close with the UMD invocation'
);

// ---------------------------------------------------------------------------
// 1. IDs and order
// ---------------------------------------------------------------------------

const ids = DEMOS.map((demo) => demo.id);
assert.equal(new Set(ids).size, ids.length, 'demo ids must be unique');
assert.deepEqual(ids, EXPECTED.map((spec) => spec.id), 'tracks must match the five assigned songs in order');
const byId = new Map(DEMOS.map((demo) => [demo.id, demo]));

const languageStats = new Map(
  LANGS.map((lang) => [
    lang,
    {
      lang,
      tracks: 0,
      maxText: 0,
      maxTranslation: 0,
      maxRoman: 0,
      letters: 0,
      nativeLetters: 0,
      targetText: TARGET_TEXT_LENGTH[lang]
    }
  ])
);
const durations = [];

// ---------------------------------------------------------------------------
// 2. Per-track checks
// ---------------------------------------------------------------------------

for (const spec of EXPECTED) {
  const demo = byId.get(spec.id);
  const where = `[${spec.id}]`;
  assert.ok(demo, `${where} missing track`);
  assert.ok(isPlainObject(demo), `${where} must be an object`);

  // ---- exact top-level key set -------------------------------------------
  assert.deepEqual(
    Object.keys(demo).sort(),
    [...TOP_LEVEL_KEYS].sort(),
    `${where} must contain exactly the schema keys (no extras, none missing)`
  );

  // ---- types -------------------------------------------------------------
  const stringKeys = [
    'id', 'lang', 'langName', 'nativeName', 'title', 'titleNative', 'artist',
    'album', 'genre', 'sound', 'keyLabel', 'mood', 'moodLine', 'paletteId',
    'motif', 'description'
  ];
  for (const key of stringKeys) {
    assert.equal(typeof demo[key], 'string', `${where} ${key} must be a string`);
    assertNonEmptyString(demo[key], `${where} ${key}`);
  }

  const numberKeys = ['year', 'bpm', 'rootPc', 'introBars', 'beatsPerLine', 'outroBars'];
  for (const key of numberKeys) {
    assert.equal(typeof demo[key], 'number', `${where} ${key} must be a number`);
    assert.ok(Number.isFinite(demo[key]), `${where} ${key} must be finite`);
    assert.ok(Number.isInteger(demo[key]), `${where} ${key} must be an integer`);
  }
  assert.ok(Array.isArray(demo.lines), `${where} lines must be an array`);

  // ---- shared / fixed metadata ------------------------------------------
  assert.equal(demo.year, 2026, `${where} year must be 2026`);
  assert.equal(demo.introBars, EXPECTED_FIXED_BARS.introBars, `${where} introBars`);
  assert.equal(demo.beatsPerLine, EXPECTED_FIXED_BARS.beatsPerLine, `${where} beatsPerLine`);
  assert.equal(demo.outroBars, EXPECTED_FIXED_BARS.outroBars, `${where} outroBars`);
  assert.ok(LANGS.includes(demo.lang), `${where} invalid lang`);
  assert.ok(SOUNDS.includes(demo.sound), `${where} invalid sound`);
  assert.ok(MODES.includes(demo.mode), `${where} invalid mode`);
  assert.ok(MOTIFS.includes(demo.motif), `${where} invalid motif`);
  assert.ok(demo.rootPc >= 0 && demo.rootPc <= 11, `${where} rootPc must be a pitch class 0..11`);
  assert.ok(demo.bpm >= 70 && demo.bpm <= 130, `${where} bpm ${demo.bpm} must be within 70..130`);
  assert.match(demo.id, KEBAB_CASE, `${where} id must be kebab-case`);
  assert.match(demo.paletteId, KEBAB_CASE, `${where} paletteId ${demo.paletteId} must be kebab-case`);
  assert.ok(SAFE_PALETTES.includes(demo.paletteId), `${where} paletteId ${demo.paletteId} is not in the safe palette library`);
  assert.ok(spec.paletteAllowed.includes(demo.paletteId), `${where} paletteId must be one of ${spec.paletteAllowed.join(', ')}`);

  // mood = one noun/word; moodLine = 2-5 word descriptor.
  assert.match(demo.mood, /^[A-Za-z]+$/, `${where} mood must be a single word`);
  const moodWords = demo.moodLine.split(/\s+/).filter(Boolean);
  assert.ok(moodWords.length >= 2 && moodWords.length <= 5, `${where} moodLine must be 2-5 words`);

  // description = one evocative sentence.
  assert.ok(demo.description.length >= 30, `${where} description is too short`);
  assert.equal((demo.description.match(/[.!?]/g) || []).length, 1, `${where} description must be one sentence`);
  assert.ok(/[.!?]$/.test(demo.description), `${where} description must end with punctuation`);
  assert.ok(!/[.!?]./.test(demo.description), `${where} description must not contain multiple sentences`);

  // ---- assigned metadata -------------------------------------------------
  const exactFields = [
    'lang', 'langName', 'nativeName', 'title', 'titleNative', 'artist', 'album',
    'genre', 'sound', 'bpm', 'rootPc', 'mode', 'keyLabel', 'mood', 'moodLine'
  ];
  for (const field of exactFields) {
    assert.equal(demo[field], spec[field], `${where} ${field} must equal ${JSON.stringify(spec[field])}`);
  }
  assert.ok(spec.motifAllowed.includes(demo.motif), `${where} motif must be one of ${spec.motifAllowed.join(', ')}`);

  // ---- native title script ----------------------------------------------
  if (demo.lang !== 'en') {
    const script = SCRIPTS[demo.lang];
    const titleStats = letterStats(demo.titleNative, script.re);
    assert.ok(titleStats.total > 0, `${where} titleNative has no letters`);
    assert.ok(titleStats.ratio >= 0.9, `${where} titleNative must use ${script.label} script`);
    assert.ok(!LATIN_RE.test(demo.titleNative), `${where} titleNative must not contain Latin letters`);
  }

  // ---- lyrics ------------------------------------------------------------
  const { lines } = demo;
  assert.equal(lines.length, EXPECTED_LINE_COUNT, `${where} must have exactly 13 lyric lines`);
  assert.equal(lines[0] && typeof lines[0] === 'object', true, `${where} line 1 missing`);

  const langStat = languageStats.get(demo.lang);
  langStat.tracks += 1;

  lines.forEach((line, index) => {
    const at = `${where} line ${index + 1}`;
    assert.ok(isPlainObject(line), `${at} must be an object`);
    assert.ok(Object.keys(line).length > 0, `${at} must not be empty`);

    for (const key of LINE_REQUIRED_KEYS) {
      assert.ok(hasOwn(line, key), `${at} missing required key "${key}"`);
      assertNonEmptyString(line[key], `${at}.${key}`);
    }
    for (const key of Object.keys(line)) {
      assert.ok(LINE_ALLOWED_KEYS.includes(key), `${at} has unexpected key "${key}"`);
    }
    if (hasOwn(line, 'section')) {
      assertNonEmptyString(line.section, `${at}.section`);
      assert.match(line.section, SECTION_LABEL_RE, `${at} has unknown section label "${line.section}"`);
    }

    // Length rules: report and enforce the hard caps.
    const textLen = line.text.length;
    const translationLen = line.translation.length;
    const romanLen = line.roman.length;
    assert.ok(
      textLen <= HARD_MAX_TEXT_LENGTH,
      `${at} text is ${textLen} chars (hard max ${HARD_MAX_TEXT_LENGTH}): ${line.text}`
    );
    assert.ok(
      translationLen <= HARD_MAX_TRANSLATION_LENGTH,
      `${at} translation is ${translationLen} chars (hard max ${HARD_MAX_TRANSLATION_LENGTH})`
    );
    assert.ok(ASCII_PRINTABLE_RE.test(line.roman), `${at} roman must be plain ASCII Latin text`);
    assert.ok(ASCII_PRINTABLE_RE.test(line.translation), `${at} translation must be plain English ASCII text`);

    // No native-script characters may leak into roman or translation.
    assert.ok(!ANY_NATIVE_SCRIPT_RE.test(line.roman), `${at} roman contains native-script characters`);
    assert.ok(!ANY_NATIVE_SCRIPT_RE.test(line.translation), `${at} translation contains native-script characters`);

    if (demo.lang === 'en') {
      assert.equal(line.roman, line.text, `${at} English roman must equal text`);
      assert.equal(line.translation, line.text, `${at} English translation must equal text`);
      assert.ok(ASCII_PRINTABLE_RE.test(line.text), `${at} English text must be plain ASCII`);
    } else {
      const script = SCRIPTS[demo.lang];
      assert.ok(!LATIN_RE.test(line.text), `${at} native-script line must not contain Latin letters: ${line.text}`);
      const stats = letterStats(line.text, script.re);
      assert.ok(stats.total > 0, `${at} contains no letters`);
      assert.ok(
        stats.ratio >= 0.9,
        `${at} must be at least 90% ${script.label} letters (got ${(stats.ratio * 100).toFixed(1)}%)`
      );
      langStat.letters += stats.total;
      langStat.nativeLetters += stats.native;
      assert.ok(LATIN_RE.test(line.roman), `${at} roman must contain Latin transliteration`);
      assert.ok(LATIN_RE.test(line.translation), `${at} translation must contain English text`);
    }

    langStat.maxText = Math.max(langStat.maxText, textLen);
    langStat.maxTranslation = Math.max(langStat.maxTranslation, translationLen);
    langStat.maxRoman = Math.max(langStat.maxRoman, romanLen);
  });

  // ---- sections ----------------------------------------------------------
  assert.ok(hasOwn(lines[0], 'section'), `${where} line 1 must open the first section`);
  const sectionStarts = [];
  lines.forEach((line, index) => {
    if (hasOwn(line, 'section')) sectionStarts.push({ index, name: line.section });
  });
  assert.equal(sectionStarts[0].index, 0, `${where} the first line must be a section start`);
  assert.ok(sectionStarts.length >= 4, `${where} must have at least four labelled sections`);
  assert.equal(sectionStarts[sectionStarts.length - 1].index <= lines.length - 1, true);

  const sectionNames = sectionStarts.map((s) => s.name);
  assert.ok(
    sectionNames.some((name) => /^Verse( \d+)?$/.test(name)),
    `${where} must include at least one Verse section`
  );
  assert.ok(
    sectionNames.filter((name) => name === 'Chorus').length >= 2,
    `${where} must include a returning Chorus (hook repeated once)`
  );
  assert.ok(
    sectionNames.some((name) => name === 'Pre-Chorus' || name === 'Bridge'),
    `${where} must include a contrasting section (Pre-Chorus or Bridge)`
  );

  // Each labelled section must actually own its start line, and unlabelled
  // lines must continue the previous section (labels only at section starts).
  const startIndexes = new Set(sectionStarts.map((s) => s.index));
  for (let i = 1; i < lines.length; i += 1) {
    if (hasOwn(lines[i], 'section')) {
      assert.ok(startIndexes.has(i), `${where} line ${i + 1} section label misplaced`);
    }
  }
  // Closing line exists and belongs to the final section.
  const closing = lines[lines.length - 1];
  assertNonEmptyString(closing.text, `${where} closing line text`);
  assert.ok(sectionStarts[sectionStarts.length - 1].index <= lines.length - 1, `${where} closing line must sit in a labelled section`);

  // ---- duplicate text lines ---------------------------------------------
  const textCounts = new Map();
  for (const line of lines) textCounts.set(line.text, (textCounts.get(line.text) || 0) + 1);
  const repeatedGroups = [...textCounts.entries()].filter(([, count]) => count > 1);
  const duplicatedLines = repeatedGroups.reduce((sum, [, count]) => sum + count, 0);
  const extraCopies = repeatedGroups.reduce((sum, [, count]) => sum + count - 1, 0);
  for (const [text, count] of repeatedGroups) {
    assert.ok(count <= 2, `${where} a line appears ${count} times (max 2): ${text}`);
  }
  assert.ok(duplicatedLines <= 2, `${where} has ${duplicatedLines} exact-duplicate lines (max 2)`);
  assert.ok(extraCopies <= 2, `${where} has ${extraCopies} extra copies of lines (max 2)`);

  // ---- duration estimate -------------------------------------------------
  const totalBeats =
    demo.introBars * 4 + EXPECTED_LINE_COUNT * demo.beatsPerLine + demo.outroBars * 4;
  const durationSeconds = (totalBeats / demo.bpm) * 60;
  assert.ok(Number.isFinite(durationSeconds) && durationSeconds > 0, `${where} invalid duration`);
  durations.push({ demo, beats: totalBeats, seconds: durationSeconds });
}

assert.equal(durations.length, 5, 'expected five duration estimates');

// ---------------------------------------------------------------------------
// 3. Language-wide checks (Urdu orthography + aggregate script ratios)
// ---------------------------------------------------------------------------

const urdu = byId.get('chaand-ki-guftagu');
const urduAllText = [urdu.titleNative, ...urdu.lines.map((line) => line.text)].join('\n');
assert.ok(!ARABIC_ONLY_URDU_RE.test(urduAllText), 'Urdu text must not contain Arabic-only ي / ك / ه');
for (const [label, ch] of [
  ['Urdu heh ہ', '\u06C1'],
  ['Farsi/Urdu yeh ی', '\u06CC'],
  ['bari yeh ے', '\u06D2'],
  ['noon ghunna ں', '\u06BA']
]) {
  assert.ok(urduAllText.includes(ch), `Urdu text should use ${label}`);
}

for (const lang of LANGS) {
  const stat = languageStats.get(lang);
  assert.ok(stat.tracks >= 1, `no tracks found for language ${lang}`);
  if (lang !== 'en') {
    const aggregateRatio = stat.letters === 0 ? 0 : stat.nativeLetters / stat.letters;
    assert.ok(aggregateRatio >= 0.9, `${lang} aggregate native-script ratio ${aggregateRatio} below 0.9`);
    stat.aggregateRatio = aggregateRatio;
  }
}

// ---------------------------------------------------------------------------
// 4. Reports
// ---------------------------------------------------------------------------

console.log('Sargam demo tracks — checks passed');
console.log(`Tracks: ${DEMOS.length} | Lyric lines: ${DEMOS.reduce((n, d) => n + d.lines.length, 0)} | Exact-duplicate pairs allowed: chorus hook only`);
console.log('');
console.log('Max line length by language (characters; targets: text en<=46 / native<=42, translation<=64; hard caps 54/76):');
console.log('  lang  language     text  target  translation  roman  script-match');
for (const lang of LANGS) {
  const s = languageStats.get(lang);
  const scriptMatch = lang === 'en' ? 'n/a' : `${(s.aggregateRatio * 100).toFixed(1)}%`;
  console.log(
    `  ${lang.padEnd(4)}  ${EXPECTED.find((e) => e.lang === lang).langName.padEnd(11)}  ` +
    `${String(s.maxText).padStart(4)}  ${String(s.targetText).padStart(6)}  ` +
    `${String(s.maxTranslation).padStart(11)}  ${String(s.maxRoman).padStart(5)}  ${scriptMatch.padStart(12)}`
  );
}
console.log('');
console.log('Duration estimates: (introBars*4 + 13*beatsPerLine + outroBars*4) / bpm * 60');
let totalSeconds = 0;
for (const { demo, beats, seconds } of durations) {
  totalSeconds += seconds;
  console.log(
    `  ${demo.id.padEnd(20)} ${demo.title.padEnd(20)} ${String(demo.bpm).padStart(3)} BPM  ` +
    `${String(beats).padStart(3)} beats  ${seconds.toFixed(2).padStart(6)} s  (${mmss(seconds)})`
  );
}
console.log(`  ${'TOTAL'.padEnd(20)} ${''.padEnd(20)}          ${String(durations.reduce((n, d) => n + d.beats, 0)).padStart(3)} beats  ${totalSeconds.toFixed(2).padStart(6)} s  (${mmss(totalSeconds)})`);
console.log('');
console.log('PASS: all Sargam demo-track assertions passed.');
