/*!
 * Sargam Language Engine
 * Dependency-free script + language detection for South Asian & global lyrics.
 * Works as a browser global (window.SargamLang) and as a CommonJS module.
 */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  Language registry
   * ------------------------------------------------------------------ */
  const LANGUAGES = [
    { code: 'ta',  name: 'Tamil',              native: 'தமிழ்',      script: 'Tamil',      direction: 'ltr', family: 'Dravidian',  font: 'Noto Sans Tamil' },
    { code: 'en',  name: 'English',            native: 'English',    script: 'Latin',      direction: 'ltr', family: 'Germanic',   font: 'Manrope' },
    { code: 'hi',  name: 'Hindi',              native: 'हिन्दी',       script: 'Devanagari', direction: 'ltr', family: 'Indo-Aryan', font: 'Noto Sans Devanagari' },
    { code: 'ur',  name: 'Urdu',               native: 'اردو',        script: 'Arabic',     direction: 'rtl', family: 'Indo-Aryan', font: 'Noto Nastaliq Urdu' },
    { code: 'pa',  name: 'Punjabi (Gurmukhi)', native: 'ਪੰਜਾਬੀ',      script: 'Gurmukhi',   direction: 'ltr', family: 'Indo-Aryan', font: 'Noto Sans Gurmukhi' },
    { code: 'pnb', name: 'Punjabi (Shahmukhi)', native: 'پنجابی',     script: 'Arabic',     direction: 'rtl', family: 'Indo-Aryan', font: 'Noto Nastaliq Urdu' },
    { code: 'mr',  name: 'Marathi',            native: 'मराठी',       script: 'Devanagari', direction: 'ltr', family: 'Indo-Aryan', font: 'Noto Sans Devanagari' },
    { code: 'bn',  name: 'Bengali',            native: 'বাংলা',       script: 'Bengali',    direction: 'ltr', family: 'Indo-Aryan', font: 'Noto Sans Bengali' },
    { code: 'te',  name: 'Telugu',             native: 'తెలుగు',      script: 'Telugu',     direction: 'ltr', family: 'Dravidian',  font: 'Noto Sans Telugu' },
    { code: 'kn',  name: 'Kannada',            native: 'ಕನ್ನಡ',       script: 'Kannada',    direction: 'ltr', family: 'Dravidian',  font: 'Noto Sans Kannada' },
    { code: 'ml',  name: 'Malayalam',          native: 'മലയാളം',     script: 'Malayalam',  direction: 'ltr', family: 'Dravidian',  font: 'Noto Sans Malayalam' },
    { code: 'gu',  name: 'Gujarati',           native: 'ગુજરાતી',     script: 'Gujarati',   direction: 'ltr', family: 'Indo-Aryan', font: 'Noto Sans Gujarati' },
    { code: 'sd',  name: 'Sindhi',             native: 'سنڌي',        script: 'Arabic',     direction: 'rtl', family: 'Indo-Aryan', font: 'Noto Sans Arabic' },
    { code: 'ps',  name: 'Pashto',             native: 'پښتو',        script: 'Arabic',     direction: 'rtl', family: 'Iranian',    font: 'Noto Sans Arabic' },
    { code: 'ar',  name: 'Arabic',             native: 'العربية',     script: 'Arabic',     direction: 'rtl', family: 'Semitic',    font: 'Noto Sans Arabic' },
    { code: 'ne',  name: 'Nepali',             native: 'नेपाली',      script: 'Devanagari', direction: 'ltr', family: 'Indo-Aryan', font: 'Noto Sans Devanagari' },
    { code: 'si',  name: 'Sinhala',            native: 'සිංහල',      script: 'Sinhala',    direction: 'ltr', family: 'Indo-Aryan', font: 'Noto Sans Sinhala' },
    { code: 'or',  name: 'Odia',               native: 'ଓଡ଼ିଆ',       script: 'Odia',       direction: 'ltr', family: 'Indo-Aryan', font: 'Noto Sans Oriya' }
  ];

  const LANG_BY_CODE = Object.create(null);
  LANGUAGES.forEach(function (l) { LANG_BY_CODE[l.code] = l; });

  const FONT_FALLBACKS = {
    ta:  '"Noto Sans Tamil", "Latha", "Tamil Sangam MN", "Nirmala UI", sans-serif',
    en:  '"Manrope", "Inter", "Segoe UI", system-ui, -apple-system, sans-serif',
    hi:  '"Noto Sans Devanagari", "Nirmala UI", "Mangal", sans-serif',
    mr:  '"Noto Sans Devanagari", "Nirmala UI", "Mangal", sans-serif',
    ne:  '"Noto Sans Devanagari", "Nirmala UI", "Mangal", sans-serif',
    ur:  '"Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", "Noto Naskh Arabic", "Noto Sans Arabic", serif',
    pnb: '"Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", "Noto Naskh Arabic", "Noto Sans Arabic", serif',
    sd:  '"Noto Sans Arabic", "Noto Naskh Arabic", "Lateef", "Segoe UI", sans-serif',
    ps:  '"Noto Sans Arabic", "Noto Naskh Arabic", "Segoe UI", Tahoma, sans-serif',
    ar:  '"Noto Sans Arabic", "Noto Naskh Arabic", "Segoe UI", Tahoma, sans-serif',
    pa:  '"Noto Sans Gurmukhi", "Raavi", "Nirmala UI", sans-serif',
    bn:  '"Noto Sans Bengali", "Vrinda", "Nirmala UI", sans-serif',
    te:  '"Noto Sans Telugu", "Gautami", "Nirmala UI", sans-serif',
    kn:  '"Noto Sans Kannada", "Tunga", "Nirmala UI", sans-serif',
    ml:  '"Noto Sans Malayalam", "Kartika", "Nirmala UI", sans-serif',
    gu:  '"Noto Sans Gujarati", "Shruti", "Nirmala UI", sans-serif',
    si:  '"Noto Sans Sinhala", "Iskoola Pota", sans-serif',
    or:  '"Noto Sans Oriya", "Kalinga", "Nirmala UI", sans-serif'
  };

  /* ------------------------------------------------------------------ *
   *  Unicode script ranges / classification
   * ------------------------------------------------------------------ */
  const SCRIPT_KEYS = ['tamil', 'latin', 'devanagari', 'arabic', 'gurmukhi', 'bengali',
    'telugu', 'kannada', 'malayalam', 'gujarati', 'sinhala', 'odia', 'other'];
  const SCRIPT_NAMES = {
    tamil: 'Tamil', latin: 'Latin', devanagari: 'Devanagari', arabic: 'Arabic',
    gurmukhi: 'Gurmukhi', bengali: 'Bengali', telugu: 'Telugu', kannada: 'Kannada',
    malayalam: 'Malayalam', gujarati: 'Gujarati', sinhala: 'Sinhala', odia: 'Odia', other: 'Other'
  };
  const SCRIPT_TO_LANG = {
    tamil: 'ta', gurmukhi: 'pa', bengali: 'bn', telugu: 'te', kannada: 'kn',
    malayalam: 'ml', gujarati: 'gu', sinhala: 'si', odia: 'or'
  };
  const DEVANAGARI_LANGS = ['hi', 'mr', 'ne'];
  const ARABIC_LANGS = ['ur', 'pnb', 'sd', 'ps', 'ar'];
  const LATIN_LANGS = ['en', 'hi', 'ta', 'ur', 'pa'];

  const RANGES = [
    ['latin', 0x0041, 0x005A], ['latin', 0x0061, 0x007A], ['latin', 0x00C0, 0x00D6],
    ['latin', 0x00D8, 0x00F6], ['latin', 0x00F8, 0x024F], ['latin', 0x0300, 0x036F],
    ['latin', 0x1E00, 0x1EFF], ['latin', 0x2C60, 0x2C7F], ['latin', 0xA720, 0xA7FF],
    ['latin', 0xAB30, 0xAB6F], ['latin', 0xFB00, 0xFB06], ['latin', 0xFF21, 0xFF3A], ['latin', 0xFF41, 0xFF5A],
    ['devanagari', 0x0900, 0x097F], ['devanagari', 0xA8E0, 0xA8FF], ['devanagari', 0x1CD0, 0x1CFF],
    ['bengali', 0x0980, 0x09FF], ['gurmukhi', 0x0A00, 0x0A7F], ['gujarati', 0x0A80, 0x0AFF],
    ['odia', 0x0B00, 0x0B7F], ['tamil', 0x0B80, 0x0BFF], ['telugu', 0x0C00, 0x0C7F],
    ['kannada', 0x0C80, 0x0CFF], ['malayalam', 0x0D00, 0x0D7F], ['sinhala', 0x0D80, 0x0DFF],
    ['arabic', 0x0600, 0x06FF], ['arabic', 0x0750, 0x077F], ['arabic', 0x08A0, 0x08FF],
    ['arabic', 0xFB50, 0xFDFF], ['arabic', 0xFE70, 0xFEFF], ['arabic', 0x1EE00, 0x1EEFF]
  ];

  let RE_LETTER_MARK;
  let RE_LETTER_MARKS;
  let RE_TOKEN;
  try {
    RE_LETTER_MARK = new RegExp('[\\p{L}\\p{M}]', 'u');
    RE_LETTER_MARKS = new RegExp('^[\\p{L}\\p{M}]+$', 'u');
    // Tokens: letters/marks, optionally joined by apostrophes, hyphens or zero-width joiners.
    RE_TOKEN = new RegExp("[\\p{L}\\p{M}\\u06FD\\u06FE]+(?:['\u2019\\-\u200C\\u200D][\\p{L}\\p{M}\\u06FD\\u06FE]+)*", 'gu');
  } catch (e) {
    RE_LETTER_MARK = /[A-Za-z\u00C0-\u02AF\u0300-\u036F\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u097F\u0980-\u09FF\u0A00-\u0A7F\u0A80-\u0AFF\u0B00-\u0B7F\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F\u0D80-\u0DFF\uFB50-\uFDFF\uFE70-\uFEFF]/;
    RE_LETTER_MARKS = /^[A-Za-z\u00C0-\u02AF\u0300-\u036F\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u097F\u0980-\u09FF\u0A00-\u0A7F\u0A80-\u0AFF\u0B00-\u0B7F\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F\u0D80-\u0DFF\uFB50-\uFDFF\uFE70-\uFEFF]+$/;
    RE_TOKEN = /[A-Za-z\u00C0-\u02AF\u0300-\u036F\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u097F\u0980-\u09FF\u0A00-\u0A7F\u0A80-\u0AFF\u0B00-\u0B7F\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F\u0D80-\u0DFF\uFB50-\uFDFF\uFE70-\uFEFF]+(?:['\u2019\-\u200C\u200D][A-Za-z\u00C0-\u02AF\u0300-\u036F\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u097F\u0980-\u09FF\u0A00-\u0A7F\u0A80-\u0AFF\u0B00-\u0B7F\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F\u0D80-\u0DFF\uFB50-\uFDFF\uFE70-\uFEFF]+)*/g;
  }

  function rawScriptOfCP(cp) {
    for (let i = 0; i < RANGES.length; i++) {
      const r = RANGES[i];
      if (cp >= r[1] && cp <= r[2]) return r[0];
    }
    return null;
  }

  /** Return lowercase script key for a character, 'other' for unlisted scripts, or null for neutral chars. */
  function scriptOfChar(ch) {
    if (ch === null || ch === undefined) return null;
    const s = String(ch);
    if (!s) return null;
    const cp = s.codePointAt(0);
    const chStr = String.fromCodePoint(cp);
    if (cp === 0x06FD || cp === 0x06FE) return 'arabic'; // Sindhi ampersand / postposition
    const script = rawScriptOfCP(cp);
    if (script) return RE_LETTER_MARK.test(chStr) ? script : null;
    return RE_LETTER_MARK.test(chStr) ? 'other' : null;
  }

  function getScriptName(code) {
    if (!code) return '';
    const key = String(code).toLowerCase();
    if (SCRIPT_NAMES[key]) return SCRIPT_NAMES[key];
    const lang = LANG_BY_CODE[key];
    return lang ? lang.script : '';
  }

  /** Count letters & combining marks per script. All keys always present; neutral chars are skipped. */
  function scriptsOf(text) {
    const counts = {};
    for (let i = 0; i < SCRIPT_KEYS.length; i++) counts[SCRIPT_KEYS[i]] = 0;
    if (text === null || text === undefined) return counts;
    const s = String(text);
    for (let i = 0; i < s.length; i++) {
      let cp = s.charCodeAt(i);
      if (cp >= 0xD800 && cp <= 0xDBFF && i + 1 < s.length) {
        const lo = s.charCodeAt(i + 1);
        if (lo >= 0xDC00 && lo <= 0xDFFF) { cp = (cp - 0xD800) * 0x400 + (lo - 0xDC00) + 0x10000; i++; }
      }
      if (cp < 0x80) {
        if ((cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122)) counts.latin++;
        continue;
      }
      if (cp === 0x06FD || cp === 0x06FE) { counts.arabic++; continue; }
      const ch = String.fromCodePoint(cp);
      const sc = rawScriptOfCP(cp);
      if (sc) {
        if (RE_LETTER_MARK.test(ch)) counts[sc]++;
      } else if (RE_LETTER_MARK.test(ch)) {
        counts.other++;
      }
    }
    return counts;
  }

  /* ------------------------------------------------------------------ *
   *  Normalization helpers
   * ------------------------------------------------------------------ */
  const RE_LATIN_MARKS = /[\u0300-\u036f]/g;
  const RE_ARABIC_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;

  function nfc(s) { return typeof s.normalize === 'function' ? s.normalize('NFC') : s; }
  function nfd(s) { return typeof s.normalize === 'function' ? s.normalize('NFD') : s; }

  /** Normalize romanized text: strip Latin diacritics, lowercase, unify apostrophes, collapse elongation. */
  function normalizeRomanized(text) {
    if (text === null || text === undefined) return '';
    return nfd(String(text)).replace(RE_LATIN_MARKS, '').toLowerCase()
      .replace(/[\u2018\u2019\u02BC`\u00B4]/g, "'")
      .replace(/[\u200C\u200D]/g, '')
      .replace(/([a-z])\1{2,}/g, '$1')
      .replace(/\s+/g, ' ').trim();
  }

  function latinKey(tok) {
    let k = normalizeRomanized(tok).replace(/^['-]+|['-]+$/g, '');
    // Keep letters, apostrophes and hyphens only.
    k = k.replace(/[^a-z'\-\s]/g, '');
    return k;
  }
  function latinAltKey(tok) {
    const k = nfd(String(tok || '')).replace(RE_LATIN_MARKS, '').toLowerCase()
      .replace(/[\u2018\u2019\u02BC`\u00B4]/g, "'").replace(/[^a-z'\-\s]/g, '');
    return k.replace(/([a-z])\1{2,}/g, '$1$1').replace(/^['-]+|['-]+$/g, '');
  }

  function devanagariKey(tok) {
    return nfc(String(tok || '')).toLowerCase()
      .replace(/[\u200C\u200D\u093C]/g, '').replace(/[^\u0900-\u097F]/g, '');
  }

  function arabicKey(tok) {
    return nfc(String(tok || '')).replace(/[\u200C\u200D\u0640]/g, '')
      .replace(RE_ARABIC_DIACRITICS, '')
      .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627') // alef forms -> alef
      .replace(/\u0624/g, '\u0648')                       // waw with hamza -> waw
      .replace(/\u0626/g, '\u06CC')                       // yeh with hamza -> yeh
      .replace(/[\u064A\u0649]/g, '\u06CC')               // Arabic yeh / alef maksura -> Urdu yeh
      .replace(/\u0643/g, '\u06A9')                       // Arabic kaf -> keheh
      .replace(/[^\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g, '');
  }

  function tokenScript(tok) {
    const sc = scriptsOf(tok);
    let best = null, n = 0;
    for (let i = 0; i < SCRIPT_KEYS.length - 1; i++) {
      if (sc[SCRIPT_KEYS[i]] > n) { n = sc[SCRIPT_KEYS[i]]; best = SCRIPT_KEYS[i]; }
    }
    return best;
  }

  function tokenize(text) {
    if (text === null || text === undefined) return [];
    const s = String(text);
    const out = [];
    RE_TOKEN.lastIndex = 0;
    let m;
    while ((m = RE_TOKEN.exec(s)) !== null) out.push(m[0]);
    return out;
  }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function round(v, p) { const m = Math.pow(10, p || 3); return Math.round(v * m) / m; }
  function uniq(arr) { const seen = Object.create(null); const out = []; arr.forEach(function (x) { if (!seen[x]) { seen[x] = 1; out.push(x); } }); return out; }

  /* ------------------------------------------------------------------ *
   *  Lexicons (curated high-frequency markers, grammar words & content)
   *  Groups: top=3.0, strong=2.4, common=1.5, grammar=1.0, weak=0.6
   * ------------------------------------------------------------------ */
  const GROUP_WEIGHTS = { top: 3.0, strong: 2.4, common: 1.5, grammar: 1.0, weak: 0.6 };

  function lexKeyLatin(w) { return normalizeRomanized(w).replace(/^['-]+|['-]+$/g, ''); }
  function lexKeyDevanagari(w) { return devanagariKey(w); }
  function lexKeyArabic(w) { return arabicKey(w); }

  function buildLex(groups, norm) {
    const out = Object.create(null);
    Object.keys(groups).forEach(function (g) {
      const w = GROUP_WEIGHTS[g] || 1;
      const words = groups[g].split(/\s+/);
      for (let i = 0; i < words.length; i++) {
        if (!words[i]) continue;
        const k = norm(words[i]);
        if (k && !(out[k] >= w)) out[k] = w;
      }
    });
    return out;
  }

  /* ---- Marathi (Devanagari) ---- */
  const LEX_MR = buildLex({
    strong: 'आहे आहेत आहेस आहोत आहात नाही नाहीस आणि पण खूप माझं माझा माझी माझे माझ्या तुझं तुझा तुझी तुझे तुझ्या आठवणीत आठवणी आठवण गुंतलं गुंतले रात्रभर रात्री पडतो पडते पडतात तुम्ही आम्ही त्याला तिला त्यांनी त्यांना त्यांचा त्यांची त्यांचे त्याचा त्याची त्याचे तिचा तिची तिचे कसा कशी कसं कसे कुठे कधी किती म्हणून पाहिजे हवं हवे नको नका होतं होता होती होते करतो करते करतात गातो गाते गातात नाचतो नाचते येतो येते जातो जाते येईल जाईल राहील करीन जाईन येईन गाईन नाचत गात बघत ऐकत बोलत हसत रडत आठवतं विसरू विसरलं जपून सोडून धरून घेऊन येऊन जाऊन होऊन राहून पडून उठून बसून आले आली गेले गेली गेलं आलं केलं दिलं घेतलं पाहिलं बोललं हसलं रडलं नाचलं गायलं प्रेमात प्रेमाचं मनात मनाचं आठवणींचा आठवणींनी आठवतात भेटलो भेटू भेटला भेटली थोडं फार अजून आता नंतर कारण म्हणजे जर तर की ना हो बघ बघा ऐक ऐका ये या जाऊ येऊ बोल हस रड सुंदर सोनेरी गोड गोडवं मस्त भारी छान वाईट आनंद हसू अश्रू डोळ्यांना डोळ्यात डोळे स्वप्न स्वप्नं आयुष्य जगणं मरणं धरती माती रिमझिम सर सरतो राहतो राहते बसतो बसते उभा उभी उभं लागतं लागतो लागते वाटतं वाटते आवडतं आवडतो आवडते',
    common: 'मी तू ते तो ती हा ही हे आपण आम्ही तुम्ही माया आई बाबा बहीण भाऊ मित्र मैत्रीण घर गाव शहर आकाश चंद्र तारे फूल फुलं पानं झाडं नदी समुद्र डोंगर रस्ता हृदय डोळे सोबत साठी मध्ये मधे आत बाहेर वर खाली जवळ दूर पाऊस वारा सूर्य रात्र प्रेम जीवन मन काय कोण असे असा अशी तसे तसा तशी करून जाऊन येऊन होऊन पडला पडली पडलं हसत होता गात होता नाचत होता',
    grammar: 'आहे आणि नाही माझा तुझा त्याचा तिचा हा ही हे तो ती ते मी तू आम्ही तुम्ही मध्ये वर खाली साठी सोबत',
    weak: 'मन रात दिवस गीत गाणं धुन सूर ताल हसू दुःख सुख आशा निराशा प्रेम माया'
  }, lexKeyDevanagari);

  /* ---- Hindi (Devanagari) ---- */
  const LEX_HI_NATIVE = buildLex({
    strong: 'है हैं हूँ हूं मैं मुझे मुझको नहीं नही ना और लेकिन मगर क्या क्यों क्यूं कैसे कौन कब कहाँ कहां यहाँ यहां वहाँ वहां जहाँ जहां तुम तुम्हें तुमसे तुम्हारा तुम्हारी तुम्हारे आप आपका आपकी आपके हम हमारा हमारी हमारे हमें यह ये वह वो वे कि रहा रही रहे रहूँगा रहेंगे गया गई गए आया आई आए दिया दी दिए लिया ली लिए चला चली चले जाता जाती जाते आता आती आते देखो देखा देखी देखे देखना देखता देखती देखते सुनो सुना सुनी सुने सुनता सुनती सुनते बोलो बोला बोली बोले करो करता करती करते करना किया किए होता होती होते हुआ हुई हुए गुनगुनाए गुनगुनाता गुनगुनाती गुनगुनाते गुनगुनाना बदलते बदलता बदलती जाएँ जाएं जाए आएँ आएं तेरी तेरा तेरे मेरा मेरी मेरे तुमसे हमसे उससे जिससे किससे यादों यादें बारिश सपना सपने सपनों दिल धड़कन सांस साँस आँसू आंसू आँखें आंखें आँखों आंखों ख्वाब ख़्वाब ख्वाबों नींद चाँद चांद चाँदनी चांदनी सितारे सितारों सावन साँवन दुनिया ज़िंदगी जिंदगी ज़िन्दगी जिन्दगी ज़माना जमाना वक़्त वक्त लम्हा लम्हे तन्हा तन्हाई अकेला अकेली मिलना मिलते जुदा जुदाई आजा आओ गाता गाती गाते गाना गीतों ख़ुशी खुशी खुशियाँ खुशियां मुस्कान मुस्कुराता मुस्कुराती हँसी हंसी रोता रोती नाचता नाचती दीवाना दीवानी पागल बंजारा मुसाफ़िर मुसाफिर सफ़र सफर मंज़िल मंजिल रास्ता रास्ते आँखियाँ आंखियां अँखियाँ नैना साँवरिया सांवरिया खुदा ख़ुदा दुआएँ दुआएं अफ़साना अफसाना क़िस्मत किस्मत तक़दीर तकदीर नग़मा नगमा मेहफ़िल महफ़िल हमसफ़र हमदम महबूब आशिक़ आशिक चिराग़ चिराग बेवफ़ा बेवफा निगाह नज़र नजर आवाज़ आवाज आशियाना ज़मीन जमीन तूफ़ान तूफान ख़िज़ां खिजां ख़याल खयाल ख्वाहिश ख़्वाहिश आरज़ू आरजू इश्क़ इश्क मोहब्बत ग़ज़ल गजल जाएगा जाएगी जाएंगे जाएँगे होगा होगी होंगे सकता सकती सकते चाहता चाहती चाहते चाहिए चाहूँ चाहें प्यार प्यारा प्यारी प्यारे इश्क़ मोहब्बत बरसात बरखा घटा बिजली बूँदें बूंदें बूंद बूँद हवाएँ हवाएं सितारा तारों सपनों खुशबू महक चेहरा ज़ुल्फ़ जुल्फ बातें कहानी कहानियाँ नसीब अरमान तमन्ना हसरत चाहत चाह मोह माया झूम झूमता झूमती मस्ती मस्त सनम परवाना शमा मोमबत्ती वफ़ा वफा साया बदन आसमान आसमां जहान दरिया समंदर लहर मौज बुलबुल गुल गुलशन बहार पतझड़ सदी सदियों अक्स तस्वीर जुस्तजू तलब बंदगी शायरी तराना सागर जाम नहला धोया पोंछा बदला सँवरा संवरा',
    common: 'रंग रंगों रंगीन बादल बूँद हवा मौसम चंदा तारा तारे पल याद दूर पास चलो चल जाना जाना धुन साज़ सुर ताल संगीत गम ग़म दुख सुख रोना नाच राही साथी साथ संग पिया सजन बालम जान जानम जिगर रूह तन मन दुआ इबादत सजदा नमाज़ रोज़ा ईद दिवाली होली बात किस्मत नसीब अरमान तमन्ना हसरत चाहत चाह मोह माया मेहफ़िल महफ़िल सनम परवाना शमा चिराग़ चिराग वफ़ा साया बदन आसमान जहान दरिया समंदर लहर मौज बुलबुल गुल गुलशन बहार सदी अक्स तस्वीर तलब तराना सागर जाम काजल बिंदिया पायल चूड़ी चुनरी दुपट्टा रेशम सोना चांदी झूम नगमा सरगम सरगम आशिक़ आशिक महबूब हमसफ़र हमदम शायरी ग़ज़ल गजल इश्क़ इश्क मोहब्बत खुदा ख़ुदा',
    grammar: 'का की के को से में ने पर और यह वह ये वो कि जो तो भी ही ना नहीं मत यहाँ वहाँ जहाँ कब क्या क्यों कैसे कौन मैं तुम आप हम वह वे इस उस इन उन जिस जिसे जिन्हें किस किसे किसने सब कुछ कोई हर अपना अपनी अपने मेरा मेरी मेरे तेरा तेरी तेरे हमारा हमारी हमारे तुम्हारा तुम्हारी तुम्हारे',
    weak: 'मन रात रातें रातों दिन दिल प्रेम प्यार गीत गाना धुन सूर ताल हँसी आँसू खुशी ग़म दुख सुख आशा निराशा सपना यादें यादों'
  }, lexKeyDevanagari);

  /* ---- Nepali (Devanagari) ---- */
  const LEX_NE = buildLex({
    strong: 'छ छैन छन् छु छौं छौ छन म मेरो मेरी मेरा तिमी तिम्रो तिम्री तिम्रा तपाईं हामी उनी उनको उसको यो त्यो अनि धेरै गर्छु गर्छौं गर्छ गर्छिन् गर्छन् गर्ने गरे गर्यो गरिन् भयो भए भइन् हुन्छ हुन्न थियो थिए थिई लाग्छ पर्छ आउँछ आउछ जान्छ बस्छ खान्छ पिउँछ सुन्छ हेर्छ भन्छ रुन्छ हाँस्छ नाच्छ गाउँछ छैनौं छैनन् नभए नहुने नगर नगर्नु तिमीलाई मलाई हामीलाई उसलाई उनलाई आफ्नो आफैं आफै कहाँ कहिले किन कसरी कस्तो कति यति उति जति जस्तो जुन जसले जो जे केही कोही सबै साह्रै निकै एकदम अलिकति थोरै बिस्तारै छिटो राम्रो नराम्रो प्यारो मीठो रमाइलो गाउँछौं गाऊँला नाचौंला हाँसौंला रमाउँला बाँचौंला गर्दै गर्दा गरेर हुँदै भएर आएर गएर लागेर बसेर उठेर सुतेर हेरेर सुनेर भनेर रोएर हाँसेर नाचेर गाएर बाँचेर मरेर सम्झेर बिर्सेर भेटेर',
    common: 'माया सपना सपनाहरू आँखा आँसु घाम पानी हावा आकाश धर्ती माटो फूल फूलहरू तारा चन्द्रमा जून साथी साथीहरू भाइ दिदी आमा बुबा घर गाउँ शहर बाटो डाँडा हिमाल पहाड नदी खोला समुद्र जीवन जिन्दगी संसार दुनियाँ सम्झना सम्झनाहरू बिर्सनु बिर्से भेट भेटौं भेट्न मायालु गीत गीतहरू धुन सुर ताल बाँसुरी मादल सारंगी नाच नाच्न गाउन हाँस्न रुन बाँच्न मर्न आउन जान बस्न उठ्न सुत्न खान पिउन हेर्न सुन्न भन्न गर्न हुने गरेको गरेकी आएको आएकी गएको गएकी भएको भएकी रहेको रहेकी लागेको परेको पाएको दिएको लिएको आउने जाने भन्ने देख्ने सुन्ने तातो चिसो ठूलो सानो अग्लो होचो लामो छोटो नयाँ पुरानो रातो नीलो सेतो कालो हरियो पहेँलो गाढा हल्का तर तथा वा अथवा किनकि त्यसैले यसैले यदि भने यी ती यहाँ त्यहाँ कहाँ जहाँ अहिले अब पछि अगाडि पछाडि माथि तल भित्र बाहिर नजिक टाढा सँग लागि बिना सहित देखि सम्म बाट मा लाई ले द्वारा को की का हरू प्रेम रात दिन मन',
    grammar: 'को की का मा लाई ले बाट देखि सम्म सँग लागि र अनि तर यो त्यो यी ती छ छन् छैन हो हुन्छ थियो थिए',
    weak: 'मन रात दिन गीत गाना धुन सुर ताल प्रेम माया सपना आँखा आँसु हाँसो खुशी दुःख सुख आशा'
  }, lexKeyDevanagari);

  /* ---- Urdu (Arabic script) ---- */
  const LEX_UR = buildLex({
    top: 'ہے ہیں میں تم آپ کہ اور سے کا کی کے کو نہیں یہ وہ ہم تو نے بھی ہی پھر پر پہ کیا کیسے کیوں کب کہاں یہاں وہاں جہاں کبھی ہمیشہ اب تب جب مگر لیکن اگر کیونکہ اسلیے یوں یونہی بس کوئی کچھ سب ہر اپنا اپنی اپنے اس ان مجھے مجھ تجھے تجھ اسے انہیں ہمیں تمہیں تمہارا تمہاری تمہارے میرا میری میرے تیرا تیری تیرے ہمارا ہماری ہمارے آپکا آپکی آپکے جس جسے جنہیں کس کسے کنہیں مرے ترے ہو ہوں ہوگا ہوگی ہوں گے تھا تھی تھے تھیں رہا رہی رہے رہوں رہیں چاہیے چاہتا چاہتی چاہتے سکتا سکتی سکتے کرتا کرتی کرتے کرنا کرو کریں کرے کیا کریں گے گا گی دیں دیا دی دیے لیا لی لیے لینا دینا دیتا دیتی دیتے لیتا لیتی لیتے جاتا جاتی جاتے جانا آتا آتی آتے آنا دیکھو دیکھا دیکھی دیکھے دیکھنا دیکھتا دیکھتی دیکھتے سنو سنا سنی سنے سننا سنتا سنتی سنتے کہو کہا کہی کہے کہنا بولے بولا بولی بولو روتا روتی روتے رونا رویا روی ہنستا ہنستی ہنستے ہنسا ہنسی ہنسو گاتا گاتی گاتے گانا گایا گائی گائے چلتا چلتی چلتے چلنا چلو چل آتا جاتا اٹھتا اٹھتی اٹھتے بیٹھا بیٹھی بیٹھے بیٹھنا کھڑا کھڑی کھڑے رکتا رکتی رکتے ٹھہر ٹھہرو ملا ملا ملا ملی ملے ملنا ملتا ملتی ملتے ملاتا ملاتی ملاتے رکھا رکھی رکھے رکھنا دیکھو سنو کہو',
    strong: 'محبت عشق خدا دعا وفا بیوفا بےوفا نگاہ نگاه نظر زلف زلفیں صنم محفل محبوب عاشق عاشقہ پروانہ شمع چراغ ہمسفر ہمدم گفتگو بےقرار قرار باتیں بات کہانی افسانہ فسانہ کہانیاں تقدیر قسمت نصیب ارمان تمنّا تمنائے حسرت چاہت آرزو خواہش جستجو طلب بندگی عبادت سجدہ نماز روزہ عید دھڑکن دھڑکنیں سانس سانسیں آنکھ آنکھیں آنکھوں آنسو اشک زخم زخموں درد دکھ غم سکھ خوشی خوشیاں مسکراہٹ مسکان تنہا تنہائی اکیلا اکیلی جدائی جدا نگاہیں شام صبح سویرا موسم بادل بادلوں بارش برسات ساون بوند بوندیں بوندوں بجلی گرج ہوائیں ہواؤں چاندنی دھوپ سایہ درخت پتے پھول پھولوں کلی کلیاں خوشبو مہک تتلی پرندہ پرندے چڑیا چڑیاں بلبل کبوتر ندیا ندی دریا سمندر کنارے ریت مٹی دھرتی زمین وطن دیس پردیس گاؤں قصبہ شہر گلی گلیوں کوچہ بازار محلہ آنگن دہلیز چھت دیوار دروازہ کھڑکی بستر تکیہ چادر نیند سپنا سپنے سپنوں خواب خوابوں خیال خیالوں یاد یادیں یادوں پل لمحہ لمحے وقت ساعت صدی صدیوں عکس تصویر تصویریں شاعر شاعری غزل غزلیں داستان روایت حکایت افسانے محبوبہ معشوق عاشقوں وفادار سنگدل ظالم ظلم ستم ستمگر فریاد انصاف عدل فیصلہ گواہ قاضی مسیحا شفا دوا علاج بیمار مرض دارو زہر شہد جام پیالہ پیالے ساقی مے مےکدہ مےخانہ نشہ نشے مستی مست سرور کیف کیفیت حال احوال ماجرا معجزہ کرامت فرشتہ فرشتے شیطان جنت دوزخ آخرت بخت اتفاق حادثہ ماضی مستقبل تاریخ عہد سال مہینہ ہفتہ دوپہر سہ نصف رات راتیں راتوں دن دناں چاند تارا تارے ستارے ستاروں فلک افق آسمان آسماں جہان صحرا صحراؤں ریگستان ساحل جزیرہ کشتی ناؤ ملاح طوفان لہر لہریں موج موجیں سفر مسافر قافلہ کارواں رہبر رہنما رفیق دوست دشمن یار یاروں رستہ رستے راستہ راستے راہ راہیں منزل منزلیں کنارہ فاصلہ فاصلے قربت نزدیک قریب دور بھیڑ ہجوم رش میلہ جنگل پہاڑ پہاڑوں وادی وادیوں چشمہ آبشار جھیل کنواں چراغ شعلہ شعلے انگارہ چنگاری راکھ دھواں دھند دھول پانی ہوا سرد گرم ٹھنڈ گرمی سردی بہار خزاں پتجھڑ گھٹا کڑک چمک رنگت رنگین رنگوں جلوہ جلوے چہرہ چہرے رخ رخسار کنگھی پلک پلکیں ہونٹ ہونٹوں دانت ہاسے ہاسا رویا روی گایا گائی گائے نغمہ نغمے نغمات گیت گیتوں دھن ساز سر تال سرو سُر سنگیت موسیقی راگ راگیں بانسری طبلہ سارنگی سرود نعرہ صدا آواز آوازیں صوت گونج بازگشت خاموشی خاموش شور ہنگامہ کہرام چیخ پکار آہ آہیں سسکی سسکیاں نالہ نوحہ ماتم جنازہ قبر مزار ولی پیر مرشد امام ملا درویش فقیر قلندر صوفی عارف مستانہ مستانے سرمست سرشار محو غرق غرقاب دھنک قوس قزح جھرمٹ جھلمل جھلملاتا جھلملاتی جھلملاتے ٹمٹماتا ٹمٹماتی ٹمٹماتے چمکتا چمکتی چمکتے دمکتا دمکتی دمکتے مہکتا مہکتی مہکتے کھلتا کھلتی کھلتے مچلتا مچلتی مچلتے بلبلاتا بلبلاتی بلبلاتے لہراتا لہراتی لہراتے رلاتا رلاتی رلاتے ہنساتا ہنساتی ہنساتے جگمگاتا جگمگاتی جگمگاتے گونجتا گونجتی گونجتے مچلتا گھبراتا گھبراتی گھبراتے شرما شرماں شرماۓ شرماے شرما‌ئے',
    common: 'دل پیار چاند رات خواب بارش بھر چلو آجا جانا دھڑکن سفر سفر محبت پیارا پیاری پیارے دوست یار ساتھ ساتھی زندگی دنیا زمانہ جنوں سکوں قرار سکون دھن گیت گانا ساز دھواں ہوا پانی گھر لوگ راتوں لمحے لمحہ گھڑی',
    grammar: 'کا کی کے کو سے میں نے پر پہ تک اور یا مگر لیکن کہ کہ اگر تو بھی ہی نہ نہیں ہے ہیں ہوں تھا تھی تھے گا گی گے اس ان جس جن کسی کوئی کچھ سب ہر'
  }, lexKeyArabic);

  /* ---- Punjabi Shahmukhi (Arabic script) ---- */
  const LEX_PNB = buildLex({
    top: 'ساڈی ساڈا ساڈے ساڈیاں تہاڈی تہاڈا تہاڈے تہاڈیاں تہانوں سانوں مینوں تینوں اوہنوں اوہدا اوہدی اوہدے اوہناں اے نیں سی سن دا دی دے دیاں نوں نال نالوں وچ وچوں تے کیوں کیویں کیوی کڈی کڈ کدے کتھے کتھوں کہڑا کہڑی کہڑے جہڑا جہڑی جہڑے جیہڑا جیہڑی جیہڑے جیہنا جیہنی جیہنے جیدا جیدی جیدے جنا جنی جنے کیہ ککھ کجھ کج سبھ سارے ساری سارا ساریاں سوہنی سوہنا سوہنے سوہنیاں سونی سونے سونا مٹھے مٹھی مٹھا مٹھیاں دھرتی دھرتیاں گاؤ گانا گاندا گاندی گاندے گایا گائی گائے ویکھو ویکھ ویکھدا ویکھدی ویکھدے وکھدا وکھدی وکھدے ویکھاں ویکھے وسراں ویسراں وسرے وسرنا وسردی وسردا بیتے لنگھے لنگھی لنگھیا آئے آئی آیا گئے گئی گیا رہے رہی رہا رہنا رہندا رہندی رہندے ہویا ہوئی ہوئے ہوندا ہوندی ہوندے کردا کردی کردے کردیاں کرنا کرو کر کریں کراں کرے نچدی نچدا نچدے نچنا نچ نچو نچاں گاؤندا گاؤندی گاؤندے ہسنا ہسدا ہسدی ہسدے ہسی ہس ہسو رونا روندا روندی روندے رویا روی رؤ بولنا بولدا بولدی بولے بولا بولی کھیڈنا کھیڈدا کھیڈدی کھیڈدے کھیڈ پنڈ پنڈاں کھیت کھیتاں فصل فصلوں مٹی دیس پردیس پردیسی وطن گلی گلیاں پینڈا پینڈے نیڑے کول کولے جٹ جٹاں جٹی گبرو گبھرو منڈا منڈے منڈیاں کڑی کڑیاں کڑیا نئیں نہیں نا مت ہووے ٹھیک اچھا چنگا چنگی چنگے ودھیا واہ واہوا غضب کمال کیہڑا کیہڑی کیہڑے کیونکہ جیویں جیوں اویں اوویں ایویں ہولی ہولیں ہولا چھیتی چھیتا دیر گھر گھراں ماں پیو باپ بھائی بھین بھیڑا بھیناں دادی نانی ماما چاچا مامی پتر پتراں دھی دھیاں بیوی شوہر متر متراں سنگتی سنگتیاں ڈھول ڈھولک ڈھولکی بھنگڑا بھنگڑے جھمر جھومر تمبی بولی بولیاں ٹپے ٹپاں مہندی ویاح ویاہ شادی شادیاں سہرا سہرے کنگھی پٹ پٹیاں گیت گیتاں',
    common: 'دل رات راتیں راتوں چاند چاندنی پیار عشق محبت یار یاراں یارا ویر سجن سجنے سجنا سجنوں دلبر دلدار دلربا صنم ساجن رانجھا رانجھے ہیر ہیراں مرزا ماہی ماہیا ماہیے جی جند جان جانی زندگی جیون جہان جہاں دنیا زمانہ زمانے تقدیر قسمت نصیب نصیبا خواب سپنے سپنا سپنوں نیند نین اکھ اکھاں اکھیاں نیناں نظارہ نظارے صورت شکل رنگ رنگاں رنگین جلوہ جلوے چہرہ چہرے زلف زلفاں شام صبح سویرے سورج چن چننا چنی تارے تارا تاروں ستارے ستاروں بادل بدر بارش برسات ساون پانی ہوا ہواواں موسم سردی گرمی بہار خزاں پھل پھلاں پھول تتلیاں پتنگ سکھ دکھ خوشی خوشیاں غم زخم درد شہر شہراں راہ راہواں دور دوری پاسے پاسیاں پہر پہراں دن دناں تیرے میرا میری میرے تیرا تیری پنجاب پنجابی',
    grammar: 'دا دی دے نوں نال وچ تے اے نیں سی سن کا کی کے توں توں تیرا میری تیرے ساڈا ساڈی ساڈے'
  }, lexKeyArabic);

  /* ---- Sindhi (Arabic script) ---- */
  const LEX_SD = buildLex({
    top: '۾ ۽ آهي آهن آهين آهيان آهيون هو هوءَ هئا هئي هئاسين ٿو ٿي ٿا ٿيون ٿيندو ٿيندي ٿيندا ڪيو ڪئي ڪيا ڪندو ڪندي ڪندا ڪرڻ ڪجانءِ پيا پي پيون پوندو پوندي پوندا نه نٿو نٿي نٿا ناهي نا هو جو جي جا جيڪي جنهن جنهنکي جيڪو جيڪا جنھن ٿو تنهنجي تنهنجو تنهنجي منهنجي منهنجو منهنجي اسان اسانجي اسانکي توهان توهانجي هن هن جو ڪهڙو ڪهڙي ڪهڙا ڇو ڪيئن ڪٿي ڪڏهن هاڻي پوءِ پڻ به کي ۾ کان تائين سان لاءِ لاء هڪ ڪو ڪا ڪجهه سڀ ڪيترو ڪيتري گهڻو گهڻي گهڻا گھڻو گھڻي وڌيڪ گهٽ سٺو سٺي سٺا ڏکيو ڏکئي پيارو پياري پيارا سهڻو سهڻي سهڻا',
    strong: 'دل ياد بيقرار قرار محبت عشق پيار چنڊ رات راتيون خواب سفر دنيا زمانو زندگي حياتي موت زخم درد خوشي غم اُميد اميد خوابون اکيون اکين دلبر دلربا سانوڻ برسات برکا مينهن وسندڙ وسي وسن ٿي وسي ٿي وسندو وسندي گونج گونجندو گونجندي گيت ڳالهيون ڳالهه ڪهاڻي ڪهاڻيون ڪلام شاعري غزل نظم راڳ راڳڻي سر ساز تار تال ڌن سنگيت نغمه نغمي آواز سدا سدائين هميشه ڪڏهن ڪڏهن به وري موٽ موٽي ماڳ پنڌ پنڌڙي پانڌي مسافر راھ رستو رستا منزل ڪنارو ساحل سمنڊ درياءُ درياھ لهر لهرون موجون طوفان واءُ هوا بادل بادلڙا بوند بوندون پاڻي پاڻيءَ ڌرتي زمين آسمان آڪاش تارا تارو سج چنڊڙو چانڊوڪي اونداھ اونداهي اجبال جبل ڪوهه صحرا ريگستان باغ باغن گل گلن ٻوٽا ٻوٽي وڻ وڻن پکي پکين پکيڙون چڪور ڪبوتر مور طوطو تتلي تتليون پوپٽ پوپٽون ڦوٽو ڦوٽا ڦول ڦولن خوشبوءِ خوشبو مھڪ مہڪ مٺاس مٺو مٺي مٺا ڪڙو ڪوڙو کوڙو سهڻي سهڻو سهڻا سهڻيون سهڻائي خوبصورت پيارو پياري پيارا ننڍڙو ننڍڙي وڏو وڏي ڏاڍو ڏاڍي گهڻو گھڻو گهٽ اڪيلو اڪيلي تنهائي اڪيلائي دور دوري ويجهو ويجھو پاسي پاسي ۾ پري پريءَ ور ورهيه سال مهينا هفتا ڏينهن راتيون صبح شام ساجهر سنڌ سنڌي سنڌڙي سنڌڙيءَ ڪوئي ڪا ڪجهه سڀ ڪيترا وڏا ننڍا اوھان اسان جو جي ۾ ۽ کي کان سان لاءِ',
    common: 'دل ياد پيار محبت عشق چنڊ رات خواب دنيا زندگي خوشي غم اکيون پاڻي هوا بادل بارش ساگر درياء سمنڊ لهر ڌرتي آسمان تارا سج سوجهرو اونداهي گيت ڌن سر ساز تال آواز گونج راڳ ڪهاڻي ڳالهه ڳالهيون ڪلام شاعري غزل نظم سفر مسافر منزل رستو راهه'
  }, lexKeyArabic);

  /* ---- Pashto (Arabic script) ---- */
  const LEX_PS = buildLex({
    top: 'دې زه ته څه مې نه سره يم يې يو يوه یو د ده دا هغه چې چي څوک څنگه ولې ځکه نو خو هم بيا بيا اوس نن سبا ژوند ډېر ډېره ډېرې لږ څومره دلته هلته چېرته کله څرنگه څنګه زما ستا زموږ ستاسو دهغه دغه دوی موږ تاسو خپل خپله خپلې خپلو ټول ټوله ټولې هر هره هرې نور نوره نورې بل بله بلې لومړی لومړۍ وروستی وروستۍ غټ غټه غټې کوچنی کوچنۍ کوچنې ښه ښې بد بدې ګران ګرانه ارزانه تود سړه نوی نوي زوړ زاړه ښکلی ښکلې ښکلي خوږ خوږه تريخ تروې',
    strong: 'ښکلی ښکلي ښکلا مينه مینه خوښي خوښۍ خوښ خواشيني خواشیني خپه خپګان ژړا ژړل خندا خندل سندرې سندره سندرغاړی سندرغاړې غزل شعر شاعرۍ کيسه کيسې افسانه داستان ژبه ژبې پښتو پښتون پښتانه وطن خاوره خاورې ځمکه ښار کلي کليوال کور کورونه ماڼۍ جګړه سوله مینه لمر سپوږمۍ ستوري ستوری اسمان زمکه سيند سيندونه سیند سیندونه وياله وادي ځنګل ځنګلونه غر غرونه ډګر دښته صحرا باران ورځې شپې ماښام سهار ماسپښين نيمګړې ژمي پسرلی اوړی منی باد باران واوره يخ تودوخه اور اوبه ډوډۍ چای مېلمه مېلمستيا مبارکي روغبړ پوښتنه ځواب خبرې خبره کيسه کيسې نوم نومونه زړه زړونه سترګې سترګه لاس لاسونه پښې پښه سر خوله غوږ غوږونه وېښتان مخ ږيره',
    common: 'ژوند مينه خوښي غم درد زړه سترګې لاس کور کلي ښار وطن اسمان لمر سپوږمۍ ستوري ځمکه اوبه اور باد باران واوره سيند غر ځنګل دښته سهار ماښام شپه ورځ ژمي پسرلی اوړی منی سندره غزل شعر کيسه افسانه نوم خبره خبرې مېلمه مبارکي روغبړ',
    grammar: 'د په تر څخه لپاره سره او يا خو نو چې چي دا هغه زه ته موږ تاسو دوی يم يې ده'
  }, lexKeyArabic);

  /* ---- Arabic (Arabic script) ---- */
  const LEX_AR = buildLex({
    top: 'في من على إلى الى عن مع هذا هذه ذلك تلك هؤلاء الذي التي الذين اللاتي أنا انا أنت انت أنتِ أنتم أنتن أنتما نحن هو هي هما هم هن كنت كان كانت كانوا يكون تكون ليس ليست لا ما لم لن إن أن إذا لأن كما عندما حيث هناك هنا الآن بعد قبل أثناء خلال حول ضد بدون عند لدى عبر نحو بسبب لكن أو ثم قد كل بعض بين تحت فوق أمام خلف يوم ليلة يا',
    strong: 'قلبي قلب حب حبيب حبيبي حبيبتي حبك عشق غرام شوق حنين دمعة دموع عين عيون عيناك وجه شعر يد يديك أيام زمان عمر حياة موت فرح حزن أمل حلم أحلام ذكرى ذكريات طريق بيت دار وطن مدينة شارع ليالي ضوء نور ظلام ظلمة مطر شتاء صيف ربيع خريف زهرة ورد طير طيور غناء أغنية أغاني موسيقى لحن صوت كلمة كلمات حكاية قصة سلام وداع لقاء انتظار سعادة وحدة غربة صوتك اسمك اسمك عمري روحي الله رب صلاة دعاء قمر قمرية جميلة حلوة كبير صغير قريب بعيد طويل قصير جديد قديم أحمر أزرق أبيض أسود أخضر أصفر ذهبي فضي أحبك أحب أشتاق أريد أتمنى أتذكر أنسى تعال تعالي اذهب ابقى معي مني عني إليك عليك فيك منك لك له لها بنا بكم نعم ربما أيضا جدا فقط سوف سأحب سأبقى سأعود سأنتظر قلوب عيوني حياتي منايا أشواقي لياليك ليالينا هواك لقاك بعدك قربك جرح جروح شفا دواء دوا علاج فراق لقاء وصال خيانة غدر وفاء إخلاص صبر دموع ابتسامة ضحكة همسة نسمة نسيم عاصفة رعد برق ثلج صقيع رمال رمل بحر بحور محيط موجة موج شاطئ جزيرة مركب قارب شراع صياد غروب شروق فجر ضحى ظهر عصر أصيل مغرب منتصف الليل نجوم كوكب سماوات أرض تراب طين جبل جبال وادي وديان صحراء واحة نهر أنهار نبع بئر شجرة أشجار أوراق زهور أزهار فراشة فراشات عصفور عصافير حمامة بلبل غزال ظبي ريم أسد نمر ذئب حصان خيل جمل ناقة غيوم سحاب غيث وابل رذاذ ندى طل قوس قزح',
    common: 'قلب حب حبيب حبيبة عشق شوق دمعة عين وجه يد يوم ليلة زمان عمر حياة موت فرح حزن أمل حلم ذكرى طريق بيت وطن مدينة شارع ضوء نور ظلام مطر شتاء صيف ربيع خريف زهرة ورد طير أغنية موسيقى لحن صوت كلمات قصة سلام وداع لقاء انتظار سعادة وحدة غربة قمر نجم نجوم بحر موج شاطئ ليل نهار شمس سماء أرض',
    grammar: 'في من على إلى عن مع هذا هذه ذلك تلك الذي التي الذين أنا أنت نحن هو هي هم كان كانت يكون تكون ليس لا ما لم لن إن أن إذا لكن أو ثم قد كل بعض بين تحت فوق يا و'
  }, lexKeyArabic);

  /* ---- English (Latin) ---- */
  const LEX_EN = buildLex({
    grammar: "a an the and or but if of to in on at by for with from into onto about as is am are was were be been being have has had do does did will would shall should can could may might must i me my mine myself you your yours yourself he him his himself she her hers herself it its itself we us our ours ourselves they them their theirs themselves this that these those there here where when why how what which who whom whose not no nor so than then too very just only also ever never always sometimes again once all any both each few more most other some such own same up down out off over under above below between through during before after while until because though although since unless yes yeah oh ooh ah hey gonna wanna gotta don't can't won't i'm i've i'll i'd you're you've you'll you'd we're we've we'll we'd they're they've they'll they'd he's she's it's that's there's what's isn't aren't wasn't weren't haven't hasn't hadn't doesn't didn't couldn't wouldn't shouldn't let's ain't",
    strong: "love heart hearts night nights light lights shadow shadows dream dreams dreamer rain raining dancing dance danced dancer chasing chase city cities echoes echo lost home fire desire forever together tonight lonely loneliness memories memory tears smile smiles sky skies stars moon sun world life time eyes hands touch feel feeling feelings falling fallen rise rising burn burning breathe breathing waiting walking run running fly flying streets street pavement neon golden silver silence silent whisper whispers screaming scream hollow empty broken healing waves ocean sea river wind breeze storm thunder lightning morning evening midnight sunrise sunset yesterday tomorrow today goodbye farewell hello darling stay leave gone miss missing need want know think believe remember forget hold holding keep keeping coming take taking give giving make making saying tell telling hear hearing listen listening see seeing watch watching find finding looking look stand standing hanging spinning turning around upside inside outside underneath beside behind ahead across along among against without within upon toward towards every everything nothing something anything someone anyone everyone nobody somewhere anywhere everywhere nowhere butterfly butterflies flower flowers garden summer winter autumn spring cloud clouds mountain mountains valley desert island boat ship road roads bridge train sunshine moonlight starlight heartbeat heartbeats alive awake asleep afraid brave strong weak young old beautiful pretty crazy magic magical miracle heaven paradise angel devil ghost monster hero queen king prince princess baby honey sugar sweetheart lover lovers friend friends enemy brother sister mother father child children boy girl woman man people stranger strangers story stories song songs melody music rhythm radio record mirror picture photograph letter letters message telephone window door walls wall room house bedroom kitchen beach tide horizon hurricane tornado earthquake volcano galaxy universe planet planets rocket airplane highway motel hotel monsoon lost",
    common: "go goes going went come comes came get gets got getting let lets put puts say says said told heard saw seen looked wanted needed knew known thought felt found gave given took taken made kept kept left held brought bought waited walked talked spoke spoken sing sang sung play played loved lived died dead sleep slept wake woke dreamed dreamt cry cried laugh laughed laughed kissed touched moved turned burned burnt fell flew flown ran swim swam write wrote written read draw drew paint painted listened watched followed lead led stayed stood sat lay waiting started stopped changed broke broken fix fixed open opened close closed lose win won try tried call called ask asked answer answered remembered forgot forgotten hoped wished prayed saved healed helped learned taught showed shown hide hid hidden chased caught reached missed met returned arrived carried wore worn drive drove driven ride rode ridden climb climbed jump jumped shouted sighed smiled laugh laughter joy pain hurt fear anger hope faith trust truth lies secret secrets promise promises wish wishes prayer prayers angels sins soul souls spirit mind body skin bones blood veins breath face lips mouth hair fingers arms shoulders back legs feet dark darkness bright color colours colors red blue green yellow black white gold grey gray purple pink orange cold hot warm cool ice snow rainy stormy windy cloudy sunny starry golden silver lonely lovely softly slowly quickly gently quietly loudly wildly freely deeply truly really maybe perhaps almost enough away near far close outside home house room door window wall floor ceiling bed chair table mirror picture book page paper pen phone story tale music tune rhythm beat sound voice noise words line lines verse chorus rhyme poem poetry singer writer fighter stranger traveler traveller lane avenue hill hills forest tree trees leaf leaves rose field fields grass earth ground stone rock sand dust mud air flame smoke ash water wave waves sail anchor harbor harbour lighthouse sunlight daylight daytime nightfall rainstorm rainbow thunderstorm snowflake bird birds fish wolf lion tiger horse eagle snake spider cat dog puppy kitten",
    weak: "oh yeah ah mm hmm"
  }, lexKeyLatin);

  /* ---- Tanglish / Romanized Tamil (Latin) ---- */
  const LEX_TA = buildLex({
    top: "thamizh tamil senthamizh kadhal kaadhal kathal kaathal anbu anbae anbe nenjil nenjam nenjame nenjukkul mazhaithuli mazhai mazha mazhaithuli nilavu nilave nilavae vaanam boomiyil ulaginil vaanavil vennila thalaivan thalaivi thala thalaiva thalaivi thozha thozhan thozhi thozhiyae thozhanae kannamma iniyavale azhagae azhagu vaazhkai vaazha vaazhum vazhkai vazhum eppadi epdi eppozhu irukku iruken irukom irundhu vendam vendaam venum vaenum podhum konjam romba samayal sooriyan chandiran thamarai kaatru thendral pookkal thuli minnal neruppu kamban sangam pannu pannuven pannalam pannanum panna panniten pannita pannina pannunga pannungal panniduven pannidu pannirukken pannirukka pannirukku pannala senju senja senjiten senjirukken senjirukan senjirukka senjirukku senjunga seiya seiyum seiven seivaen seiyala seiyanum seiyunga seiyungal seiyadhu seivom seiyalam seiyapada seiyapadum seiyalaam seiyaadha seivadhu",
    strong: "pesum pesava pesu pesuren pesalaam pesala paarkiren paarkiraen paarkkum paarkka paarka paarkkalaam paarthu paarthaen paartha paakuren paakalam paaru paakka kekkuren kaekkuren ketkuren kekkum kekka kaekkum kaekka kaettu kaettaen kaetta kettaen ketta nanaiyum nanaiyudhu nanaiyum neram neram idhu adhu edhu etho ethuvum ethuvume edhuvum oru rendu moonu naalu anju aaru ezhu ettu onbadhu pathu nooru aayiram intha antha indha andha enna yen yaen yaar naan nee avan aval ival ivan un en nam namma ungal engal unga enga ange ingae inga eppo eppavum eppothum ippozhudhu ippadi ipdi appadi apdi ippo ippudu appo appudu aana aanal alla illai illa aagum azhagae iniyavale ponnu paiyan iravu pagal kaalam thooram arugil sollum solven sirikkum azhugiren theeyin thee punal alai alaigal kaanal poigal unmai nambikkai pasam nesam roja then malargal kadal malai vizhi vizhigal kangal kanavu nila isai paatu paattum paadal paadum paada paadava paadu ellam ellame unnai ennai unakku enakku enakku unaku avalukku avanukku yenakku idhayam idhaya ithayam ithayame irudhayam manam manasu maname manasa manasukkul uyir uyire uyirae poo poove poovae serndhu sendru vandhu pogum poga poganum varum vara varanum vaanga poonga vaa po paaru thoongu ezhundhu saappidu saapdu padu pada paadu aadu aadava odi nadandhu nillu nilai mudiyum mudiyala mudiyadhu theriyum theriyala puriyum puriyala ellorum ellarum yaarum yaarume onnum onnume eppavum ippothu appothu",
    common: "kaalai maalai mudhal kadaisi melum pinbu munbu innum innoru matrum endru enum pola pol poal mathiri maadhiri thaan dhaan kooda koodave mattum matum vendi theriyum puriyum irukka irukkum irukira irukiraen irukiren irukanga irundha poganum varanum vaa poo paakalam paakkaadha kekku sollu solren sirichu azhu saappidu padu paada aadu vaazhndhu vaazhndha vaazhndhu kalyanam vizha vizhakkal kondattam kondaattam vaanam vaanathil vaanathu nilavil nilavu nilaa iravil iravu pagalil pagal kaalathil kaalathu nerathil neram naeram naerathil thoorathil thoora arugil pakkathil pakkathula ullae veliyae mele keezhe keezha munnadi pinnadi naduvula naduvil pakkam pakkama oruthan oruthi oruvar avar avargal ivar ivargal neenga neengal naanga naangal avanga enna ennamo enadi ennavo edhavadhu ethavadhu pannuda nadandhu nadakudhu nadakuthu nadanthu nadakkum nadakka nadanthu parandhu parakkum parakka paravai paravaigal kuyil kuyilin mayil mayilin kadal kadalil kadalukku malai malaiyil malargal malargalai thamarai thamaraipoo poonthottam thottam chedi chedigal maram marangal ilai ilaigal veyil veyyil nilal nizhal mazhaikalam mazhaikkaalam puyal idi minnal mazhai mazhaithuli thuligal muthu muthukkal rathinam pavazham maragatham neelam vairatham pon poonkuyil thendral kaatru vaanam vaanam vaanathil vaanathu boomiyil ulagil ulaginil bhoomi nilavu nila vennila chandiran sooriyan natchathiram natchathiram meenatchi? kaadhal kadhal kathal anbu pasam nesam priyam priyame priyamudan priyamudane azhagu azhagae iniyavale ponnu paiyan thambi thangachi akka anna appa amma thatha patti periyappa periyamma mama chithappa chithi maama athai maamanar naathan naathanae naayagi naayaganae raja rajathi rani ilavarasan ilavarasi kumaran kumari selvam selvi thangam velli mutthu pavalam maragatham neelam pushpam malar malargal roja mullai jasmine malligai alli thamarai kurinji vaagai vengai andha intha ithu athu ethu evan eval engae ingae ange eppo eppadi epdi yen yaen enna yaar naan nee aval avan ival ivan naam namma ungal engal ellam ellame",
    grammar: "en un unnai ennai naan nee avan aval ival ivan nam namma ungal engal unga enga intha antha indha andha ithu athu idhu adhu ethu edhu oru onnu rendu moonu naalu anju aaru ezhu ettu onbadhu pathu nooru aayiram engae ingae ange ingu enna yen yaen yaar eppo eppadi epdi aana aanal illai illa alla vendam vaenum venum podhum konjam romba miga thaan dhaan kooda mattum pol pola pola mathiri maadhiri mudiyum mudiyala theriyum theriyala puriyum puriyala irukku iruken irukom irundhu pogum poga varum vara aagum endru enum enru",
    weak: "thala thalaiva thalaivi thozha thozhi anbe anbae uyire uyirae nilave poove roja then nila nilavu vaanam kadal malai isai paatu paadal geetham geedham sangeetham"
  }, lexKeyLatin);

  /* ---- Hinglish / Romanized Hindi (Latin) ---- */
  const LEX_HI = buildLex({
    top: "kya kyun kyu kyon kaise kaun kab kahan yahan wahan jahan yeh ye woh wo aur lekin magar agar toh phir fir bhi nahi nahin mujhe muje tum tumse tumhe tumko tumhara tumhari tumhare hamara hamari hamare humein aap aapka aapki aapke mera meri mere main mai hoon hun hu hai hain hoon karo karna karta karti karte kar kiya kiye jaana jana jao ja aana aao aa aaja raha rahi rahe rahunga rahenge gaya gayi gaye diya diye liya liye chalo chala chali chale chal dekho dekha dekhi dekhe dekhna dekhta dekhti dekhte suno suna suni sune sunna sunta sunti sunte hota hoti hote hoga hogi honge tha thi the sakta sakti sakte chaha chahta chahti chahte chahiye khoya khoye paya paye mila mile milte milti milta milna juda judai sapna sapne sapnon sapno khwab khwaab khwabon dhadkan dhadkanein saans ansu aansu nindiya neend baarish barish sawan saawan badalte badalta badalti jaayein jaaye jaayen jaata jaati jaate gungunaye gungunayein gungunata gungunati gungunate gata gati gate gaata gaati gaate gaana gana geet sangeet dhun duniya zindagi jindagi zamana waqt lamha lamhe yaad yaadein yaadon rangeen mehak khushboo hawa hawayein mausam badal baadal bijli rimjhim boondein boond barse barsa sawera savera subah shaam aankhon aankhein aankh nazar chehra zulf baatein baat kahani kismat naseeb takdeer armaan tamanna hasrat chahat masti mast deewana deewani pagal banjara musafir raahi safar manzil raasta rasta kinara sahara saathi saath akhiyan naina piya saiyaan sajan balam jaan jaaneman jigar rooh tan man kyunki isliye yun yunhi yuhi bas ab tab jab kabhi hamesha wapas laut rehna rehta rehti rehte reh jhukta jhukti jhumta jhumti jhoomta jhoomti jhoom naach naachta naachti naachte nach nachta nachti nachte ghoomta ghoomti ghoom udta udti udte ud behta behti behte beh chalta chalti chalte udha udhi udhe bikhra bikhri bikhre khilta khilti khilte khila khili khile mehka mehki mehke mehkta mehkti mehkte jalta jalti jalte jala jali jale bujhta bujhti bujhte bujha bujhi bujhe tadapta tadapti tadapte tadpa tadpi tadpe tarsa tarsi tarse tarsata tarsati tarsate rota roti rote rona rula rulti rulati rulate hansta hansti hanste hansa hansi hase hansna muskurata muskurati muskurathe muskura muskurana",
    strong: "pyaar pyar pyaara pyari pyaare mohabbat ishq khuda dua dhadkan saans aansu ansu nindiya sapna sapne sapnon sapno khwab khwaab khwabon baarish barish sawan saawan badalte jaayein jaaye gungunaye gungunata gungunati gungunate yaadon yaadein zindagi jindagi duniya zamana waqt lamhe baatein kahaani kahani kismat naseeb takdeer armaan tamanna hasrat chahat deewana deewani banjara musafir raahi manzil raasta rasta kinara sahara saathi akhiyan naina piya saiyaan sajan balam jaaneman jigar rooh kyunki isliye hamesha kabhi rehna naach jhoom khushboo mehak hawa hawayein mausam baadal bijli rimjhim boondein barse barsa savera subah shaam aankhon aankhein aankh nazar chehra zulf masti mast pagal tanha juda judai tanhaai ruswai angdaai angdaayi karvat karvatein chaand chand chaandni chandni sitare taare tare saavera saanjh dhalti dhalti chadhti subah-e?",
    common: "dil pyaar pyar yaad yaadon teri tera tere meri mera mere hamara hamari humne tumne usne isne jisne kisne kisise jisne unse inko unko isko jisko kisko sab kuch koi har apna apni apne rang rangon rangeen rasta raah raahein raahon dagar safar musafir manzil kinara sahil saahil saaya saya badan shehar shahar gali galiyon bazaar mehfil mehfilen sanam mehboob mahboob aashiq ashiq aashiqui ishq mohabbat wafa wafaa bewafa dard dawa dawaa ilaaj ilaj shayari ghazal khuda khudaa dua duaa ibaadat ibadat sajda namaz roza eid bulbul gulshan bahaar bahar khizan patjhad zameen zamin aasman aasmaan jahaan jahaan sadi sadiyon aks tasveer khayal khayaal khwahish justuju talab aarzoo arzoo dard zaalim sitam karam mehrban fareb dhoka dhokha ruswa begana ajnabi gali koocha maikhana sharaab sharab saqi jaam paimana piyala nasha nashe mastana mastane suroor kaif kaifiyat haal mahaul maja maza dastan kalam lafz alfaaz paigham sandesh khat sada nida pukaar fariyaad aah aahein dhadkanein saansein saanso ansu aansu aankhein aankhon palkein palkon hone hothon hoth chehre chehra zulfon zulfein baahon baanhon baahon seene seena seene mein tanhai tanhaai judaai ruswai",
    grammar: "ka ki ke ko se mein me ne par aur ya agar to bhi hi nahi mat yeh ye woh wo voh is us in un jin jis jise jinke jiska jiski jiske jinhone jinhone kya kyun kyu kaise kaun kab kahan yahan wahan jahan main mai hum tum aap ise use inhe unhe sab kuch koi har apna apni apne mera meri mere tera teri tere hamara hamari hamare tumhara tumhari tumhare aapka aapki aapke",
    weak: "hai hain hoon hun hu ho toh phir fir bhi hi dil yaad yaadon teri tera tere meri mera mere mein ke ka ki ko se rang raat chand pyaar pyar baat baatein geet dhun sur taal dard khushi gham dukh sukh zindagi duniya waqt pal"
  }, lexKeyLatin);

  /* ---- Roman Urdu (Latin) ---- */
  const LEX_UR_LATIN = buildLex({
    top: "guftagu guftagoo beqarar beqaraar mohabbat mohabat muhabbat muhabat sanam mehfil mehfilen mehfilo humsafar hamsafar humdum hamdam nigah nigaah nigha nighaah wafa wafaa bewafa bewafaa aashiyan aashiyana aashiyane aashiyana aashiane dil-e-nadaan dil-e-nadan dilenadaan dard dawa dawaa shayari shayari ghazal ghazals khuda khudaa juda judaa tanha tanhaa deewana deewana deewane deewani mehboob mehbooba mahboob mahbooba aashiq ashiq aashiqui aashique ishq ishqe ishq-e parwana parwaana shama shamaa chirag chiragh aarzoo arzoo armaan tamanna tamannaa hasrat chahat chahaat kismat qismat naseeb taqdeer takdeer afsana afsaana fasana kahani kahaani dastaan ibaadat ibadat bandagi sajda sajdah namaz namaaz roza eid bulbul gulshan bahaar khizan khizaan patjhad zameen aasman aasmaan asman jahaan sadi sadiyon aks tasveer tasvir khayal khayaal khwahish khwaahish justuju justajoo talab ilaaj ilaj maajra majra zaalim zalim sitam karam mehrban mehrbaan mehrbani fareb dhoka dhokha dhoke ruswai ruswa ruswaai begana beganah ajnabi ajnabee musafir musaafir raahi raahee safar manzil manzilein raasta rasta raste kinara kinaara saahil sahil saaya saya badan shehar shahar gali galiyon koocha bazaar mehfil-e? khana khaana maikhana mai-khana sharaab sharab saqi saaqi jaam paimana paimaana piyala mehkhana maikada mai-kada nasha nashe nashaa masti mastana mastane suroor surur kaif kaifiyat haal haal-e-dil haale ahwaal majra dastan kalam lafz alfaaz alfaz mafhoom paigham payaam sandesha sandesh paighaam khat khaton sada sadaa nida nidaa pukaar pukar fariyaad faryad aah aahein aahen dilbar dilruba dilrubaa dilnashin dilnasheen jaan-e-man jaaneman jaane-man jaan-e-jaan jaan-e-ghazal sitara sitaara sitare chaand chaandni chandni chaanv chhaon chhaanv dhoop dhuup roshni roshnee andhera andheri andhere ujala ujaala ujale mombatti mombati chirag-e raushan raushni jalwa jalwaa jalwe noor nuur roop soorat surat seerat sirat aaina aaine aainaa tasvir khwaab khwaabon khwabon ulfat ulfat aashiqi aashiqui aashiqon aashiqui aashiqana mehboob-e? janam jaane jaaneman jiggar rooh ruh ruuh dilon dil-e zaalim sitamgar jafa jafaa bewafai bewafaai berukhi berukhee ruswaai sharm sharminda hairan hairaan pareshan pareshaan uljhan uljhana uljhi uljha bebasi bebas majboor majbuur haqeeqat hakikat haqiqat khwaishein khwahishein armaan-e?",
    strong: "dil yaad yaadon yaadein raat raaton raatein chand chaand chandni chaandni sitara sitare taare tare aasman aasmaan zameen jahan jahaan duniya zamana waqt lamha lamhe pal saans saansein saanso dhadkan dhadkanein dhadkane aankh aankhon aankhein aansu ashk zulf zulfon zulfein chehra chehre baat baatein baaton kahani kahaani afsana afsaana kismat naseeb takdeer armaan tamanna hasrat chahat mohabbat ishq khuda dua ibaadat sajda namaz roza eid shayari ghazal naghma tarana sager sagar dariya samundar leher mauj toofan bulbul gul gulshan bahaar khizan patjhad pichle aane wale jaane jaan jaaneman jigar rooh ruh tan man humsafar humdum mehfil mehboob aashiq parwana shama chirag barsaat ghata kajal bindiya payal chudi chunri dupatta resham sona chandi maya tasveer khayal khwahish justuju talab aarzoo bandagi sajda qayamat qayaamat maseeha masiha masih dawa ilaaj ilaj shifa zaalim sitam sitamgar jafa wafa bewafa bewafai fareb dhoka farebi dhoke ruswai ruswa juda judai tanha tanhai tanhaa ruswaai deewana deewani pagal banjara musafir raahi safar manzil raasta rasta raste kinara sahara saahil sathi saath saaya badan shehar shahar gali galiyon koocha bazaar maikhana maikada sharaab saqi jaam paimana piyala nasha nashe masti mast suroor kaif haal ahwaal maja maza dastan kalam lafz alfaaz paigham sandesh khat sada nida pukaar fariyaad aahein aahen haaye haye afsos hasrat ulfat aashiqui aashiq aashiqana dilbar dilruba dilnashin dilnasheen jaan-e-man jaaneman jaane-man jaan-e-jaan haqeeqat haqiqat khwaishein",
    common: "dil tera teri tere mera meri mere hamara hamari humara humari tumhara tumhari tumhare aapka aapki aapke ishq mohabbat pyaar pyar chand raat baat baatein yaad yaadon yaadein zindagi duniya zamana waqt pal lamha lamhe aansu dard dawa khuda dua wafa nigah nazar zulf sanam mehfil humsafar humdum jaan jigar rooh tan man saath saathi raasta rasta manzil safar musafir raahi kinara sahil saaya badan shehar gali mehboob aashiq deewana pagal banjara khwab khwabon khwaab khwaabon armaan tamanna hasrat chahat kismat naseeb takdeer afsana kahani kahaani shayari ghazal naghma tarana barsaat sawan saawan mausam subah shaam raat raaton chandni sitare tare aasman hawa baadal toofan leher mauj dariya samundar saagar shama parwana chirag mombatti roshni andhera ujala dhoop chhaon saaya hasrat ulfat",
    grammar: "ka ki ke ko se mein me ne par aur ya agar to bhi hi nahi mat yeh ye woh wo voh is us in un jin jis jise jiska jiski jiske kya kyun kyu kaise kaun kab kahan yahan wahan jahan main mai hum tum aap hai hain hoon hun hu ho tha thi the ga gi ge raha rahi rahe karo karna karta karti karte kar diya diye liya liye chalo chal aaja aao suno dekho kaho",
    weak: "dil hai hain hoon ho tera teri tere mera meri mere yaad raat chand pyaar pyar baat baatein zindagi duniya waqt pal"
  }, lexKeyLatin);

  /* ---- Roman Punjabi (Latin) ---- */
  const LEX_PA = buildLex({
    top: "kiven kivein kive kidan kidhan ki-haal kihaal sohniye soniye sohniya sohneya sohneyo sohna sohne sohni sohniyan soni sona sone gabru gabhru gabrua gabruan munda mundey mundeyo munde mundiyan kudi kudiyan kudiya kuri kuriyan kudian nachna nachdi nachda nachde nachaya nachawan bhangra bhangre dhol dholak dholki tumbi algoze chimta gidda giddha jhummar jhumar boliyan bolian tappe tappay sarson sarso phullan phull phulan mehndi mehendi paranda parande jutti juttian juttiyan chunni chunniyan lehar lehran lehraan vaah wah oye hoye sajna sajjan sajjna mahi maahi maahiya mahiya ranjha ranjhe ranjhaan heer heeran mirza punjab panjab punjabi panjabi punjabiyat pind pindan pinda pindaan jatt jattan jatti jattiyan teeyan vaisakhi visakhi baisakhi lohri maghi jaago jaggo viah viyah viah kikli luddi dhamal sammi julli mitti watan des pardes khet khetan kheta faslan faslaan chann channi channa channe channaa chan channaa raatan ratan raataan akhan akkhan akhiyan sohna changa changi changay vadia vadiya vadhia ghaint kaint bot baut enna kinna kine kihda kihdi kihde kihnu kihne sadda sadi sade sadiyan tuhada tuhadi tuhade tuhadiyan sanu tenu mainu tainu enu onu hun fer te ton ch vich naal nal layi lai kete je jehda jeda jehdi jedi jehde jede jihna jihne jihda jihdi jihde jina jine kujh kuj sabh sab kise apna apni apne apney karda kardi karde kardey kardian karna kar karo kare karan karaan kariye hunda hundi hunde hundey hundian hoya hoyi hoye hoyea hoyian rehna rehnda rehndi rehnde rehndey rehndian jana janda jandi jande jandey aana aanda aandi aande aandey aaya aayi aaye aaiyan gaya gayi gaye gayian ja aa chal chalo chaliye sun sunn suno sunde sundi sunda dekh dekho takk vekh vekho vekhda vekhdi vekhde vekhde vekhda vekhdi vekhde bol boli bole bolde boldi has hass hasda hasdi hasde ga gaa gawa gaya gaayi gaaya gaon gaavan gaave gaawa ditta ditti ditte kitta kitti kitte bana banaya banayi banaye sajaya sajayi sajaye mila mile milde mildi juda judai door doori kol nazdeek dhoor yaar yaaran yaara yaaro beli beliyan veer veeran hawa havaan pani paani agg aag raat raatan din dinan char chare pase paase val vall jind jindri zindri khushiyan khushian gham dukh sukh hasna rona rondi patola patole mutiyar mutiyare mutiyaran kudiye kudie soniye sohniye chhalla chhallay kangna kangne nath nathni jhanjhar jhanjharan pagg pagri chadra kurta tehmat phulkari khanda virsa sabhyachar mela melay mella chardi killa haveli haweli utton kolo kolon nalon naalon jinu jine sara saara saare saarey saari saariyan sarian basant basanti",
    strong: "dharti dharthi mitti geet mithe mithi mitha mithiyan lok geetan gaana gaani gaane gaunda gaundi gaunde naal naalon vich vichon kolo kolon utton sadda sadi sade tuhada tuhadi tuhade sanu tenu mainu tainu vekh vekho vekhda vekhdi vekhde vekhde kujh kuj jehda jehdi jehde jeda jedi jede jihna jine jina jihda jihdi jihde rehnda rehndi rehnde hunda hundi hunde hoya hoyi hoye karda kardi karde karna kar karo kare karan karaan kariye jana janda jandi jande aana aanda aandi aande aaya aayi aaye gaya gayi gaye aa ja chal chalo chaliye sun sunn suno sunde sundi sunda dekh dekho takk bol boli bole bolde boldi has hass hasda hasdi hasde ga gaa gaon gaavan gaave ditta ditti ditte kitta kitti kitte bana banaya mila mile milde mildi door doori kol nazdeek dhoor yaar yaaran yaara beli beliyan veer veeran khet khetan hawa havaan pani paani agg aag raatan dinan char chare pase paase val vall jind jindri zindri khushiyan khushian gham dukh sukh hasna rona rondi mehndi teeyan vaisakhi lohri maghi viah viyah pind pindan watan mitti des pardes jatt jattan jatti jattiyan punjab punjabi sohni sohna sohne gabru gabhru munda munde mundiyan kudi kudiyan kuri kuriyan nachna nachdi nachda nachde bhangra dhol tumbi gidda jhumar boliyan sarson phullan chann channi channa raatan akhan sada saada saare saari",
    common: "dil pyaar pyar ishq mohabbat yaar yaaran dilbar dilruba sanam jaan jind jindri zindagi duniya zamana waqt pal khwab supne supna sapna sapne khushi khushiyan gham dukh sukh hasna rona nachna gaana geet dhun sur taal dhol bhangra mehndi shaadi viah pind shehar shahar gali galiyan raah raahan rasta raasta manzil safar musafir pase paase khet khetan khalihan chann chandni taare tare sitare suraj sooraj soorj agg aag pani paani hawa hawaan badal baadal barish barishan sawan saawan mausam sardi garmi bahaar chithian chithi mitti dharti dharti watan des pardes maa maa peo bapu bhai bhen bhra bhrava veer vir pind pindan kudi kudiye munda munde gabru jatt jatti sohni soni sohna changa changi vadia vadiya ghaint att kaint bot baut enna kinna kine",
    grammar: "da di de nu nuon nal vich te ton to vichon utton kolo je jad jadon jehda jehdi jehde kihda kihdi kihde kihnu kihne kiven kidan ki main mai hun fer te bhi hi nahi nahin haan acha changa karo kar karda kardi karde hunda hundi hunde hoya hoyi hoye",
    weak: "ni ve oye hoye aaja mahi sajna channa jaan dil yaar dhol bhangra"
  }, lexKeyLatin);

  // Remove Latin-script words that collide with core English function words.
  // (e.g. Hindi "the" = were, "in" = these, "to" = then, "me" = in; Punjabi "sun" = listen, "has" = laugh)
  ['the', 'in', 'is', 'us', 'me', 'to', 'hi'].forEach(function (w) { delete LEX_HI[w]; delete LEX_UR_LATIN[w]; });
  ['to', 'hi', 'has', 'sun'].forEach(function (w) { delete LEX_PA[w]; });

  const LATIN_LEX = { en: LEX_EN, hi: LEX_HI, ta: LEX_TA, ur: LEX_UR_LATIN, pa: LEX_PA };
  const NATIVE_LEX = {
    hi: LEX_HI_NATIVE, mr: LEX_MR, ne: LEX_NE,
    ur: LEX_UR, pnb: LEX_PNB, sd: LEX_SD, ps: LEX_PS, ar: LEX_AR
  };

  /* Arabic-script letter markers (weighted per occurrence, capped later) */
  const ARABIC_MARKERS = {
    sd: { chars: 'ٿڀٻڄڃڌڙڦڪڳڱٽٺڇڊڏڻ۾۽', weight: 3.0, cap: 9 },
    ps: { chars: 'ښږڅځډټړڼګېۍ', weight: 3.0, cap: 9 },
    pnb: { chars: 'ݨ', weight: 3.0, cap: 4 },
    ar: { chars: 'ةيكى', weight: 2.2, cap: 6 },
    ur: { chars: 'ٹڈڑںےھہیپچژگک', weight: 0.35, cap: 4.2 }
  };
  const DEVANAGARI_MARKERS = {
    mr: { chars: 'ळॲऑ', weight: 2.5, cap: 6 },
    ne: { chars: '', weight: 0, cap: 0 },
    hi: { chars: '', weight: 0, cap: 0 }
  };

  /* ------------------------------------------------------------------ *
   *  Detection engine
   * ------------------------------------------------------------------ */
  const LANG_INDEX = Object.create(null);
  LANGUAGES.forEach(function (l, i) { LANG_INDEX[l.code] = i; });
  const LATIN_ORDER = { en: 0, hi: 1, ta: 2, ur: 3, pa: 4 };

  /**
   * detectLanguage result fields:
   *  - confidence: calibrated, probability-like confidence in the top language (0..1).
   *  - scores[i].score: candidate raw evidence divided by the strongest raw evidence (top = 1).
   *  - scores[i].share: candidate raw evidence divided by total evidence (sums to 1).
   *  Raw evidence combines script character mass (native scripts), language-specific
   *  lexical weights (romanized Latin / Devanagari / Arabic disambiguation) and
   *  distinctive-letter marker bonuses.
   */
  function makeResult(code, confidence, isMixed, romanized, scores, scriptProfile, method, stats) {
    const l = LANG_BY_CODE[code] || LANG_BY_CODE.en;
    return {
      code: l.code, name: l.name, native: l.native, script: l.script,
      direction: l.direction, family: l.family, font: l.font,
      confidence: round(clamp(confidence, 0, 1), 3),
      isMixed: !!isMixed,
      romanized: !!romanized,
      scores: scores,
      scriptProfile: scriptProfile,
      method: method,
      wordCount: stats.wordCount,
      lineCount: stats.lineCount,
      uniqueWords: stats.uniqueWords,
      charCount: stats.charCount
    };
  }

  const ZERO_STATS = { wordCount: 0, lineCount: 0, uniqueWords: 0, charCount: 0 };

  function emptyFallback() {
    const l = LANG_BY_CODE.en;
    return {
      code: l.code, name: l.name, native: l.native, script: l.script,
      direction: l.direction, family: l.family, font: l.font,
      confidence: 0, isMixed: false, romanized: false, scores: [], scriptProfile: [],
      method: 'fallback', wordCount: 0, lineCount: 0, uniqueWords: 0, charCount: 0
    };
  }

  function fallbackResult(stats, profile) {
    const l = LANG_BY_CODE.en;
    return {
      code: l.code, name: l.name, native: l.native, script: l.script,
      direction: l.direction, family: l.family, font: l.font,
      confidence: 0, isMixed: false, romanized: false, scores: [], scriptProfile: profile,
      method: 'fallback',
      wordCount: stats.wordCount, lineCount: stats.lineCount,
      uniqueWords: stats.uniqueWords, charCount: stats.charCount
    };
  }

  function buildScriptProfile(counts, total) {
    const keys = SCRIPT_KEYS.filter(function (k) { return counts[k] > 0; });
    keys.sort(function (a, b) {
      return counts[b] - counts[a] || SCRIPT_KEYS.indexOf(a) - SCRIPT_KEYS.indexOf(b);
    });
    return keys.map(function (k) {
      return { script: SCRIPT_NAMES[k], share: total > 0 ? round(counts[k] / total, 4) : 0, chars: counts[k] };
    });
  }

  function countStats(s, tokens) {
    const lines = s.split(/\r\n|\r|\n/);
    let lineCount = 0;
    for (let i = 0; i < lines.length; i++) if (lines[i].trim()) lineCount++;
    const seen = Object.create(null);
    let unique = 0;
    for (let i = 0; i < tokens.length; i++) {
      const k = nfc(tokens[i]).toLowerCase().replace(/[\u200C\u200D]/g, '');
      if (!seen[k]) { seen[k] = 1; unique++; }
    }
    let chars = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xDC00 && d <= 0xDFFF) i++;
      }
      chars++;
    }
    return { wordCount: tokens.length, lineCount: lineCount, uniqueWords: unique, charCount: chars };
  }

  function lookupLatin(dict, key, alt) {
    let w = dict[key] || 0;
    if (!w && alt && alt !== key) w = dict[alt] || 0;
    if (!w && key.indexOf('-') > 0) {
      const parts = key.split('-');
      let sum = 0;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (!p) continue;
        sum += dict[p] || 0;
      }
      if (sum > 0) w = Math.min(sum, 3.2);
    }
    return w;
  }

  function analyzeLatin(tokens) {
    const weights = {}, hits = {}, strongHits = {}, specific = {};
    LATIN_LANGS.forEach(function (l) { weights[l] = 0; hits[l] = 0; strongHits[l] = 0; specific[l] = 0; });
    for (let i = 0; i < tokens.length; i++) {
      const k = latinKey(tokens[i]);
      if (!k) continue;
      const alt = latinAltKey(tokens[i]);
      let matched = 0, onlyLang = null, onlyW = 0;
      for (let j = 0; j < LATIN_LANGS.length; j++) {
        const lang = LATIN_LANGS[j];
        const w = lookupLatin(LATIN_LEX[lang], k, alt);
        if (w > 0) {
          weights[lang] += w;
          hits[lang]++;
          if (w >= 2.0) strongHits[lang]++;
          if (matched === 0) { onlyLang = lang; onlyW = w; }
          matched++;
        }
      }
      if (matched === 1) specific[onlyLang] += onlyW;
    }
    let total = 0;
    LATIN_LANGS.forEach(function (l) { total += weights[l]; });
    return { weights: weights, hits: hits, strongHits: strongHits, specific: specific, total: total, tokenCount: tokens.length };
  }

  function analyzeGroup(tokens, langs, lexMap, markers, normFn, isArabic) {
    const weights = {}, hits = {}, strongHits = {}, specific = {}, markerBonus = {};
    langs.forEach(function (l) { weights[l] = 0; hits[l] = 0; strongHits[l] = 0; specific[l] = 0; markerBonus[l] = 0; });
    for (let i = 0; i < tokens.length; i++) {
      const key = normFn(tokens[i]);
      if (!key) continue;
      let matched = 0, onlyLang = null, onlyW = 0;
      for (let j = 0; j < langs.length; j++) {
        const lang = langs[j];
        let w = lexMap[lang][key] || 0;
        if (isArabic && lang === 'ar' && key.indexOf('\u0627\u0644') === 0 && key.length >= 5) w += 1.2;
        if (w > 0) {
          weights[lang] += w;
          hits[lang]++;
          if (w >= 2.0) strongHits[lang]++;
          if (matched === 0) { onlyLang = lang; onlyW = w; }
          matched++;
        }
      }
      if (matched === 1) specific[onlyLang] += onlyW;
    }
    if (markers) {
      langs.forEach(function (lang) {
        const cfg = markers[lang];
        if (!cfg || !cfg.chars) return;
        let n = 0;
        for (let i = 0; i < tokens.length; i++) {
          const tok = tokens[i];
          for (let j = 0; j < tok.length; j++) {
            if (cfg.chars.indexOf(tok.charAt(j)) >= 0) n++;
          }
        }
        if (n > 0) {
          const bonus = Math.min(n * cfg.weight, cfg.cap || 6);
          markerBonus[lang] = bonus;
          weights[lang] += bonus;
        }
      });
    }
    let total = 0;
    langs.forEach(function (l) { total += weights[l]; });
    return { weights: weights, hits: hits, strongHits: strongHits, specific: specific, markerBonus: markerBonus, total: total, tokenCount: tokens.length };
  }

  function distributeGroup(evNative, groupRes, langs, groupChars, priorLang, prior) {
    const meta = { totalLex: groupRes ? groupRes.total : 0, shares: {}, defaulted: false, res: groupRes };
    if (groupChars <= 0) return meta;
    if (!groupRes || groupRes.total <= 0) {
      evNative[priorLang] += groupChars;
      meta.defaulted = true;
      meta.shares[priorLang] = 1;
      return meta;
    }
    const priorAdd = (groupRes.weights[priorLang] > 0) ? prior : 0;
    const denom = groupRes.total + priorAdd;
    langs.forEach(function (l) {
      const raw = groupRes.weights[l] || 0;
      const share = (raw + (l === priorLang ? priorAdd : 0)) / denom;
      meta.shares[l] = share;
      if (share > 0) evNative[l] += groupChars * share + 0.5 * raw;
    });
    return meta;
  }

  function isMixedRoman(info) {
    if (!info || info.total <= 0) return false;
    const sh = function (l) { return (info.weights[l] || 0) / info.total; };
    const enShare = sh('en');
    const nonEn = ['hi', 'ta', 'ur', 'pa'].filter(function (l) { return info.weights[l] > 0 && sh(l) >= 0.2; });
    if (enShare >= 0.2 && nonEn.length >= 1) return true;
    if (nonEn.length >= 2) {
      if (nonEn.length === 2 && nonEn.indexOf('hi') >= 0 && nonEn.indexOf('ur') >= 0) {
        return (info.specific.hi || 0) >= 1.8 && (info.specific.ur || 0) >= 1.8;
      }
      return true;
    }
    return false;
  }

  function enConfidence(info, n) {
    const w = info.weights.en || 0;
    if (w <= 0) return 0.30;
    const share = w / info.total;
    const cov = (info.hits.en || 0) / Math.max(1, n);
    const nFactor = 1 - Math.exp(-n / 3);
    const mass = 1 - Math.exp(-w / 7);
    let conf = 0.30 + 0.20 * (cov * nFactor) + 0.15 * share + 0.22 * mass;
    if ((info.strongHits.en || 0) >= 2) conf += 0.02;
    return clamp(conf, 0.30, 0.92);
  }

  function romanizedConfidence(info, lang, n) {
    const w = info.weights[lang] || 0;
    if (w <= 0 || !info.total) return 0.30;
    const share = w / info.total;
    const hits = info.hits[lang] || 0;
    const cov = hits / Math.max(1, n);
    const strong = info.strongHits[lang] || 0;
    const nFactor = 1 - Math.exp(-n / 3);
    const mass = 1 - Math.exp(-w / 8);
    const strongFactor = Math.min(1, strong / 3);
    let conf = 0.40 + 0.20 * share + 0.15 * (cov * nFactor) + 0.14 * mass + 0.04 * strongFactor;
    const qualifies = strong >= 2 || cov >= 0.30;
    if (qualifies) conf = clamp(Math.max(conf, 0.62), 0.62, 0.93);
    else conf = clamp(Math.min(conf, 0.58), 0.35, 0.58);
    return conf;
  }

  function latinResult(info, stats, profile) {
    if (info.total <= 0) {
      // No lexical evidence at all: English default with explicitly low confidence.
      const scores = [{ code: 'en', name: 'English', native: 'English', score: 1, share: 1 }];
      return makeResult('en', 0.30, false, false, scores, profile, 'lexical', stats);
    }
    const codes = LATIN_LANGS.filter(function (l) { return info.weights[l] > 0; });
    codes.sort(function (a, b) { return info.weights[b] - info.weights[a] || LATIN_ORDER[a] - LATIN_ORDER[b]; });
    const top = codes[0];
    const maxW = info.weights[top];
    const scores = codes.map(function (l) {
      const L = LANG_BY_CODE[l];
      return {
        code: l, name: L.name, native: L.native,
        score: round(info.weights[l] / maxW, 4),
        share: round(info.weights[l] / info.total, 4)
      };
    });
    const romanized = top !== 'en';
    const conf = romanized ? romanizedConfidence(info, top, info.tokenCount) : enConfidence(info, info.tokenCount);
    const mixed = isMixedRoman(info);
    return makeResult(top, conf, mixed, romanized, scores, profile, 'lexical', stats);
  }

  function detectLanguage(text, opts) {
    opts = opts || {};
    let s;
    if (text === null || text === undefined) s = '';
    else if (typeof text === 'string') s = text;
    else { try { s = String(text); } catch (e) { s = ''; } }
    if (!s.trim()) return emptyFallback();

    const counts = scriptsOf(s);
    let totalAll = 0, totalRec = 0, maxRec = 0;
    for (let i = 0; i < SCRIPT_KEYS.length; i++) {
      const k = SCRIPT_KEYS[i], c = counts[k];
      totalAll += c;
      if (k !== 'other') { totalRec += c; if (c > maxRec) maxRec = c; }
    }
    const profile = buildScriptProfile(counts, totalAll);
    const tokens = tokenize(s);
    const stats = countStats(s, tokens);
    if (!tokens.length || totalRec <= 0) return fallbackResult(stats, profile);

    const latinTokens = [], devTokens = [], arTokens = [];
    for (let i = 0; i < tokens.length; i++) {
      const ts = tokenScript(tokens[i]);
      if (ts === 'latin') latinTokens.push(tokens[i]);
      else if (ts === 'devanagari') devTokens.push(tokens[i]);
      else if (ts === 'arabic') arTokens.push(tokens[i]);
    }

    const nativeScriptKeys = SCRIPT_KEYS.filter(function (k) {
      return k !== 'latin' && k !== 'other' && counts[k] > 0;
    });

    // Pure Latin (or Latin + unsupported scripts): every decision is lexical.
    if (!nativeScriptKeys.length) {
      return latinResult(analyzeLatin(latinTokens), stats, profile);
    }

    const lat = analyzeLatin(latinTokens);
    const hasLatin = latinTokens.length > 0;
    const evNative = {}, evLatin = {}, ev = {};
    LANGUAGES.forEach(function (l) { evNative[l.code] = 0; evLatin[l.code] = 0; ev[l.code] = 0; });

    // Scripts that map 1:1 to a language.
    Object.keys(SCRIPT_TO_LANG).forEach(function (sk) {
      if (counts[sk] > 0) evNative[SCRIPT_TO_LANG[sk]] += counts[sk];
    });

    let devInfo = null, arInfo = null;
    if (counts.devanagari > 0) {
      const devRes = analyzeGroup(devTokens, DEVANAGARI_LANGS, NATIVE_LEX, DEVANAGARI_MARKERS, devanagariKey, false);
      devInfo = distributeGroup(evNative, devRes, DEVANAGARI_LANGS, counts.devanagari, 'hi', 0.12);
      devInfo.chars = counts.devanagari;
      devInfo.tokens = devTokens.length;
    }
    if (counts.arabic > 0) {
      const arRes = analyzeGroup(arTokens, ARABIC_LANGS, NATIVE_LEX, ARABIC_MARKERS, arabicKey, true);
      arInfo = distributeGroup(evNative, arRes, ARABIC_LANGS, counts.arabic, 'ur', 0.15);
      arInfo.chars = counts.arabic;
      arInfo.tokens = arTokens.length;
    }

    LATIN_LANGS.forEach(function (l) { evLatin[l] = lat.weights[l] || 0; });
    LANGUAGES.forEach(function (l) {
      if (evLatin[l.code]) evLatin[l.code] *= 1.0; // Latin lexical evidence scale
      ev[l.code] = evNative[l.code] + evLatin[l.code];
    });

    const codes = LANGUAGES.map(function (l) { return l.code; }).filter(function (c) { return ev[c] > 1e-9; });
    if (!codes.length) return fallbackResult(stats, profile);
    codes.sort(function (a, b) { return ev[b] - ev[a] || LANG_INDEX[a] - LANG_INDEX[b]; });
    const top = codes[0];
    let totalEv = 0, maxEv = ev[top];
    codes.forEach(function (c) { totalEv += ev[c]; });
    const scores = codes.map(function (c) {
      const L = LANG_BY_CODE[c];
      return {
        code: c, name: L.name, native: L.native,
        score: round(ev[c] / maxEv, 4),
        share: round(ev[c] / totalEv, 4)
      };
    });

    const singleNative = nativeScriptKeys.length === 1;
    const onlyScript = singleNative ? nativeScriptKeys[0] : null;
    const pureNative = !hasLatin;
    const pureNativeMono = pureNative && singleNative && !!SCRIPT_TO_LANG[onlyScript];
    const pureNativeAmbig = pureNative && singleNative && (onlyScript === 'devanagari' || onlyScript === 'arabic');

    // Internal (same-script) mixing: a second language has substantial share AND
    // at least one strong exclusive marker (>= 2.0 raw lexical evidence).
    let internalMixed = false;
    if (devInfo) {
      const sh = devInfo.shares, order = DEVANAGARI_LANGS.slice().sort(function (a, b) { return (sh[b] || 0) - (sh[a] || 0); });
      const second = order[0] === top ? order[1] : order[0];
      if (second && (sh[second] || 0) >= 0.18 && (devInfo.res.specific[second] || 0) >= 2.0) internalMixed = true;
    }
    if (arInfo) {
      const sh = arInfo.shares, order = ARABIC_LANGS.slice().sort(function (a, b) { return (sh[b] || 0) - (sh[a] || 0); });
      const second = order[0] === top ? order[1] : order[0];
      if (second && (sh[second] || 0) >= 0.18 && (arInfo.res.specific[second] || 0) >= 2.0) internalMixed = true;
    }

    const scriptMix = ((totalRec - maxRec) / totalRec) > 0.18;
    const mixedRoman = hasLatin && lat.total > 0 && isMixedRoman(lat);
    const isMixed = pureNativeMono ? false : (scriptMix || mixedRoman || internalMixed);

    let romanized = false;
    if (top !== 'en' && evLatin[top] > 0 && evLatin[top] > evNative[top]) romanized = true;

    let confidence;
    if (pureNativeMono) {
      const chars = counts[onlyScript];
      const strength = 1 - Math.exp(-chars / 25);
      confidence = 0.94 + 0.05 * strength;
    } else if (pureNativeAmbig) {
      const gi = onlyScript === 'devanagari' ? devInfo : arInfo;
      let totalN = 0;
      LANGUAGES.forEach(function (l) { totalN += evNative[l.code]; });
      const topShare = totalN > 0 ? evNative[top] / totalN : 1;
      const strength = 1 - Math.exp(-gi.chars / 25);
      if (gi.totalLex <= 0) confidence = 0.90 + 0.04 * strength;
      else confidence = 0.84 + 0.12 * clamp((topShare - 0.4) / 0.6, 0, 1) + 0.04 * strength;
      confidence = clamp(confidence, 0.88, 0.975);
    } else {
      const topShare = maxEv / totalEv;
      const strength = 1 - Math.exp(-totalEv / 35);
      confidence = 0.47 + 0.42 * topShare + 0.05 * strength;
      confidence = clamp(confidence, 0.45, 0.92);
    }

    const method = pureNativeMono ? 'script' : 'hybrid';
    return makeResult(top, confidence, isMixed, romanized, scores, profile, method, stats);
  }

  /* ------------------------------------------------------------------ *
   *  Public API
   * ------------------------------------------------------------------ */
  function fontForLanguage(code) {
    const key = String(code || '').toLowerCase();
    return FONT_FALLBACKS[key] || FONT_FALLBACKS.en;
  }

  function getLanguage(code) {
    const l = LANG_BY_CODE[String(code || '').toLowerCase()];
    if (!l) return null;
    return {
      code: l.code, name: l.name, native: l.native, script: l.script,
      direction: l.direction, family: l.family, font: l.font
    };
  }

  const API = {
    SUPPORTED_LANGUAGES: LANGUAGES.map(function (l) {
      return {
        code: l.code, name: l.name, native: l.native, script: l.script,
        direction: l.direction, family: l.family, font: l.font
      };
    }),
    detectLanguage: detectLanguage,
    scriptsOf: scriptsOf,
    fontForLanguage: fontForLanguage,
    scriptOfChar: scriptOfChar,
    getScriptName: getScriptName,
    getLanguage: getLanguage,
    normalizeRomanized: normalizeRomanized
  };

  global.SargamLang = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
