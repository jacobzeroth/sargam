/*!
 * Sargam On-Device Transcription
 * Listens to the imported audio locally and writes timed lyrics when a file
 * carries no embedded lyrics, no .lrc/.srt was supplied and the online
 * LRCLIB lookup found nothing.
 *
 * Tech stack (disclosed to the user before building):
 *   - Speech-to-text: OpenAI Whisper (multilingual) via Transformers.js
 *     (@huggingface/transformers), loaded lazily from a pinned CDN URL on
 *     first use only — nothing runs (or downloads) at app start.
 *   - Runtime: ONNX Runtime Web. WebGPU is used automatically when the
 *     browser/GPU supports it, with a WebAssembly (q8) fallback.
 *   - Models: Xenova/whisper-base (default, better multilingual accuracy)
 *     and Xenova/whisper-tiny (fast draft). Both are cached by the browser
 *     after the first download. Audio never leaves the device.
 *   - Audio path: file -> decode -> 16 kHz mono Float32 -> 30 s windows
 *     (20 s step, 5 s overlap each side) -> Whisper word timestamps
 *     (return_timestamps: "word") -> Enhanced LRC <mm:ss.xx> word tags,
 *     which the existing lyric pipeline attaches as exact word timings.
 *
 * Dependency-free UMD, ES2017-compatible. Works as window.SargamTranscribe
 * and as a CommonJS module (pure helpers are unit-testable in Node; the
 * browser-only paths fail with a typed error instead of throwing raw).
 */
(function (global) {
  'use strict';

  const TRANSFORMERS_VERSION = '3.7.6';
  const CDN_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@' + TRANSFORMERS_VERSION;
  const MODELS = { tiny: 'Xenova/whisper-tiny', base: 'Xenova/whisper-base' };
  const SAMPLE_RATE = 16000;
  const CHUNK_LENGTH_S = 30;
  const STRIDE_LENGTH_S = 5; // overlap kept on each side of every window

  // Canonical Whisper language codes (Transformers.js WHISPER_LANGUAGES).
  // Note: Odia ("or") and Shahmukhi Punjabi ("pnb") are NOT Whisper codes —
  // Odia is reported unsupported, Shahmukhi Punjabi maps to Urdu ("ur").
  const WHISPER_LANGS = ('en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ' +
    'ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw ' +
    'gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su').split(' ');
  const WHISPER_LANG_SET = new Set(WHISPER_LANGS);

  const CODE_ALIASES = {
    pnb: 'ur',        // Shahmukhi Punjabi -> Urdu (Whisper has no pnb token)
    yue: 'zh',        // Cantonese speech -> Chinese token
    cmn: 'zh',
    iw: 'he',
    in: 'id',
    fil: 'tl',
    nb: 'no',
    or: '__unsupported__', // Odia: Whisper cannot transcribe it yet
    mai: '__unsupported__',
    // ISO 639-3 -> ISO 639-1 (app codes are 2-letter; tolerate raw tags)
    eng: 'en', tam: 'ta', hin: 'hi', urd: 'ur', pan: 'pa', mar: 'mr', ben: 'bn', tel: 'te',
    kan: 'kn', mal: 'ml', guj: 'gu', snd: 'sd', pus: 'ps', ara: 'ar', nep: 'ne', sin: 'si',
    zho: 'zh', jpn: 'ja', kor: 'ko'
  };

  const NAME_TO_CODE = {
    english: 'en', cantonese: 'zh', mandarin: 'zh', chinese: 'zh', german: 'de', spanish: 'es',
    russian: 'ru', korean: 'ko', french: 'fr', japanese: 'ja', portuguese: 'pt', turkish: 'tr',
    polish: 'pl', catalan: 'ca', dutch: 'nl', arabic: 'ar', swedish: 'sv', italian: 'it',
    indonesian: 'id', hindi: 'hi', finnish: 'fi', vietnamese: 'vi', hebrew: 'he', ukrainian: 'uk',
    greek: 'el', malay: 'ms', czech: 'cs', romanian: 'ro', danish: 'da', hungarian: 'hu', tamil: 'ta',
    norwegian: 'no', thai: 'th', urdu: 'ur', croatian: 'hr', bulgarian: 'bg', lithuanian: 'lt', latin: 'la',
    malayalam: 'ml', welsh: 'cy', slovak: 'sk', telugu: 'te', persian: 'fa', farsi: 'fa', latvian: 'lv',
    bengali: 'bn', serbian: 'sr', azerbaijani: 'az', slovenian: 'sl', kannada: 'kn', estonian: 'et',
    macedonian: 'mk', breton: 'br', basque: 'eu', icelandic: 'is', armenian: 'hy', nepali: 'ne',
    marathi: 'mr', punjabi: 'pa', panjabi: 'pa', punjabi: 'pa', sinhala: 'si', khmer: 'km',
    pashto: 'ps', sindhi: 'sd', gujarati: 'gu', odia: 'or', oriya: 'or'
  };

  const JUNK_TOKEN_RE = /^\[\s*(blank_audio|music|musical|applause|inaudible|silence|noise|intro|outro|interlude|instrumental)\b[^\]]*\]$/i;
  const JUNK_WORD_RE = /^(blank[_ ]audio|music|musical|applause|inaudible|silence|noise|intro|outro|interlude|instrumental)$/i;
  const MUSIC_ONLY_RE = /^[♪♫♬♩♭\s]+$/;

  /* ------------------------------------------------------------------ *
   *  Small helpers
   * ------------------------------------------------------------------ */
  function round3(n) { return Math.round(Number(n) * 1000) / 1000; }
  function clampNum(v, a, b) { return v < a ? a : v > b ? b : v; }
  function isFiniteNum(n) { return typeof n === 'number' && isFinite(n); }

  function makeError(kind, message, cause) {
    const err = new Error(message);
    err.kind = kind;
    if (cause !== undefined) err.cause = cause;
    return err;
  }

  function errorMessage(err) {
    if (!err) return 'unknown error';
    if (typeof err === 'string') return err;
    if (typeof err.message === 'string' && err.message) return err.message;
    try { return String(err); } catch (e) { return 'unknown error'; }
  }

  // Normalises any failure into { kind, message } with a stable vocabulary:
  // cancelled | offline | unsupported | decode | model | no-speech | needs-language
  function formatError(err) {
    if (err && typeof err === 'object' && typeof err.kind === 'string' && err.kind) {
      return { kind: err.kind, message: String(err.message || err.kind) };
    }
    const msg = errorMessage(err);
    if (/failed to fetch|network|load failed|err_internet|offline|timed?\s?out/i.test(msg)) {
      return { kind: 'offline', message: msg };
    }
    if (/not supported|unsupported|webgpu|wasm|webassembly/i.test(msg)) {
      return { kind: 'unsupported', message: msg };
    }
    return { kind: 'model', message: msg };
  }

  function fmtLrc(sec) {
    // Round to centiseconds first: floor((4.3 - 4) * 100) is 29 in floats.
    const totalCs = Math.max(0, Math.round((Number(sec) || 0) * 100));
    const m = Math.floor(totalCs / 6000), rem = Math.floor((totalCs % 6000) / 100), cs = totalCs % 100;
    const pad = (n) => (n < 10 ? '0' : '') + n;
    return pad(m) + ':' + pad(rem) + '.' + pad(cs);
  }

  function hasLetterOrNumber(s) {
    try { return /[\p{L}\p{N}]/u.test(s); }
    catch (e) { return /[A-Za-z0-9\u00C0-\u024F\u0600-\u06FF\u0900-\u0DFF\u0B80-\u0BFF]/.test(s); }
  }

  function langApi() {
    try {
      if (global.SargamLang && global.SargamLang.detectLanguage) return global.SargamLang;
      if (global.SargamApp && global.SargamApp.IT && global.SargamApp.IT.detectLanguage) return global.SargamApp.IT;
    } catch (e) { /* ignore */ }
    return null;
  }

  /* ------------------------------------------------------------------ *
   *  Language mapping + resolution
   * ------------------------------------------------------------------ */
  // Maps any app language code/name to a Whisper code.
  // Returns { requested, code|null, supported, mapped }.
  // "ta-IN" -> ta (supported, not mapped); "pnb" -> ur (mapped);
  // "or" (Odia) -> unsupported (Whisper has no Odia token).
  function mapLanguage(input) {
    const requested = input == null ? '' : String(input);
    let raw = requested.trim().toLowerCase().replace(/_/g, '-');
    if (!raw) return { requested: requested, code: null, supported: false, mapped: false };
    const nameKey = raw.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
    const hasName = (k) => Object.prototype.hasOwnProperty.call(NAME_TO_CODE, k);
    const nameHit = hasName(nameKey) ? nameKey
      : (nameKey.indexOf(' ') > 0 && hasName(nameKey.split(' ')[0]) ? nameKey.split(' ')[0] : null);
    if (nameHit) {
      const code = NAME_TO_CODE[nameHit];
      if (code === 'or') return { requested: requested, code: null, supported: false, mapped: false, reason: 'unsupported' };
      return { requested: requested, code: code, supported: true, mapped: true };
    }
    const primary = raw.split('-')[0];
    if (Object.prototype.hasOwnProperty.call(CODE_ALIASES, primary)) {
      const alias = CODE_ALIASES[primary];
      if (alias === '__unsupported__') return { requested: requested, code: null, supported: false, mapped: false, reason: 'unsupported' };
      return { requested: requested, code: alias, supported: true, mapped: true };
    }
    if (WHISPER_LANG_SET.has(primary)) {
      return { requested: requested, code: primary, supported: true, mapped: false };
    }
    return { requested: requested, code: null, supported: false, mapped: false, reason: 'unsupported' };
  }

  function finishHint(sourceValue, mapped, source, confidence) {
    return {
      requested: String(sourceValue == null ? '' : sourceValue),
      code: mapped.code, supported: true, mapped: !!mapped.mapped,
      source: source, confidence: confidence == null ? undefined : confidence,
      needsLanguage: false
    };
  }

  // Resolves which Whisper language to use for a track. Resolution order:
  // explicit override -> track.transcribeLang -> track.langOverride ->
  // stored metadata guess (track.transcribeAutoLang) -> title/artist guess
  // computed now -> track.langInfo (confidence >= 0.5). A fresh upload whose
  // lang is the default "en" with confidence 0 must NOT silently force
  // English: it yields needsLanguage instead, so the UI asks the user.
  // Metadata guesses are only trusted when confident; an "en" guess needs
  // strong lexical evidence because romanised Tamil/Hindi titles also look
  // like English to a script classifier.
  function languageHint(track, override, detectFn) {
    const t = (track && typeof track === 'object') ? track : {};
    const candidates = [];
    const push = (value, source, confidence, method) => {
      if (value != null && value !== '') candidates.push({ value: value, source: source, confidence: confidence, method: method || '' });
    };
    if (typeof override === 'string') push(override, 'override');
    else if (override && typeof override === 'object') push(override.code != null ? override.code : (override.lang != null ? override.lang : override.language), 'override');
    push(t.transcribeLang, 'track');
    push(t.langOverride, 'langOverride');

    const g = t.transcribeAutoLang;
    if (g) {
      if (typeof g === 'string') push(g, 'guess-string');
      else if (g.code) push(g.code, 'guess', Number(g.confidence) || 0, g.method || '');
    }
    if (!candidates.length) {
      const detect = typeof detectFn === 'function' ? detectFn : (langApi() ? langApi().detectLanguage : null);
      if (detect) {
        try {
          const text = [t.title, t.artist, t.album, t.fileName].filter(Boolean).join(' ');
          if (text.trim()) {
            const d = detect(text);
            if (d && d.code) push(d.code, 'computed-guess', Number(d.confidence) || 0, d.method || '');
          }
        } catch (e) { /* ignore */ }
      }
    }
    if (t.langInfo && t.langInfo.code) push(t.langInfo.code, 'langInfo', Number(t.langInfo.confidence) || 0, t.langInfo.method || '');

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const m = mapLanguage(c.value);
      if (c.source === 'guess-string') continue; // no confidence evidence: never trusted
      if (c.source === 'guess' || c.source === 'computed-guess') {
        if (!m.code) continue;
        const conf = Number(c.confidence) || 0;
        if (!(conf >= 0.6)) continue;
        if (m.code === 'en') {
          if (!(conf >= 0.9 && c.method && c.method !== 'fallback')) continue;
        }
        return finishHint(c.value, m, c.source, conf);
      }
      if (c.source === 'langInfo') {
        if (!m.code) continue;
        const conf = Number(c.confidence) || 0;
        if (m.code === 'en') {
          if (!(conf >= 0.9 && c.method && c.method !== 'fallback')) continue;
        } else if (conf < 0.5) {
          continue;
        }
        return finishHint(c.value, m, c.source, conf);
      }
      // Explicit choices (override/track/langOverride) win outright; if one
      // is unsupported we stop here rather than silently guessing another.
      if (m.code) return finishHint(c.value, m, c.source, c.confidence);
      return {
        requested: String(c.value), code: null, supported: false, mapped: false,
        source: c.source, reason: 'unsupported', needsLanguage: true
      };
    }
    return { requested: '', code: null, supported: false, mapped: false, source: null, reason: 'unknown', needsLanguage: true };
  }

  /* ------------------------------------------------------------------ *
   *  Chunk planning (30 s windows, core = window minus stride overlap)
   * ------------------------------------------------------------------ */
  function planChunks(durationSec, opts) {
    const o = opts || {};
    const chunkLen = isFiniteNum(Number(o.chunkLengthS)) && Number(o.chunkLengthS) > 0 ? Number(o.chunkLengthS) : CHUNK_LENGTH_S;
    const rawStride = isFiniteNum(Number(o.strideLengthS)) && Number(o.strideLengthS) >= 0 ? Number(o.strideLengthS) : STRIDE_LENGTH_S;
    // Cap the stride so cores can never invert (coreStart <= coreEnd).
    const stride = Math.min(rawStride, Math.max(0, chunkLen / 2 - 0.25));
    const duration = Number(durationSec);
    if (!isFinite(duration) || duration <= 0) return [];
    const step = Math.max(1, chunkLen - stride * 2);
    const out = [];
    let start = 0, index = 0;
    while (start < duration) {
      const end = Math.min(start + chunkLen, duration);
      const isLast = end >= duration;
      out.push({
        index: index, count: 0, start: round3(start), end: round3(end),
        coreStart: round3(index === 0 ? 0 : start + stride),
        coreEnd: round3(isLast ? duration : end - stride),
        isLast: isLast
      });
      index++;
      if (isLast) break;
      start += step;
    }
    for (let i = 0; i < out.length; i++) out[i].count = out.length;
    return out;
  }

  // Keeps words whose start falls inside the chunk core widened by EXPAND_S.
  // Whisper/DTW start estimates for the same sung word routinely jitter by
  // 20-150 ms between overlapping windows, so a hard core edge can drop a
  // boundary word from BOTH windows (or keep it in both). Keeping an expanded
  // core and clustering cross-chunk copies in mergeWords avoids both failure
  // modes. Pass expandS = 0 for the old hard partition.
  const CORE_EXPAND_S = 0.6;
  function selectCoreWords(words, plan, expandS) {
    if (!Array.isArray(words) || !plan) return [];
    const expand = isFiniteNum(Number(expandS)) ? Math.max(0, Number(expandS)) : CORE_EXPAND_S;
    const cs = Math.max(0, (Number(plan.coreStart) || 0) - expand);
    const ce = Number(plan.coreEnd) || 0;
    return words.filter((w) => {
      if (!w || !isFiniteNum(Number(w.start))) return false;
      const s = Number(w.start);
      if (s < cs - 1e-6) return false;
      return plan.isLast ? (s <= ce + expand + 1e-6) : (s < ce + expand - 1e-6);
    });
  }

  /* ------------------------------------------------------------------ *
   *  Whisper chunk normalisation -> timed words
   * ------------------------------------------------------------------ */
  function cleanWordText(raw) {
    let s = String(raw == null ? '' : raw).replace(/[\u00A0\u2000-\u200B\uFEFF]/g, ' ');
    s = s.replace(/[\[\]<>(){}*]/g, ' ').replace(/\s+/g, ' ').trim();
    return s;
  }

  // Splits a multi-token chunk (segment-style output) into per-word slices
  // proportional to token length, so the result always maps 1:1 to words.
  function expandTokens(text, start, end) {
    const toks = String(text || '').split(' ').filter(Boolean);
    if (!toks.length) return [];
    if (toks.length === 1) return [{ text: toks[0], start: round3(start), end: round3(end) }];
    const totalChars = toks.reduce((a, t) => a + t.length, 0) || toks.length;
    const span = Math.max(0, end - start);
    let cur = start;
    const out = [];
    toks.forEach((tok, i) => {
      let e = i === toks.length - 1 ? end : Math.min(end, cur + span * (tok.length / totalChars));
      if (!(e > cur)) e = Math.min(end, cur + 0.02);
      let s = cur;
      if (!(e > s)) { e = end; s = Math.max(start, end - 0.02); }
      out.push({ text: tok, start: round3(s), end: round3(e) });
      cur = e;
    });
    return out;
  }

  // Converts Transformers.js ASR output chunks
  // ([{ text: " word", timestamp: [start, end|null] }]) into clean timed
  // words: drops [BLANK_AUDIO]/(music)-style markers and punctuation-only
  // artefacts, splits multi-word chunks. Word-mode output is already collated
  // upstream, so no sub-word gluing is done here (it would merge segment-initial
  // words and whole CJK phrases into single tokens).
  function normalizeWordChunks(chunks) {
    const out = [];
    const list = Array.isArray(chunks) ? chunks : [];
    for (let ci = 0; ci < list.length; ci++) {
      const c = list[ci];
      if (!c || typeof c !== 'object') continue;
      const rawText = String(c.text == null ? '' : c.text);
      const trimmed = rawText.trim();
      if (!trimmed) continue;
      if (JUNK_TOKEN_RE.test(trimmed) || MUSIC_ONLY_RE.test(trimmed)) continue;
      let clean = cleanWordText(trimmed);
      if (!clean) continue;
      // Per-token junk filter: "(Music)", "[Applause] hello" etc. after stripping.
      const keptToks = clean.split(' ').filter((t) => t && !JUNK_WORD_RE.test(t));
      if (!keptToks.length) continue;
      clean = keptToks.join(' ');
      if (!hasLetterOrNumber(clean)) continue;
      let start = Number(c.start), end = Number(c.end);
      const ts = c.timestamp;
      if (Array.isArray(ts)) {
        if (!isFiniteNum(start)) start = Number(ts[0]);
        if (!isFiniteNum(end)) end = Number(ts[1]);
      }
      if (!isFiniteNum(start) || start < 0) start = out.length ? out[out.length - 1].end : 0;
      if (!isFiniteNum(end) || end <= start) {
        // Borrow the next chunk's start when available instead of fabricating +0.3 s.
        let nextStart = null;
        for (let ni = ci + 1; ni < list.length; ni++) {
          const nc = list[ni];
          if (!nc || typeof nc !== 'object') continue;
          let ns = Number(nc.start);
          if (!isFiniteNum(ns) && Array.isArray(nc.timestamp)) ns = Number(nc.timestamp[0]);
          if (isFiniteNum(ns) && ns > start) { nextStart = ns; break; }
          if (isFiniteNum(ns)) break;
        }
        end = nextStart != null ? Math.min(nextStart, start + 0.6) : start + 0.3;
        if (!(end > start)) end = start + 0.05;
      }
      start = round3(start); end = round3(end);
      const pieces = expandTokens(clean, start, end);
      for (let pi = 0; pi < pieces.length; pi++) out.push(pieces[pi]);
    }
    return out;
  }

  function clusterTextKey(s) {
    let t = String(s || '').toLowerCase();
    try { t = t.replace(/[^\p{L}\p{N}\s]/gu, ''); } catch (e) { t = t.replace(/[^A-Za-z0-9\u00C0-\u024F\u0600-\u06FF\u0900-\u0DFF\u0B80-\u0BFF\s]/g, ''); }
    return t.replace(/\s+/g, ' ').trim();
  }

  // Sorts words, removes duplicates, clamps overlaps so each word ends when
  // the next one starts — keeping karaoke highlighting on the sung word.
  // Duplicates come from overlapping transcription windows: the same sung
  // word estimated by two DIFFERENT chunks (tagged _chunk) with similar
  // normalised text and starts within 0.45 s is averaged into one; legitimate
  // same-chunk repeats ("la la") are never merged. The _chunk tag is internal
  // and stripped from the result.
  function mergeWords(words) {
    const arr = (Array.isArray(words) ? words : [])
      .filter((w) => w && w.text && isFiniteNum(Number(w.start)))
      .map((w) => {
        const s = round3(Math.max(0, Number(w.start)));
        let e = Number(w.end);
        if (!isFiniteNum(e) || e <= s) e = s + 0.05;
        const o = { text: String(w.text), start: s, end: round3(e) };
        if (w._chunk != null) o._chunk = w._chunk;
        return o;
      });
    arr.sort((a, b) => (a.start - b.start) || (a.end - b.end));
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const w = arr[i];
      const last = out[out.length - 1];
      if (last) {
        const sameText = last.text === w.text;
        const crossChunk = last._chunk != null && w._chunk != null && last._chunk !== w._chunk;
        const keyLast = clusterTextKey(last.text);
        const similar = crossChunk && keyLast !== '' && keyLast === clusterTextKey(w.text);
        if ((sameText && Math.abs(w.start - last.start) <= 0.05) || (similar && Math.abs(w.start - last.start) <= 0.45)) {
          last.start = round3((last.start + w.start) / 2);
          last.end = round3(Math.max(last.end, w.end));
          if (w.text.length > last.text.length) last.text = w.text;
          continue;
        }
        if (w.start === last.start && w.text !== last.text) {
          if (w.text.length > last.text.length) out[out.length - 1] = { text: w.text, start: w.start, end: w.end, _chunk: w._chunk };
          continue;
        }
      }
      out.push({ text: w.text, start: w.start, end: w.end, _chunk: w._chunk });
    }
    for (let i = 0; i < out.length - 1; i++) {
      if (out[i].end > out[i + 1].start && out[i + 1].start > out[i].start) out[i].end = round3(out[i + 1].start);
      if (out[i].end <= out[i].start) out[i].end = round3(out[i].start + 0.02);
    }
    return out.map((w) => ({ text: w.text, start: w.start, end: w.end }));
  }

  /* ------------------------------------------------------------------ *
   *  Lines + Enhanced LRC output
   * ------------------------------------------------------------------ */
  // Groups timed words into lyric lines: break on a long pause, on sentence
  // punctuation, after ~10 words, or beyond ~42 characters.
  function groupWordsIntoLines(words, opts) {
    const o = opts || {};
    const maxGap = isFiniteNum(Number(o.maxGapS)) ? Number(o.maxGapS) : 0.85;
    const maxChars = isFiniteNum(Number(o.maxChars)) && Number(o.maxChars) > 0 ? Number(o.maxChars) : 42;
    const maxWords = isFiniteNum(Number(o.maxWords)) && Number(o.maxWords) > 0 ? Number(o.maxWords) : 10;
    const list = Array.isArray(words) ? words : [];
    const lines = [];
    let cur = [];
    const flush = () => {
      if (!cur.length) return;
      lines.push({
        start: cur[0].start, end: cur[cur.length - 1].end,
        text: cur.map((w) => w.text).join(' '),
        words: cur.map((w) => ({ text: w.text, start: w.start, end: w.end }))
      });
      cur = [];
    };
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      if (!w || !w.text) continue;
      if (cur.length) {
        const prev = cur[cur.length - 1];
        const gap = Number(w.start) - Number(prev.end);
        const chars = cur.reduce((a, x) => a + String(x.text).length, 0) + cur.length;
        const sentenceEnd = /[.!?\u0964\u0965\u061F\u2026]\s*$/.test(String(prev.text));
        if (gap > maxGap || sentenceEnd || cur.length >= maxWords || (chars + 1 + String(w.text).length > maxChars && cur.length >= 2)) flush();
      }
      cur.push(w);
    }
    flush();
    return lines;
  }

  // [mm:ss.xx] <mm:ss.xx>word <mm:ss.xx>word … <mm:ss.xx>
  // The trailing tag closes the last word exactly; the parser in
  // word-timing.js reads it back as wordsExact timings mapping 1:1.
  function linesToEnhancedLRC(lines) {
    const list = Array.isArray(lines) ? lines : [];
    return list.map((line) => {
      const words = (line.words && line.words.length)
        ? line.words
        : String(line.text || '').split(/\s+/).filter(Boolean).map((t) => ({ text: t, start: line.start, end: line.end }));
      if (!words.length) return '';
      const body = words.map((w) => '<' + fmtLrc(w.start) + '>' + w.text).join(' ');
      return '[' + fmtLrc(line.start) + '] ' + body + ' <' + fmtLrc(line.end) + '>';
    }).filter(Boolean).join('\n');
  }

  // Last-resort estimate when Whisper returned text but no usable word
  // timestamps: spreads tokens evenly. Emitted as plain LRC (no word tags)
  // so the app marks those timings estimated, never exact.
  function wordsFromPlainText(text, startSec, endSec) {
    const toks = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
      .filter((t) => { const c = cleanWordText(t); return c && !JUNK_WORD_RE.test(c) && hasLetterOrNumber(c); });
    if (!toks.length) return [];
    let start = Number(startSec), end = Number(endSec);
    if (!isFiniteNum(start) || start < 0) start = 0;
    if (!isFiniteNum(end) || end <= start) end = start + toks.length * 0.45;
    const slot = (end - start) / toks.length;
    return toks.map((t, i) => ({ text: t, start: round3(start + i * slot), end: round3(start + (i + 1) * slot) }));
  }

  function fallbackPlainLRC(text, durationSec) {
    const toks = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
      .filter((t) => { const c = cleanWordText(t); return c && !JUNK_WORD_RE.test(c) && hasLetterOrNumber(c); });
    if (!toks.length) return '';
    const duration = Number(durationSec) || 0;
    const perLine = 10;
    const lines = [];
    for (let i = 0; i < toks.length; i += perLine) lines.push(toks.slice(i, i + perLine).join(' '));
    const availStart = Math.min(1, Math.max(0, duration * 0.03));
    const availEnd = Math.max(availStart + lines.length * 0.8, duration - 0.5);
    const slot = Math.max(0.4, (availEnd - availStart) / Math.max(1, lines.length));
    return lines.map((l, i) => '[' + fmtLrc(availStart + i * slot) + '] ' + l).join('\n');
  }

  /* ------------------------------------------------------------------ *
   *  Audio decoding / resampling (browser only; pure parts exported)
   * ------------------------------------------------------------------ */
  function resampleLinear(samples, fromRate, toRate) {
    const src = samples && samples.subarray ? samples : Float32Array.from(samples || []);
    const from = Number(fromRate) || SAMPLE_RATE, to = Number(toRate) || SAMPLE_RATE;
    if (!src.length || from === to) return Float32Array.from(src);
    const nOut = Math.max(1, Math.round((src.length - 1) * (to / from)) + 1);
    const out = new Float32Array(nOut);
    const ratio = from / to;
    for (let i = 0; i < nOut; i++) {
      const pos = i * ratio;
      const j = Math.floor(pos);
      const frac = pos - j;
      const a = src[j] || 0;
      const b = j + 1 < src.length ? src[j + 1] : a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  // AudioBuffer-like -> mono 16 kHz Float32Array (channel average, then
  // linear resample when the buffer is not already 16 kHz).
  function bufferToMono16k(buffer) {
    if (!buffer || typeof buffer.getChannelData !== 'function') {
      throw makeError('decode', 'Not a decoded audio buffer.');
    }
    const ch = Math.max(1, Math.floor(Number(buffer.numberOfChannels) || 1));
    let mono;
    try {
      if (ch === 1) {
        mono = Float32Array.from(buffer.getChannelData(0));
      } else {
        const d0 = buffer.getChannelData(0);
        mono = new Float32Array(d0.length);
        for (let c = 0; c < ch; c++) {
          const d = c === 0 ? d0 : buffer.getChannelData(c);
          const n = Math.min(mono.length, d.length);
          for (let i = 0; i < n; i++) mono[i] += d[i];
        }
        for (let i = 0; i < mono.length; i++) mono[i] /= ch;
      }
    } catch (e) {
      throw makeError('decode', 'Could not read the decoded audio channels.', e);
    }
    const rate = Number(buffer.sampleRate) || SAMPLE_RATE;
    return rate === SAMPLE_RATE ? mono : resampleLinear(mono, rate, SAMPLE_RATE);
  }

  function measurePeak(samples) {
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const v = Math.abs(samples[i]);
      if (v > peak) peak = v;
    }
    return peak;
  }

  // Validates + gently normalises decoded samples. Throws typed errors.
  function assertTranscribable(samples) {
    const data = samples && samples.subarray ? samples : Float32Array.from(samples || []);
    const duration = data.length / SAMPLE_RATE;
    if (!data.length || duration < 0.5) {
      throw makeError('decode', 'Audio is too short to transcribe (under half a second).');
    }
    const peak = measurePeak(data);
    if (peak < 1e-4) {
      throw makeError('no-speech', 'This audio is silent — no singing to transcribe.');
    }
    let work = data;
    if (peak < 0.25) {
      work = new Float32Array(data.length);
      const gain = 0.8 / peak;
      for (let i = 0; i < data.length; i++) work[i] = data[i] * gain;
    }
    return { samples: work, duration: duration, peak: peak };
  }

  function toArrayBuffer(input) {
    if (input instanceof ArrayBuffer) return input;
    if (ArrayBuffer.isView && ArrayBuffer.isView(input)) {
      return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
    }
    return null;
  }

  // File/Blob/ArrayBuffer -> mono 16 kHz samples (browser Web Audio only).
  async function decodeToMono16k(input) {
    const AC = global.AudioContext || global.webkitAudioContext;
    const OAC = global.OfflineAudioContext || global.webkitOfflineAudioContext;
    if (!AC && !OAC) {
      throw makeError('unsupported', 'Web Audio decoding is unavailable in this browser.');
    }
    let buf = toArrayBuffer(input);
    if (!buf) {
      if (input && typeof input.arrayBuffer === 'function') buf = await input.arrayBuffer();
      else if (typeof Response !== 'undefined') buf = await new Response(input).arrayBuffer();
    }
    if (!buf) throw makeError('decode', 'Could not read this audio file.');
    let buffer = null;
    let firstErr = null;
    try {
      if (OAC) {
        const ctx = new OAC(1, 1, SAMPLE_RATE);
        buffer = await ctx.decodeAudioData(buf.slice(0));
      } else {
        const ctx = new AC({ sampleRate: SAMPLE_RATE });
        buffer = await ctx.decodeAudioData(buf.slice(0));
        try { if (ctx.close) await ctx.close(); } catch (e) { /* ignore */ }
      }
    } catch (e) {
      firstErr = e;
      try {
        if (AC) {
          const ctx = new AC();
          buffer = await ctx.decodeAudioData(buf.slice(0));
          try { if (ctx.close) await ctx.close(); } catch (e2) { /* ignore */ }
        }
      } catch (e3) { /* handled below */ }
    }
    if (!buffer) {
      throw makeError('decode', 'Could not decode this audio (' + errorMessage(firstErr || 'decode failed') + '). Try MP3, WAV or M4A.', firstErr || undefined);
    }
    return assertTranscribable(bufferToMono16k(buffer)).samples;
  }

  /* ------------------------------------------------------------------ *
   *  Model loading (lazy, cached; WebGPU with WASM fallback)
   * ------------------------------------------------------------------ */
  let tfModulePromise = null;
  const pipelineCache = new Map();
  let sessionWebgpuBroken = false;

  function loadTransformers() {
    if (!tfModulePromise) {
      tfModulePromise = import(/* webpackIgnore: true */ CDN_URL).catch((e) => {
        tfModulePromise = null;
        const f = formatError(e);
        if (f.kind === 'model') f.kind = 'offline';
        throw makeError(f.kind, 'Could not load the speech-recognition runtime from the CDN. Check your connection and try again.', e);
      });
    }
    return tfModulePromise;
  }

  function modelIdFor(key) {
    const raw = String(key == null ? 'base' : key).trim();
    if (!raw) return MODELS.base;
    if (raw.indexOf('/') >= 0) return raw;
    const clean = raw.toLowerCase().replace(/^whisper-/, '');
    return MODELS[clean] || MODELS.base;
  }

  function modelLabelFor(modelId) {
    const parts = String(modelId || '').split('/');
    return parts[parts.length - 1] || 'whisper-base';
  }

  async function webgpuAvailable() {
    try {
      if (!global.navigator || !navigator.gpu || typeof navigator.gpu.requestAdapter !== 'function') return false;
      const adapter = await navigator.gpu.requestAdapter();
      return !!adapter;
    } catch (e) { return false; }
  }

  // Device/dtype selection. WebGPU prefers the documented combo
  // fp32 encoder + q4 decoder (fp16 encoder + q4f16 decoder when the
  // shader-f16 feature exists); WASM uses the compact q8 build.
  async function chooseDevice(prefer) {
    const p = String(prefer || 'auto').toLowerCase();
    if (p === 'wasm') return { device: 'wasm', dtype: 'q8', webgpu: false };
    if (p === 'auto' && sessionWebgpuBroken) return { device: 'wasm', dtype: 'q8', webgpu: false };
    const hasGpu = await webgpuAvailable();
    if (!hasGpu) return { device: 'wasm', dtype: 'q8', webgpu: false };
    let f16 = false;
    try {
      const adapter = await navigator.gpu.requestAdapter();
      f16 = !!(adapter && adapter.features && typeof adapter.features.has === 'function' && adapter.features.has('shader-f16'));
    } catch (e) { /* ignore */ }
    return {
      device: 'webgpu', webgpu: true, f16: f16,
      dtype: f16 ? { encoder_model: 'fp16', decoder_model_merged: 'q4f16' } : { encoder_model: 'fp32', decoder_model_merged: 'q4' }
    };
  }

  function loadingMessage(p) {
    if (!p || typeof p !== 'object') return 'Loading Whisper model…';
    if (p.status === 'ready') return 'Whisper model ready.';
    if (p.file) {
      const pct = typeof p.progress === 'number' ? Math.round(p.progress) : 0;
      return 'Downloading Whisper model (' + p.file + (pct > 0 ? ' ' + pct + '%' : '') + ')…';
    }
    return 'Loading Whisper model…';
  }

  function pipelineCacheKey(modelId, cfg) {
    return modelId + '|' + cfg.device + '|' + (cfg.device === 'wasm' ? 'q8' : JSON.stringify(cfg.dtype));
  }

  // Evicts a broken cached pipeline (failed WebGPU session) and disposes it, so
  // later transcriptions neither re-pay the failing GPU attempt nor keep both
  // the GPU and WASM sessions resident at once.
  function evictPipeline(modelId, cfg, asr) {
    try { pipelineCache.delete(pipelineCacheKey(modelId, cfg)); } catch (e) { /* ignore */ }
    try { if (asr && typeof asr.dispose === 'function') asr.dispose(); } catch (e) { /* ignore */ }
  }

  async function getPipeline(modelKey, deviceCfg, hooks) {
    const modelId = modelIdFor(modelKey);
    const cfg = deviceCfg || { device: 'wasm', dtype: 'q8' };
    const cacheKey = pipelineCacheKey(modelId, cfg);
    if (pipelineCache.has(cacheKey)) return pipelineCache.get(cacheKey); // in-flight promise or ready pipeline
    const promise = (async () => {
      const tf = await loadTransformers();
      if (!tf || typeof tf.pipeline !== 'function') {
        throw makeError('unsupported', 'The speech-recognition runtime failed to load correctly in this browser.');
      }
      const onProgress = (p) => {
        try {
          if (hooks && hooks.onProgress) {
            hooks.onProgress({
              stage: 'loading-model',
              pct: p && typeof p.progress === 'number' ? clampNum(Math.round(p.progress), 0, 100) : 0,
              message: loadingMessage(p)
            });
          }
        } catch (e) { /* ignore */ }
      };
      const opts = { progress_callback: onProgress };
      if (cfg.device === 'webgpu') { opts.device = 'webgpu'; opts.dtype = cfg.dtype; }
      else { opts.device = 'wasm'; opts.dtype = 'q8'; }
      try {
        return await tf.pipeline('automatic-speech-recognition', modelId, opts);
      } catch (e) {
        throw makeError(formatError(e).kind === 'offline' ? 'offline' : 'model',
          'Could not load the Whisper model (' + modelId + '): ' + errorMessage(e), e);
      }
    })();
    pipelineCache.set(cacheKey, promise);
    try {
      const asr = await promise;
      pipelineCache.set(cacheKey, asr); // swap the in-flight promise for the ready pipeline
      return asr;
    } catch (e) {
      if (pipelineCache.get(cacheKey) === promise) pipelineCache.delete(cacheKey);
      throw e;
    }
  }

  function mapAsrError(e) {
    if (e && e.kind) return e;
    const f = formatError(e);
    return makeError(f.kind, 'Transcription failed: ' + f.message, e);
  }

  // True when an inference/load failure smells like a device/session problem
  // (worth one WebGPU -> WASM retry), as opposed to bad input or OOM.
  function looksDeviceError(e) {
    const msg = errorMessage(e) + ' ' + ((e && e.name) || '');
    return /webgpu|adapter|device|session|onnx|wasm|shader|gpu|backend/i.test(msg);
  }

  /* ------------------------------------------------------------------ *
   *  Core transcription
   * ------------------------------------------------------------------ */
  // opts: { language (Whisper code, required), model: 'base'|'tiny'|modelId,
  //         device: 'auto'|'webgpu'|'wasm', onProgress({stage,pct,message,...}),
  //         isCancelled(), signal }
  // Resolves { lrc, text, words, lines, wordsExact, language, model,
  //            modelLabel, device, duration } or rejects with a typed error.
  async function transcribeSamples(samples, opts) {
    const o = opts || {};
    const data = samples && samples.subarray ? samples : Float32Array.from(samples || []);
    const duration = data.length / SAMPLE_RATE;
    if (!data.length || duration < 0.5) {
      throw makeError('decode', 'Audio is too short to transcribe (under half a second).');
    }
    const langInfo = mapLanguage(o.language);
    if (!langInfo.code) {
      throw makeError('needs-language', 'Pick the singing language before transcribing — Whisper needs it for accurate Tamil/Hindi/Urdu words.');
    }
    const progress = (p) => { if (o.onProgress) { try { o.onProgress(p); } catch (e) { /* ignore */ } } };
    const cancelled = () => {
      try {
        if (o.isCancelled && o.isCancelled()) return true;
        if (o.signal && o.signal.aborted) return true;
      } catch (e) { /* ignore */ }
      return false;
    };
    if (cancelled()) throw makeError('cancelled', 'Transcription cancelled.');

    const checked = assertTranscribable(data);
    const work = checked.samples;
    const modelId = modelIdFor(o.model || 'base');

    progress({ stage: 'loading-model', pct: 0, message: 'Loading Whisper model…' });
    let deviceCfg = await chooseDevice(o.device || 'auto');
    let asr;
    try {
      asr = await getPipeline(modelId, deviceCfg, { onProgress: progress });
    } catch (e) {
      if (cancelled()) throw makeError('cancelled', 'Transcription cancelled.');
      if (deviceCfg.device === 'webgpu') {
        if (looksDeviceError(e)) sessionWebgpuBroken = true;
        evictPipeline(modelId, deviceCfg, null);
        deviceCfg = { device: 'wasm', dtype: 'q8', webgpu: false };
        asr = await getPipeline(modelId, deviceCfg, { onProgress: progress });
      } else throw e;
    }
    if (cancelled()) throw makeError('cancelled', 'Transcription cancelled.');

    const plans = planChunks(duration);
    const coreWords = [];
    const textParts = [];
    for (let pi = 0; pi < plans.length; pi++) {
      const plan = plans[pi];
      if (cancelled()) throw makeError('cancelled', 'Transcription cancelled.');
      progress({
        stage: 'transcribing',
        pct: plans.length ? Math.round((plan.index / plans.length) * 100) : 0,
        message: 'Transcribing ' + (plan.index + 1) + ' of ' + plans.length + '…',
        chunkIndex: plan.index, chunkCount: plans.length
      });
      const slice = work.subarray(Math.floor(plan.start * SAMPLE_RATE), Math.floor(plan.end * SAMPLE_RATE));
      const callOpts = { language: langInfo.code, task: 'transcribe', return_timestamps: 'word' };
      let out;
      try {
        out = await asr(slice, callOpts);
      } catch (e) {
        if (cancelled()) throw makeError('cancelled', 'Transcription cancelled.');
        if (deviceCfg.device === 'webgpu' && looksDeviceError(e)) {
          sessionWebgpuBroken = true;
          evictPipeline(modelId, deviceCfg, asr);
          deviceCfg = { device: 'wasm', dtype: 'q8', webgpu: false };
          asr = await getPipeline(modelId, deviceCfg, { onProgress: progress });
          try {
            out = await asr(slice, callOpts);
          } catch (e2) {
            if (cancelled()) throw makeError('cancelled', 'Transcription cancelled.');
            throw mapAsrError(e2);
          }
        } else {
          throw mapAsrError(e);
        }
      }
      if (cancelled()) throw makeError('cancelled', 'Transcription cancelled.');
      if (out && typeof out.text === 'string' && out.text.trim()) textParts.push(out.text.trim());
      const offsetWords = normalizeWordChunks(out && out.chunks).map((w) => ({
        text: w.text, start: w.start + plan.start, end: w.end + plan.start, _chunk: plan.index
      }));
      const core = selectCoreWords(offsetWords, plan);
      for (let i = 0; i < core.length; i++) coreWords.push(core[i]);
    }
    progress({ stage: 'done', pct: 100, message: 'Transcription finished.' });

    const words = mergeWords(coreWords.map((w) => ({
      text: w.text,
      start: clampNum(Number(w.start), 0, duration),
      end: clampNum(Number(w.end), 0, duration),
      _chunk: w._chunk
    })));

    if (!words.length) {
      const joined = textParts.join(' ').replace(/\s+/g, ' ').trim();
      if (joined) {
        const lrc = fallbackPlainLRC(joined, duration);
        if (lrc) {
          return {
            lrc: lrc, text: joined, words: wordsFromPlainText(joined, 0, duration), lines: [],
            wordsExact: false, language: langInfo.code, model: modelId, modelLabel: modelLabelFor(modelId),
            device: deviceCfg.device, duration: duration
          };
        }
      }
      throw makeError('no-speech', 'Whisper heard no singing in this file. Check the language choice and try again.');
    }

    const lines = groupWordsIntoLines(words);
    return {
      lrc: linesToEnhancedLRC(lines),
      text: words.map((w) => w.text).join(' '),
      words: words, lines: lines, wordsExact: true,
      language: langInfo.code, model: modelId, modelLabel: modelLabelFor(modelId),
      device: deviceCfg.device, duration: duration
    };
  }

  // File/Blob/ArrayBuffer -> decode -> transcribe.
  async function transcribeFile(input, opts) {
    const o = opts || {};
    if (o.onProgress) { try { o.onProgress({ stage: 'decoding', pct: 0, message: 'Decoding audio…' }); } catch (e) { /* ignore */ } }
    const samples = await decodeToMono16k(input);
    return transcribeSamples(samples, o);
  }

  // Already-decoded AudioBuffer -> transcribe. When the buffer is not 16 kHz
  // and OfflineAudioContext is available, resample through a proper render
  // (anti-aliased) instead of the linear fallback. Cancellation is cooperative
  // at chunk boundaries: decode/render cannot be interrupted mid-flight, only
  // discarded afterwards by the caller via its token checks.
  async function transcribeBuffer(buffer, opts) {
    const o = opts || {};
    if (o.onProgress) { try { o.onProgress({ stage: 'decoding', pct: 0, message: 'Decoding audio…' }); } catch (e) { /* ignore */ } }
    let samples = null;
    const rate = (buffer && Number(buffer.sampleRate)) || SAMPLE_RATE;
    const OAC = global.OfflineAudioContext || global.webkitOfflineAudioContext;
    if (buffer && rate !== SAMPLE_RATE && OAC && typeof buffer.duration === 'number') {
      try {
        const len = Math.max(1, Math.ceil(buffer.duration * SAMPLE_RATE));
        const ctx = new OAC(Math.max(1, buffer.numberOfChannels || 1), len, SAMPLE_RATE);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);
        src.start();
        const rendered = await ctx.startRendering();
        samples = bufferToMono16k(rendered);
      } catch (e) { samples = null; }
    }
    if (!samples) samples = bufferToMono16k(buffer);
    return transcribeSamples(assertTranscribable(samples).samples, o);
  }

  /* ------------------------------------------------------------------ *
   *  Public API
   * ------------------------------------------------------------------ */
  const API = {
    version: '1.0.0',
    TRANSFORMERS_VERSION: TRANSFORMERS_VERSION,
    CDN_URL: CDN_URL,
    MODELS: MODELS,
    SAMPLE_RATE: SAMPLE_RATE,
    CHUNK_LENGTH_S: CHUNK_LENGTH_S,
    STRIDE_LENGTH_S: STRIDE_LENGTH_S,
    WHISPER_LANGS: WHISPER_LANGS,
    mapLanguage: mapLanguage,
    languageHint: languageHint,
    planChunks: planChunks,
    selectCoreWords: selectCoreWords,
    normalizeWordChunks: normalizeWordChunks,
    chunksToWords: normalizeWordChunks,
    mergeWords: mergeWords,
    groupWordsIntoLines: groupWordsIntoLines,
    linesToEnhancedLRC: linesToEnhancedLRC,
    wordsFromPlainText: wordsFromPlainText,
    fallbackPlainLRC: fallbackPlainLRC,
    resampleLinear: resampleLinear,
    bufferToMono16k: bufferToMono16k,
    assertTranscribable: assertTranscribable,
    decodeToMono16k: decodeToMono16k,
    chooseDevice: chooseDevice,
    webgpuAvailable: webgpuAvailable,
    getPipeline: getPipeline,
    transcribeSamples: transcribeSamples,
    transcribeBuffer: transcribeBuffer,
    transcribeFile: transcribeFile,
    formatError: formatError
  };

  global.SargamTranscribe = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
