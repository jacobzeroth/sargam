'use strict';

/**
 * Sargam language-engine test suite (dependency-free, run with `node language.test.js`).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Lang = require('../src/language-engine.js');

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (err) {
    failures.push({ name: name, err: err });
    console.log('  FAIL ' + name + '\n       ' + (err && err.message ? err.message : err));
  }
}

function approx(actual, expected, eps, msg) {
  eps = eps === undefined ? 1e-6 : eps;
  assert.ok(Math.abs(actual - expected) <= eps, (msg || 'approx') + ': expected ' + expected + ' +/- ' + eps + ', got ' + actual);
}

function assertShareInvariants(r, label) {
  const tag = label || r.code;
  assert.ok(Array.isArray(r.scores), tag + ': scores array');
  assert.ok(Array.isArray(r.scriptProfile), tag + ': scriptProfile array');
  assert.ok(r.confidence >= 0 && r.confidence <= 1, tag + ': confidence in 0..1');
  assert.ok(typeof r.isMixed === 'boolean' && typeof r.romanized === 'boolean', tag + ': boolean flags');
  if (r.scores.length) {
    assert.strictEqual(r.scores[0].code, r.code, tag + ': top score code matches result');
    let shareSum = 0;
    for (let i = 0; i < r.scores.length; i++) {
      const s = r.scores[i];
      assert.ok(s.share >= 0 && s.share <= 1, tag + ': share range');
      assert.ok(s.score >= 0 && s.score <= 1, tag + ': score range');
      if (i > 0) {
        assert.ok(r.scores[i - 1].score >= s.score, tag + ': scores descending');
        assert.ok(r.scores[i - 1].share >= s.share - 1e-9, tag + ': shares descending');
      }
      shareSum += s.share;
    }
    approx(shareSum, 1, 0.003, tag + ': shares sum to 1');
    approx(r.scores[0].score, 1, 1e-9, tag + ': top score normalized to 1');
  }
  if (r.scriptProfile.length) {
    let pSum = 0;
    for (let i = 0; i < r.scriptProfile.length; i++) {
      const p = r.scriptProfile[i];
      assert.ok(p.share >= 0 && p.share <= 1, tag + ': script share range');
      assert.ok(p.chars > 0, tag + ': script chars positive');
      if (i > 0) assert.ok(r.scriptProfile[i - 1].chars >= p.chars, tag + ': scriptProfile descending');
      pSum += p.share;
    }
    approx(pSum, 1, 0.003, tag + ': scriptProfile sums to 1');
  }
  const meta = Lang.SUPPORTED_LANGUAGES.find(function (l) { return l.code === r.code; });
  assert.ok(meta, tag + ': code is supported');
  assert.strictEqual(r.direction, meta.direction, tag + ': direction matches registry');
  assert.strictEqual(r.font, meta.font, tag + ': font matches registry');
  assert.ok(r.direction === 'rtl' || r.direction === 'ltr', tag + ': valid direction');
}

/* ------------------------------------------------------------------ */
console.log('\n[1] API surface & language registry');

test('UMD exports the API in Node', function () {
  assert.strictEqual(typeof Lang.detectLanguage, 'function');
  assert.strictEqual(typeof Lang.scriptsOf, 'function');
  assert.strictEqual(typeof Lang.fontForLanguage, 'function');
  assert.strictEqual(typeof Lang.scriptOfChar, 'function');
  assert.strictEqual(typeof Lang.getScriptName, 'function');
  assert.strictEqual(typeof Lang.normalizeRomanized, 'function');
  assert.ok(Array.isArray(Lang.SUPPORTED_LANGUAGES));
});

test('UMD attaches SargamLang to window in a browser-like VM', function () {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'language-engine.js'), 'utf8');
  const sandbox = { window: {} };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(src, sandbox);
  assert.ok(sandbox.window.SargamLang);
  assert.strictEqual(typeof sandbox.window.SargamLang.detectLanguage, 'function');
  const r = sandbox.window.SargamLang.detectLanguage('Lost in the city');
  assert.strictEqual(r.code, 'en');
});

test('registry contains all required languages, fonts and directions', function () {
  const required = ['ta', 'en', 'hi', 'ur', 'pa', 'pnb', 'mr', 'bn', 'te', 'kn', 'ml', 'gu', 'sd', 'ps', 'ar', 'ne', 'si', 'or'];
  const byCode = {};
  Lang.SUPPORTED_LANGUAGES.forEach(function (l) { byCode[l.code] = l; });
  required.forEach(function (c) { assert.ok(byCode[c], 'missing language ' + c); });
  assert.strictEqual(new Set(Lang.SUPPORTED_LANGUAGES.map(function (l) { return l.code; })).size, Lang.SUPPORTED_LANGUAGES.length);
  assert.strictEqual(byCode.ta.native, 'தமிழ்');
  assert.strictEqual(byCode.hi.native, 'हिन्दी');
  assert.strictEqual(byCode.ur.native, 'اردو');
  assert.strictEqual(byCode.pa.native, 'ਪੰਜਾਬੀ');
  assert.strictEqual(byCode.pnb.native, 'پنجابی');
  assert.strictEqual(byCode.mr.native, 'मराठी');
  assert.strictEqual(byCode.bn.native, 'বাংলা');
  assert.strictEqual(byCode.te.native, 'తెలుగు');
  assert.strictEqual(byCode.kn.native, 'ಕನ್ನಡ');
  assert.strictEqual(byCode.ml.native, 'മലയാളം');
  assert.strictEqual(byCode.gu.native, 'ગુજરાતી');
  assert.strictEqual(byCode.sd.native, 'سنڌي');
  assert.strictEqual(byCode.ps.native, 'پښتو');
  assert.strictEqual(byCode.ar.native, 'العربية');
  assert.strictEqual(byCode.ne.native, 'नेपाली');
  assert.strictEqual(byCode.si.native, 'සිංහල');
  assert.strictEqual(byCode.or.native, 'ଓଡ଼ିଆ');

  assert.strictEqual(byCode.ta.font, 'Noto Sans Tamil');
  assert.strictEqual(byCode.en.font, 'Manrope');
  assert.strictEqual(byCode.hi.font, 'Noto Sans Devanagari');
  assert.strictEqual(byCode.mr.font, 'Noto Sans Devanagari');
  assert.strictEqual(byCode.ne.font, 'Noto Sans Devanagari');
  assert.strictEqual(byCode.ur.font, 'Noto Nastaliq Urdu');
  assert.strictEqual(byCode.pnb.font, 'Noto Nastaliq Urdu');
  assert.strictEqual(byCode.pa.font, 'Noto Sans Gurmukhi');
  assert.strictEqual(byCode.bn.font, 'Noto Sans Bengali');
  assert.strictEqual(byCode.te.font, 'Noto Sans Telugu');
  assert.strictEqual(byCode.kn.font, 'Noto Sans Kannada');
  assert.strictEqual(byCode.ml.font, 'Noto Sans Malayalam');
  assert.strictEqual(byCode.gu.font, 'Noto Sans Gujarati');
  assert.strictEqual(byCode.sd.font, 'Noto Sans Arabic');
  assert.strictEqual(byCode.ps.font, 'Noto Sans Arabic');
  assert.strictEqual(byCode.ar.font, 'Noto Sans Arabic');
  assert.strictEqual(byCode.si.font, 'Noto Sans Sinhala');
  assert.strictEqual(byCode.or.font, 'Noto Sans Oriya');

  ['ur', 'pnb', 'sd', 'ps', 'ar'].forEach(function (c) { assert.strictEqual(byCode[c].direction, 'rtl', c + ' must be rtl'); });
  Lang.SUPPORTED_LANGUAGES.forEach(function (l) {
    if (['ur', 'pnb', 'sd', 'ps', 'ar'].indexOf(l.code) === -1) assert.strictEqual(l.direction, 'ltr', l.code + ' must be ltr');
    assert.ok(l.family && l.script, l.code + ' family/script');
  });
});

test('fontForLanguage returns usable stacks with primary family + fallbacks', function () {
  const ta = Lang.fontForLanguage('ta');
  assert.ok(ta.indexOf('"Noto Sans Tamil"') === 0 && /sans-serif$/.test(ta));
  assert.ok(Lang.fontForLanguage('en').indexOf('"Manrope"') === 0);
  assert.ok(Lang.fontForLanguage('ur').indexOf('"Noto Nastaliq Urdu"') === 0);
  assert.ok(Lang.fontForLanguage('pnb').indexOf('"Noto Nastaliq Urdu"') === 0);
  assert.ok(Lang.fontForLanguage('hi').indexOf('"Noto Sans Devanagari"') === 0);
  assert.ok(Lang.fontForLanguage('or').indexOf('"Noto Sans Oriya"') === 0);
  assert.ok(Lang.fontForLanguage('xx').indexOf('"Manrope"') === 0);
  // Works inside a Canvas-style font shorthand.
  assert.ok(/^600 42px "Noto Sans Tamil",/.test('600 42px ' + Lang.fontForLanguage('ta')));
});

/* ------------------------------------------------------------------ */
console.log('\n[2] Unicode scripts, helpers & normalization');

test('scriptOfChar maps each script and treats punctuation/emoji as neutral', function () {
  const samples = {
    'அ': 'tamil', 'a': 'latin', 'é': 'latin', 'अ': 'devanagari', 'ع': 'arabic',
    'ਕ': 'gurmukhi', 'অ': 'bengali', 'అ': 'telugu', 'ಅ': 'kannada', 'അ': 'malayalam',
    'અ': 'gujarati', 'ස': 'sinhala', 'ଅ': 'odia', '۾': 'arabic', 'Ω': 'other', 'Ж': 'other'
  };
  Object.keys(samples).forEach(function (ch) {
    assert.strictEqual(Lang.scriptOfChar(ch), samples[ch], 'scriptOfChar(' + ch + ')');
  });
  [' ', '\n', '.', '!', '/', '|', '7', '।', '؟', '،', '😀'].forEach(function (ch) {
    assert.strictEqual(Lang.scriptOfChar(ch), null, 'neutral char ' + JSON.stringify(ch));
  });
  assert.strictEqual(Lang.scriptOfChar(''), null);
  assert.strictEqual(Lang.scriptOfChar(null), null);
  assert.strictEqual(Lang.getScriptName('tamil'), 'Tamil');
  assert.strictEqual(Lang.getScriptName('devanagari'), 'Devanagari');
  assert.strictEqual(Lang.getScriptName('or'), 'Odia');
  assert.strictEqual(Lang.getScriptName('hi'), 'Devanagari');
});

test('scriptsOf returns all keys, counts combining marks, ignores punctuation/digits', function () {
  const keys = ['tamil', 'latin', 'devanagari', 'arabic', 'gurmukhi', 'bengali', 'telugu', 'kannada', 'malayalam', 'gujarati', 'sinhala', 'odia', 'other'];
  const zero = Lang.scriptsOf('  123 !!! 45');
  keys.forEach(function (k) { assert.strictEqual(zero[k], 0, 'neutral text key ' + k); });
  const n = Lang.scriptsOf(null);
  keys.forEach(function (k) { assert.strictEqual(n[k], 0); });
  assert.strictEqual(Lang.scriptsOf('நிலா').tamil, 4); // ந ி ல ா (vowel signs are marks)
  assert.strictEqual(Lang.scriptsOf('café').latin, 4);
  assert.strictEqual(Lang.scriptsOf('हिन्दी').devanagari, 6); // ह ि न ् द ी
  assert.strictEqual(Lang.scriptsOf('ننڍو').arabic, 4);
  const mixed = Lang.scriptsOf('Hi நிலா 123');
  assert.strictEqual(mixed.latin, 2);
  assert.strictEqual(mixed.tamil, 4);
  assert.strictEqual(mixed.devanagari, 0);
  assert.strictEqual(Lang.scriptsOf('۾').arabic, 1); // Sindhi postposition symbol is tokenized as Arabic
  assert.strictEqual(Lang.scriptsOf('Привет').other, 6);
});

test('normalizeRomanized handles case, diacritics, elongation, apostrophes', function () {
  assert.strictEqual(Lang.normalizeRomanized('  Pyāār  '), 'pyaar'); // diacritics stripped, genuine double vowel kept
  assert.strictEqual(Lang.normalizeRomanized('Pyaaaar'), 'pyar');
  assert.strictEqual(Lang.normalizeRomanized('Naaa'), 'na');
  assert.strictEqual(Lang.normalizeRomanized("DON\u2019T"), "don't");
  assert.strictEqual(Lang.normalizeRomanized('Kaadhal\u200c'), 'kaadhal');
  assert.strictEqual(Lang.normalizeRomanized(null), '');
  assert.strictEqual(Lang.normalizeRomanized('  Jaaaannn   mere  '), 'jan mere');
});

/* ------------------------------------------------------------------ */
console.log('\n[3] empty / null / fallback safety');

test('empty, null, undefined and whitespace inputs return zero fallback', function () {
  [undefined, null, '', '   ', '\n\t  \r\n'].forEach(function (input) {
    const r = Lang.detectLanguage(input);
    assert.strictEqual(r.code, 'en');
    assert.strictEqual(r.confidence, 0);
    assert.strictEqual(r.method, 'fallback');
    assert.deepStrictEqual(r.scores, []);
    assert.deepStrictEqual(r.scriptProfile, []);
    assert.strictEqual(r.isMixed, false);
    assert.strictEqual(r.romanized, false);
    assert.strictEqual(r.wordCount, 0);
    assert.strictEqual(r.lineCount, 0);
    assert.strictEqual(r.uniqueWords, 0);
    assert.strictEqual(r.charCount, 0);
    assert.strictEqual(r.font, 'Manrope');
    assert.strictEqual(r.direction, 'ltr');
  });
});

test('null/undefined never throw with opts and odd inputs', function () {
  assert.doesNotThrow(function () { Lang.detectLanguage(undefined, { foo: 1 }); });
  assert.doesNotThrow(function () { Lang.detectLanguage(null, null); });
  assert.doesNotThrow(function () { Lang.scriptsOf(undefined); });
  const punct = Lang.detectLanguage('!!! ... / |');
  assert.strictEqual(punct.method, 'fallback');
  assert.strictEqual(punct.wordCount, 0);
});

/* ------------------------------------------------------------------ */
console.log('\n[4] native-script languages');

const CASES = {
  tamil: {
    text: 'நிலவு பேசும் நேரம் இது / மழைத் துளி போலே நெஞ்சம் நனையும்',
    code: 'ta', script: 'Tamil', method: 'script'
  },
  tanglish: {
    text: 'Nila pesum neram idhu / mazhaithuli pol nenjam nanaiyum / en kadhal un nenjil vaazhum',
    code: 'ta', romanized: true
  },
  english: {
    text: 'Lost in the echoes of the city sound / Shadows dancing on the pavement',
    code: 'en', romanized: false
  },
  hindi: {
    text: 'बारिश के रंग बदलते जाएँ / तेरी यादों में दिल गुनगुनाए',
    code: 'hi', script: 'Devanagari'
  },
  hinglish: {
    text: 'Baarish ke rang badalte jaayein / teri yaadon mein dil gungunaye / mujhe pyaar hai tumse',
    code: 'hi', romanized: true
  },
  urdu: {
    text: 'چاند کی گفتگو رات بھر ہو / تیری یادوں میں دل بے\u200cقرار ہے',
    code: 'ur', script: 'Arabic', rtl: true
  },
  romanUrdu: {
    text: 'Chand ki guftagu raat bhar ho / teri yaadon mein dil beqarar hai / mohabbat ki baatein sanam',
    code: 'ur', romanized: true, rtl: true
  },
  punjabi: {
    text: 'ਸੋਹਣੀ ਧਰਤੀ, ਮਿੱਠੇ ਗੀਤ / ਤੇਰੇ ਨਾਲ ਹੀ ਸਾਰੇ ਦਿਨ ਬੀਤੇ',
    code: 'pa', script: 'Gurmukhi', method: 'script'
  },
  romanPunjabi: {
    text: 'Sohni dharti mithe geet / tere naal hi saare din bite / kudi nachdi bhangra paave',
    code: 'pa', romanized: true
  },
  marathi: {
    text: 'तुझ्या आठवणीत माझं मन गुंतलं आहे / रात्रभर पाऊस पडतो आहे',
    code: 'mr', script: 'Devanagari'
  },
  sindhi: {
    text: 'تنهنجي ياد ۾ دل آهي بيقرار / رات جو تارا ڳالهيون ڪن',
    code: 'sd', script: 'Arabic', rtl: true
  },
  shahmukhi: {
    text: 'ساڈی دھرتی سوہنی اے، مِٹھے گیت گاؤ / تیرے نال سارے دِن بِیتے، کیویں وِسراں',
    code: 'pnb', script: 'Arabic', rtl: true
  },
  pashto: {
    text: 'زه تا سره يم، څه وکړم / دې ژوند کې ډېر خوښۍ نشته',
    code: 'ps', script: 'Arabic', rtl: true
  },
  arabic: {
    text: 'أنا أحبك يا قلبي / في الليل تحت القمر',
    code: 'ar', script: 'Arabic', rtl: true
  },
  nepali: {
    text: 'मेरो मन तिमीलाई धेरै माया गर्छ / हिमालको काखमा सपना बुन्छ',
    code: 'ne', script: 'Devanagari'
  }
};

Object.keys(CASES).forEach(function (name) {
  test('detects ' + name + ' -> ' + CASES[name].code, function () {
    const c = CASES[name];
    const r = Lang.detectLanguage(c.text);
    assertShareInvariants(r, name);
    assert.strictEqual(r.code, c.code, name + ': expected ' + c.code + ' got ' + r.code + ' scores=' + JSON.stringify(r.scores));
    if (c.script) assert.strictEqual(r.script, c.script, name + ': script');
    if (c.rtl) assert.strictEqual(r.direction, 'rtl', name + ': rtl');
    assert.strictEqual(r.romanized, !!c.romanized, name + ': romanized');
    if (c.method) assert.strictEqual(r.method, c.method, name + ': method');
    if (name === 'tamil' || name === 'punjabi') {
      assert.ok(r.confidence >= 0.93 && r.confidence <= 0.99, name + ': strong native confidence ' + r.confidence);
      assert.strictEqual(r.isMixed, false);
      assert.strictEqual(r.scriptProfile[0].script, c.script);
      assert.ok(r.scriptProfile[0].share > 0.95);
    } else if (name === 'tanglish' || name === 'hinglish' || name === 'romanUrdu' || name === 'romanPunjabi') {
      assert.strictEqual(r.method, 'lexical');
      assert.ok(r.confidence >= 0.62 && r.confidence <= 0.93, name + ': romanized confidence ' + r.confidence);
      assert.strictEqual(r.isMixed, false, name + ': not mixed');
      assert.strictEqual(r.scriptProfile[0].script, 'Latin');
      assert.strictEqual(r.scriptProfile[0].share, 1);
    } else if (name === 'english') {
      assert.strictEqual(r.method, 'lexical');
      assert.ok(r.confidence >= 0.72, 'English confidence ' + r.confidence);
      assert.strictEqual(r.isMixed, false);
      assert.strictEqual(r.scores[0].code, 'en');
      assert.ok(r.scores[0].share > 0.9, 'English share ' + r.scores[0].share);
    } else if (['hindi', 'marathi', 'nepali'].indexOf(name) >= 0) {
      assert.strictEqual(r.method, 'hybrid');
      assert.ok(r.confidence >= 0.9, name + ' confidence ' + r.confidence);
      assert.strictEqual(r.isMixed, false);
      assert.strictEqual(r.scriptProfile[0].script, 'Devanagari');
      // Nepali competes with three Devanagari candidates (ne/hi/mr), so a clear ~0.6+ top share is expected.
      assert.ok(r.scores[0].share > (name === 'nepali' ? 0.55 : 0.8), name + ' top share ' + r.scores[0].share);
    } else {
      // Arabic-script languages resolved via script + lexicon + markers.
      assert.strictEqual(r.method, 'hybrid');
      assert.ok(r.confidence >= 0.9, name + ' confidence ' + r.confidence);
      assert.strictEqual(r.isMixed, false);
      assert.strictEqual(r.scriptProfile[0].script, 'Arabic');
      assert.ok(r.scores[0].share > 0.5, name + ' top share ' + r.scores[0].share);
    }
  });
});

test('quick script checks: Bengali, Telugu, Kannada, Malayalam, Gujarati, Sinhala, Odia', function () {
  const quick = [
    ['bn', 'বাংলা গান', 'Bengali'],
    ['te', 'తెలుగు పాట', 'Telugu'],
    ['kn', 'ಕನ್ನಡ ಹಾಡು', 'Kannada'],
    ['ml', 'മലയാളം പാട്ട്', 'Malayalam'],
    ['gu', 'ગુજરાતી ગીત', 'Gujarati'],
    ['si', 'සිංහල ගීතය', 'Sinhala'],
    ['or', 'ଓଡ଼ିଆ ଗୀତ', 'Odia']
  ];
  quick.forEach(function (q) {
    const r = Lang.detectLanguage(q[1]);
    assertShareInvariants(r, q[0]);
    assert.strictEqual(r.code, q[0], q[0] + ' got ' + r.code);
    assert.strictEqual(r.script, q[2]);
    assert.strictEqual(r.method, 'script');
    assert.ok(r.confidence >= 0.93 && r.confidence <= 0.99, q[0] + ' confidence ' + r.confidence);
    assert.strictEqual(r.scriptProfile[0].script, q[2]);
    assert.strictEqual(r.scriptProfile[0].share, 1);
  });
});

/* ------------------------------------------------------------------ */
console.log('\n[5] internal disambiguation (Devanagari + Arabic)');

test('Devanagari defaults to Hindi when ambiguous', function () {
  const r = Lang.detectLanguage('नमस्ते दोस्तों');
  assert.strictEqual(r.code, 'hi');
  assert.strictEqual(r.method, 'hybrid');
  assert.ok(r.confidence >= 0.85, 'default Hindi confidence ' + r.confidence);
  const r2 = Lang.detectLanguage('राम');
  assert.strictEqual(r2.code, 'hi');
});

test('Marathi is recognized by function words and ळ even without the test sentence', function () {
  const r = Lang.detectLanguage('आजचा दिवस खूप सुंदर आहे आणि माझं मन प्रसन्न आहे');
  assert.strictEqual(r.code, 'mr');
  assert.ok(r.confidence >= 0.9);
  const r2 = Lang.detectLanguage('वेळ सोहळा');
  assert.strictEqual(r2.code, 'mr');
});

test('Nepali is recognized by छ/मेरो/तिमी/धेरै/अनि', function () {
  const r = Lang.detectLanguage('मेरो देश नेपाल हो, हिमाल छ र धेरै राम्रो छ');
  assert.strictEqual(r.code, 'ne');
  assert.ok(r.confidence >= 0.9);
  const r2 = Lang.detectLanguage('म तिमीलाई धेरै माया गर्छु, अनि सधैं सम्झन्छु');
  assert.strictEqual(r2.code, 'ne');
});

test('Devanagari + Latin heavily mixed flags isMixed', function () {
  const r = Lang.detectLanguage('ना ना ना ना ना ना ना ना / Na na na na na na na / बारिश के रंग');
  assert.strictEqual(r.code, 'hi');
  assert.strictEqual(r.isMixed, true, 'Latin script share is ~30%');
  assert.ok(r.scriptProfile.some(function (p) { return p.script === 'Latin'; }));
});

test('Sindhi distinctive letters are recognized even without dictionary hits', function () {
  const r = Lang.detectLanguage('ٿ ڀ ٻ ڄ ڃ ڌ ڙ ڦ ڪ ڳ');
  assert.strictEqual(r.code, 'sd');
  assert.ok(r.confidence >= 0.85, 'Sindhi marker confidence ' + r.confidence);
  const r2 = Lang.detectLanguage('ٿ ڀ');
  assert.strictEqual(r2.code, 'sd');
});

test('Pashto distinctive letters are recognized even without dictionary hits', function () {
  const r = Lang.detectLanguage('ښ ږ څ ځ ډ ټ ړ ڼ');
  assert.strictEqual(r.code, 'ps');
  assert.ok(r.confidence >= 0.85, 'Pashto marker confidence ' + r.confidence);
});

test('Arabic markers and function words beat the Urdu default', function () {
  const r = Lang.detectLanguage('هذه كلمات جميلة في الليل');
  assert.strictEqual(r.code, 'ar');
  assert.ok(r.confidence >= 0.9);
  const r2 = Lang.detectLanguage('قلبي');
  assert.strictEqual(r2.code, 'ar');
});

test('Urdu function words resolve shared Arabic-script words', function () {
  const r = Lang.detectLanguage('یہ دل کی بات ہے');
  assert.strictEqual(r.code, 'ur');
});

test('Arabic-script default is Urdu when nothing is distinctive', function () {
  const r = Lang.detectLanguage('ابتث');
  assert.strictEqual(r.code, 'ur');
  assert.strictEqual(r.method, 'hybrid');
  assert.ok(r.confidence >= 0.8, 'default Urdu confidence ' + r.confidence);
});

test('Shahmukhi Punjabi is resolved by function words (not just shared content words)', function () {
  const r = Lang.detectLanguage('تیرے نال سارے دن بیتے، کیویں وِسراں');
  assert.strictEqual(r.code, 'pnb');
  assert.ok(r.confidence >= 0.88, 'Shahmukhi confidence ' + r.confidence);
});

/* ------------------------------------------------------------------ */
console.log('\n[6] romanized Latin-script detection');

test('short ambiguous syllables -> low-confidence English fallback', function () {
  const r = Lang.detectLanguage('na na na');
  assert.strictEqual(r.code, 'en');
  assert.strictEqual(r.romanized, false);
  assert.strictEqual(r.isMixed, false);
  assert.ok(r.confidence >= 0.28 && r.confidence <= 0.32, 'confidence should be ~0.30, got ' + r.confidence);
  assertShareInvariants(r, 'na na na');
  const r2 = Lang.detectLanguage('la la la la');
  assert.strictEqual(r2.code, 'en');
  assert.ok(r2.confidence <= 0.35, 'la la la confidence ' + r2.confidence);
});

test('English with high-frequency function words stays pure English', function () {
  const r = Lang.detectLanguage('Hold me, love me, kiss me tonight / I need you here with me');
  assert.strictEqual(r.code, 'en');
  assert.strictEqual(r.romanized, false);
  assert.strictEqual(r.isMixed, false, 'not mixed: ' + JSON.stringify(r.scores));
  assert.ok(r.confidence >= 0.7, 'confidence ' + r.confidence);
  const r2 = Lang.detectLanguage('The sun in the sky has a dream for us');
  assert.strictEqual(r2.code, 'en');
  assert.strictEqual(r2.romanized, false);
  assert.strictEqual(r2.isMixed, false, 'not mixed: ' + JSON.stringify(r2.scores));
  const r3 = Lang.detectLanguage('She said that this is all we have');
  assert.strictEqual(r3.code, 'en');
  assert.strictEqual(r3.isMixed, false, 'not mixed: ' + JSON.stringify(r3.scores));
});

test('Tanglish is distinguished from English', function () {
  const r = Lang.detectLanguage('Enna da idhu, romba romba azhagu / un vizhigal en nenjil');
  assert.strictEqual(r.code, 'ta');
  assert.strictEqual(r.romanized, true);
  assert.ok(r.confidence >= 0.62);
  const r2 = Lang.detectLanguage('Yaar ival, avan manasu enna aagum');
  assert.strictEqual(r2.code, 'ta');
  assert.strictEqual(r2.romanized, true);
});

test('Tanglish diacritics and elongation normalize correctly', function () {
  const r = Lang.detectLanguage('Kaadhal en nenjil vaazhum, nilaaa nilaaa');
  assert.strictEqual(r.code, 'ta');
  assert.strictEqual(r.romanized, true);
  const r2 = Lang.detectLanguage('PookkaaaL vizhigal kaadhal paattum');
  assert.strictEqual(r2.code, 'ta');
  assert.strictEqual(r2.romanized, true);
});

test('Hinglish is distinguished from Roman Urdu and English', function () {
  const r = Lang.detectLanguage('Kya tum mujhe pyaar karte ho? Mera dil tumhare liye dhadakta hai');
  assert.strictEqual(r.code, 'hi');
  assert.strictEqual(r.romanized, true);
  assert.ok(r.confidence >= 0.62);
  const r2 = Lang.detectLanguage('Chalo suno dekho, duniya zindagi yaadein baarish saawan');
  assert.strictEqual(r2.code, 'hi');
  assert.strictEqual(r2.romanized, true);
  const r3 = Lang.detectLanguage('Mujhe pyaaaar hai tumse, meri zindagi tum ho');
  assert.strictEqual(r3.code, 'hi');
  assert.strictEqual(r3.romanized, true);
});

test('Roman Urdu wins when Urdu-specific words dominate', function () {
  const r = Lang.detectLanguage('dil-e-nadaan, mehfil, humsafar, nigah, mohabbat, khuda, tanha, juda, wafa, aashiyan');
  assert.strictEqual(r.code, 'ur');
  assert.strictEqual(r.romanized, true);
  assert.ok(r.confidence >= 0.62);
  const r2 = Lang.detectLanguage('Mehfil mein shama jalii, parwana aaya, sanam ki baatein');
  assert.strictEqual(r2.code, 'ur');
  assert.strictEqual(r2.romanized, true);
  const r3 = Lang.detectLanguage('ghazal ki shayari, dard ki dawa, tanhai ka aalam');
  assert.strictEqual(r3.code, 'ur');
  assert.strictEqual(r3.romanized, true);
});

test('Hinglish beats Urdu when Hindi grammar dominates and no Urdu-specific markers exist', function () {
  const r = Lang.detectLanguage('Mera dil kyun dhadakta hai, kya tum mujhe pyaar karte ho, suno na');
  assert.strictEqual(r.code, 'hi');
  assert.strictEqual(r.romanized, true);
  const r2 = Lang.detectLanguage('Sapne dekho, khwab sajao, duniya ko hasao, chalo gao');
  assert.strictEqual(r2.code, 'hi');
  assert.strictEqual(r2.romanized, true);
});

test('Roman Punjabi requires strong Punjabi markers, not just shared words', function () {
  const r = Lang.detectLanguage('Ki haal hai soniye? Kiven kidan, sohniye kudiye');
  assert.strictEqual(r.code, 'pa');
  assert.strictEqual(r.romanized, true);
  const r2 = Lang.detectLanguage('Gabru munda kudi naal nachdi bhangra paave, sarson phullan mehndi');
  assert.strictEqual(r2.code, 'pa');
  assert.strictEqual(r2.romanized, true);
  const shared = Lang.detectLanguage('Mera dil teri yaadon mein hai, sanam');
  assert.notStrictEqual(shared.code, 'pa', 'shared Hindi/Urdu words alone should not be Punjabi');
});

test('mixed romanized English + Hindi flags isMixed', function () {
  const r = Lang.detectLanguage('Baby mujhe pyaar hai tumse, my heart beats for you');
  assert.ok(r.code === 'hi' || r.code === 'en');
  assert.strictEqual(r.isMixed, true, 'mixed romanized should be flagged: ' + JSON.stringify(r.scores));
  assert.ok(r.scores.length >= 2);
});

test('very short unknown Latin text has modest English confidence', function () {
  const r = Lang.detectLanguage('Zyxwv qwerty');
  assert.strictEqual(r.code, 'en');
  assert.strictEqual(r.method, 'lexical');
  assert.ok(r.confidence >= 0.28 && r.confidence <= 0.55, 'unknown Latin confidence ' + r.confidence);
  assert.strictEqual(r.romanized, false);
  const one = Lang.detectLanguage('love');
  assert.strictEqual(one.code, 'en');
  assert.ok(one.confidence >= 0.4 && one.confidence <= 0.75, 'single word English confidence ' + one.confidence);
});

test('diacritics in romanized input are stripped', function () {
  const r = Lang.detectLanguage('Mujhē pyār hai, tum sē dūr nahī̃');
  assert.strictEqual(r.code, 'hi');
  assert.strictEqual(r.romanized, true);
  const r2 = Lang.detectLanguage('Nīlavu pēsum nēram, kaadhal nenjil vāzhum');
  assert.strictEqual(r2.code, 'ta');
  assert.strictEqual(r2.romanized, true);
});

/* ------------------------------------------------------------------ */
console.log('\n[7] mixed scripts & mixed romanization');

test('mixed "I love you என் அன்பே" flags mixed and reports both scripts', function () {
  const r = Lang.detectLanguage('I love you என் அன்பே');
  assertShareInvariants(r, 'mixed-en-ta');
  assert.ok(r.code === 'ta' || r.code === 'en', 'top should be Tamil or English, got ' + r.code);
  assert.strictEqual(r.isMixed, true);
  assert.strictEqual(r.romanized, false);
  assert.strictEqual(r.method, 'hybrid');
  const names = r.scriptProfile.map(function (p) { return p.script; });
  assert.ok(names.indexOf('Latin') >= 0 && names.indexOf('Tamil') >= 0);
  // Script counting includes combining marks: Latin "I love you" = 8, Tamil "என் அன்பே" = 8 (incl. virama/currkuṇam).
  approx(r.scriptProfile.find(function (p) { return p.script === 'Latin'; }).share, 8 / 16, 0.01);
  approx(r.scriptProfile.find(function (p) { return p.script === 'Tamil'; }).share, 8 / 16, 0.01);
  const codes = r.scores.map(function (s) { return s.code; });
  assert.ok(codes.indexOf('en') >= 0 && codes.indexOf('ta') >= 0);
  assert.ok(r.confidence >= 0.55 && r.confidence <= 0.92);
});

test('mixed "Baby my dil hai tera / என் அன்பே" flags mixed with mixedRoman', function () {
  const r = Lang.detectLanguage('Baby my dil hai tera / என் அன்பே');
  assertShareInvariants(r, 'mixed-hinglish-ta');
  assert.strictEqual(r.isMixed, true);
  assert.strictEqual(r.method, 'hybrid');
  const names = r.scriptProfile.map(function (p) { return p.script; });
  assert.ok(names.indexOf('Latin') >= 0 && names.indexOf('Tamil') >= 0);
  const latinShare = r.scriptProfile.find(function (p) { return p.script === 'Latin'; }).share;
  assert.ok(latinShare > 0.6, 'Latin should dominate characters: ' + latinShare);
  const codes = r.scores.map(function (s) { return s.code; });
  assert.ok(codes.indexOf('ta') >= 0 && codes.indexOf('en') >= 0);
  assert.ok(r.scores.length >= 2);
});

test('"Neon Monsoon | நிலவு பேசும்" flags mixed with Tamil + Latin profile', function () {
  const r = Lang.detectLanguage('Neon Monsoon | நிலவு பேசும்');
  assertShareInvariants(r, 'neon-monsoon');
  assert.strictEqual(r.isMixed, true);
  assert.ok(r.code === 'ta' || r.code === 'en');
  const names = r.scriptProfile.map(function (p) { return p.script; });
  assert.ok(names.indexOf('Latin') >= 0 && names.indexOf('Tamil') >= 0);
  const codes = r.scores.map(function (s) { return s.code; });
  assert.ok(codes.indexOf('ta') >= 0 && codes.indexOf('en') >= 0);
});

test('mostly-native text with a short Latin aside has a sensible top language', function () {
  const r = Lang.detectLanguage('நிலவு பேசும் நேரம் இது மழைத் துளி போலே நெஞ்சம் நனையும் (Oh yeah)');
  assert.strictEqual(r.code, 'ta');
  assert.strictEqual(r.romanized, false);
  assert.ok(r.scriptProfile[0].script === 'Tamil');
  assert.ok(r.confidence >= 0.85, 'confidence ' + r.confidence);
});

test('English-dominant line with a short native phrase flags mixed', function () {
  const r = Lang.detectLanguage('Lost in the echoes of the city sound / shadows dancing on the pavement / நிலவு பேசும் நேரம் இது');
  assertShareInvariants(r, 'mixed-en-heavy');
  assert.strictEqual(r.code, 'en');
  assert.strictEqual(r.isMixed, true);
  assert.strictEqual(r.romanized, false);
  const names = r.scriptProfile.map(function (p) { return p.script; });
  assert.ok(names.indexOf('Latin') >= 0 && names.indexOf('Tamil') >= 0);
});

test('two native scripts (Tamil + Devanagari) are flagged mixed', function () {
  const r = Lang.detectLanguage('நிலவு பேசும் நேரம் இது / बारिश के रंग बदलते जाएँ');
  assertShareInvariants(r, 'ta-hi-mixed');
  assert.strictEqual(r.isMixed, true);
  assert.ok(r.code === 'ta' || r.code === 'hi');
  assert.ok(r.scores.some(function (s) { return s.code === 'ta'; }));
  assert.ok(r.scores.some(function (s) { return s.code === 'hi'; }));
  assert.strictEqual(r.scriptProfile[0].script, 'Tamil');
});

/* ------------------------------------------------------------------ */
console.log('\n[8] counts, tokenization & edge cases');

test('word/line/unique/char counts are accurate', function () {
  const text = 'Nila pesum neram idhu / mazhaithuli pol nenjam nanaiyum / en kadhal un nenjil vaazhum';
  const r = Lang.detectLanguage(text);
  assert.strictEqual(r.wordCount, 13); // 13 words; the "/" separators are not tokens
  assert.strictEqual(r.lineCount, 1);
  assert.strictEqual(r.uniqueWords, 13);
  assert.strictEqual(r.charCount, text.length);
  const r2 = Lang.detectLanguage('na na na');
  assert.strictEqual(r2.wordCount, 3);
  assert.strictEqual(r2.uniqueWords, 1);
  assert.strictEqual(r2.lineCount, 1);
  assert.strictEqual(r2.charCount, 8);
  const r3 = Lang.detectLanguage('a\n\nb  \n');
  assert.strictEqual(r3.lineCount, 2);
  assert.strictEqual(r3.wordCount, 2);
  assert.strictEqual(r3.uniqueWords, 2);
  const r4 = Lang.detectLanguage('hi 😀');
  assert.strictEqual(r4.charCount, 4); // code points: h, i, space, emoji
});

test('Unicode combining marks and apostrophes do not split words', function () {
  const r = Lang.detectLanguage("Don't stop the music, we're dancing");
  assert.strictEqual(r.code, 'en');
  assert.strictEqual(r.wordCount, 6);
  assert.ok(r.uniqueWords === 6);
  const hin = Lang.detectLanguage('हिन्दी गीत');
  assert.strictEqual(hin.wordCount, 2);
  // Devanagari + Latin in one lyric keeps words intact.
  const mixed = Lang.detectLanguage('Tamil-என் அன்பே');
  assert.strictEqual(mixed.wordCount, 2);
});

test('Sindhi ۾ / ۽ are tokenized as words and influence detection', function () {
  const r = Lang.detectLanguage('دل ۾ آهي');
  assert.strictEqual(r.code, 'sd');
  assert.strictEqual(r.wordCount, 3);
  const s = Lang.scriptsOf('دل ۾ آهي');
  assert.strictEqual(s.arabic, 6); // دل(2) + ۾(1) + آهي(3)
});

test('scores include meaningful runner-ups for ambiguous cases', function () {
  const r = Lang.detectLanguage('dil hai tera');
  assertShareInvariants(r, 'ambiguous-latin');
  assert.ok(r.scores.length >= 2, 'hi/ur ambiguity should list candidates');
  const r2 = Lang.detectLanguage('Tamil lyrics in English letters');
  assertShareInvariants(r2, 'english-meta');
  assert.strictEqual(r2.code, 'en');
});

test('text with unsupported script only falls back safely and preserves profile', function () {
  const r = Lang.detectLanguage('Привет мир');
  assert.strictEqual(r.method, 'fallback');
  assert.strictEqual(r.confidence, 0);
  assert.strictEqual(r.code, 'en');
  assert.strictEqual(r.scores.length, 0);
  assert.strictEqual(r.scriptProfile[0].script, 'Other');
  assert.strictEqual(r.scriptProfile[0].chars, 9); // Привет(6) + мир(3)
  assert.strictEqual(r.wordCount, 2);
});

/* ------------------------------------------------------------------ */
console.log('\n[9] performance');

test('detects 500 lyric lines quickly', function () {
  const pool = [
    CASES.tanglish.text, CASES.english.text, CASES.hindi.text, CASES.hinglish.text,
    CASES.urdu.text, CASES.romanUrdu.text, CASES.punjabi.text, CASES.romanPunjabi.text,
    CASES.marathi.text, CASES.sindhi.text, CASES.shahmukhi.text, CASES.pashto.text
  ];
  const lines = [];
  for (let i = 0; i < 500; i++) lines.push(pool[i % pool.length]);
  const joined = lines.join('\n');
  // Warm up JIT + regex caches.
  Lang.detectLanguage('warm up the engine');
  const t0 = process.hrtime.bigint();
  const r = Lang.detectLanguage(joined);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log('       (500 lines, ' + r.wordCount + ' words, ' + r.charCount + ' chars in ' + ms.toFixed(1) + ' ms)');
  assert.strictEqual(r.lineCount, 500);
  assert.ok(r.wordCount > 5000, 'wordCount ' + r.wordCount);
  assert.ok(r.isMixed, 'multi-language 500-line text should flag mixed');
  assert.ok(ms < 1500, 'expected <1500ms, took ' + ms.toFixed(1) + 'ms');
});

/* ------------------------------------------------------------------ */
console.log('\n==================================================');
if (failures.length) {
  console.log(passed + ' passed, ' + failures.length + ' FAILED:');
  failures.forEach(function (f) { console.log(' - ' + f.name); });
  process.exitCode = 1;
} else {
  console.log('All ' + passed + ' tests passed.');
}
