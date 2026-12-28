/*!
 * Sargam Word Timing
 * Word-level karaoke timing for lyric lines:
 *   - splitWords(text)                         tokenise a line without losing punctuation or RTL text
 *   - buildWordTimings(line, opts)             estimate per-word start/end inside a line window
 *   - buildLinesWordTimings(lines, opts)       attach words to every line in a track
 *   - parseEnhancedLine(raw, start, end, off)  parse Enhanced LRC <mm:ss.xx> word tags exactly
 *   - wordsMatchLine(words, text)              1:1 guard so highlighting never lands on the wrong word
 *   - activeWordIndex(words, t)                index of the word being sung at time t (-1 if none)
 *   - lastSpokenIndex(words, t)                index of the most recent word that has started
 *
 * Dependency-free UMD. Works as window.SargamWords and as a CommonJS module.
 */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  Unicode helpers (with conservative fallbacks for old engines)
   * ------------------------------------------------------------------ */
  let RE_LETTER, RE_MARK, RE_LATIN_ONE;
  try {
    RE_LETTER = /[\p{L}\p{N}]/u;
    RE_MARK = /\p{M}/u;
    RE_LATIN_ONE = /[A-Za-z\u00C0-\u024F]/u;
  } catch (e) {
    RE_LETTER = /[A-Za-z0-9\u00C0-\u02AF\u0300-\u036F\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u0DFF]/;
    RE_MARK = /[\u0300-\u036F\u0483-\u0489\u0591-\u05BD\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962-\u0963]/;
    RE_LATIN_ONE = /[A-Za-z\u00C0-\u024F]/;
  }
  const RE_PUNCT_ONLY = (function () {
    try { return /^[\p{P}\p{S}\s]+$/u; } catch (e) { return /^[^\p{L}\p{N}]+$/; }
  })();
  const RE_LATIN_ALL = /[A-Za-z\u00C0-\u024F]/g;
  const RE_LATIN_ONE_G = /[A-Za-z\u00C0-\u024F]/;
  const RE_VOWEL_GROUP = /[aeiouy\u00E0-\u00FC]+/g;

  function nfc(s) {
    const str = String(s == null ? '' : s);
    if (typeof str.normalize !== 'function') return str;
    try { return str.normalize('NFC'); } catch (e) { return str; }
  }
  function cleanSpaces(s) {
    return nfc(String(s == null ? '' : s).replace(/[\u00A0\u200B\uFEFF]/g, ' ')).replace(/\s+/g, ' ').trim();
  }
  function round3(n) { return Math.round(n * 1000) / 1000; }
  function isFiniteNum(n) { return typeof n === 'number' && isFinite(n); }

  /* ------------------------------------------------------------------ *
   *  Tokenisation + line/word mapping guard
   * ------------------------------------------------------------------ */
  function splitWords(text) {
    const clean = cleanSpaces(text);
    if (!clean) return [];
    return clean.split(' ');
  }

  // True only when words[] maps 1:1 onto the displayed line text (same count, same tokens).
  // Player and film renderer both refuse word-by-word rendering when this is false.
  function wordsMatchLine(words, text) {
    if (!Array.isArray(words) || !words.length) return false;
    const tokens = splitWords(text);
    if (!tokens.length || tokens.length !== words.length) return false;
    for (let i = 0; i < tokens.length; i++) {
      const w = words[i];
      if (!w || typeof w.text !== 'string') return false;
      if (cleanSpaces(w.text) !== tokens[i]) return false;
    }
    return true;
  }

  /* ------------------------------------------------------------------ *
   *  Weight heuristics for estimated timing (syllable/akshara weighted)
   * ------------------------------------------------------------------ */
  function latinSyllables(word) {
    const s = String(word || '').toLowerCase().replace(/[^a-z\u00E0-\u00FC]/g, '');
    if (!s) return 1;
    const groups = s.match(RE_VOWEL_GROUP);
    let n = groups ? groups.length : 0;
    // Silent trailing "e" (but not "-le" like "little" / "table").
    if (n > 1 && /[^aeiouy]e$/.test(s) && !/[^aeiouy]le$/.test(s)) n--;
    return Math.max(1, Math.min(7, n));
  }

  function countBaseLetters(str) {
    let n = 0;
    for (const ch of String(str || '')) {
      if (RE_MARK.test(ch)) continue;
      if (RE_LETTER.test(ch)) n++;
    }
    return n;
  }

  function wordWeight(rawWord) {
    const word = String(rawWord || '');
    if (!word || RE_PUNCT_ONLY.test(word)) return 0.35;
    const latinCount = (word.match(RE_LATIN_ALL) || []).length;
    const nonLatin = word.replace(RE_LATIN_ALL, '');
    const otherBases = countBaseLetters(nonLatin);
    if (latinCount > 0 && otherBases === 0) return latinSyllables(word);
    if (latinCount > 0) return Math.max(0.8, latinSyllables(word) + otherBases * 0.9);
    return Math.max(0.8, otherBases * 0.9 + 0.1);
  }

  function pauseWeight(rawWord) {
    let s = String(rawWord || '').replace(/["'\u201D\u2019\u00BB)\]}]+$/g, '');
    if (!s) return 0;
    if (/\.{3,}|\u2026/.test(s) && /[.\u2026]+$/.test(s)) return 1.05;
    if (/[.?!\u0964\u0965\u061F\u06D4]$/.test(s)) return 0.85;
    if (/[,;:\u060C\u061B]$/.test(s)) return 0.5;
    if (/[\u2014\u2013-]$/.test(s) && s.length > 1) return 0.35;
    return 0;
  }

  /* ------------------------------------------------------------------ *
   *  Estimated timing inside a line window
   * ------------------------------------------------------------------ */
  function buildWordTimings(line, opts) {
    const src = line && typeof line === 'object' ? line : { text: line == null ? '' : line };
    const words = splitWords(src.text);
    if (!words.length) return [];
    let start = Number(src.start);
    if (!isFinite(start) || start < 0) start = 0;
    let end = Number(src.end);
    if (!isFinite(end) || end <= start) end = start + Math.max(0.6, words.length * 0.45);
    const total = end - start;
    if (!(total > 0)) return [];

    const n = words.length;
    // Leave a little breath at the end, and cap punctuation pauses to 22% of the window so
    // a comma-heavy line never starves the words themselves.
    const tail = Math.min(0.12, total * 0.03);
    const avail = Math.max(0.02, total - tail);
    const weights = words.map(wordWeight);
    const pauses = words.map(pauseWeight);
    let speechW = 0;
    for (let i = 0; i < n; i++) speechW += weights[i];
    if (!(speechW > 0)) speechW = n;
    let pauseW = 0;
    for (let i = 0; i < n - 1; i++) pauseW += pauses[i];
    const naivePause = pauseW > 0 ? avail * pauseW / (speechW + pauseW) : 0;
    const pauseBudget = Math.min(naivePause, avail * 0.22);
    const speechBudget = Math.max(0.01, avail - pauseBudget);

    const raw = [];
    let cursor = start;
    for (let i = 0; i < n; i++) {
      const dur = speechBudget * (weights[i] / speechW);
      const ws = cursor;
      const we = ws + dur;
      raw.push({ text: words[i], start: ws, end: we });
      cursor = we;
      if (i < n - 1 && pauseW > 0) cursor += pauseBudget * (pauses[i] / pauseW);
    }

    // Round to milliseconds and guarantee monotonically increasing, non-zero-length words.
    const out = [];
    let prevEnd = start;
    for (let i = 0; i < n; i++) {
      let ws = i === 0 ? start : Math.max(prevEnd, raw[i].start);
      ws = Math.min(ws, end);
      let we = Math.max(raw[i].end, ws + 0.005);
      if (i === n - 1) we = Math.min(end, we);
      if (we <= ws) we = Math.min(end, ws + 0.005);
      if (we <= ws) we = ws + 0.001;
      const w = { text: raw[i].text, start: round3(ws), end: round3(we) };
      if (w.end <= w.start) w.end = Math.round((w.start + 0.01) * 1000) / 1000;
      out.push(w);
      prevEnd = we;
    }
    // Last line of defence: never let a rounded end overrun the next rounded start.
    for (let i = 0; i < n - 1; i++) {
      if (out[i].end > out[i + 1].start) out[i].end = out[i + 1].start;
      if (out[i].end <= out[i].start) out[i].end = Math.round((out[i].start + 0.005) * 1000) / 1000;
    }
    // Millisecond rounding must never push the first word before the line start or the last
    // word past the line end (e.g. start 23.52941 → round3 23.529 would leak 0.4 ms early).
    const startIn = Math.ceil(start * 1000 - 1e-6) / 1000;
    if (out[0].start < start && startIn < out[0].end) out[0].start = startIn;
    const endIn = Math.floor(end * 1000 + 1e-6) / 1000;
    if (out[n - 1].end > end && endIn > out[n - 1].start) out[n - 1].end = endIn;
    return out;
  }

  // Attach word timings to every line. Existing word arrays that still map 1:1 to the line text
  // are preserved (unless opts.force); everything else gets estimated timings.
  function buildLinesWordTimings(lines, opts) {
    const o = opts || {};
    if (!Array.isArray(lines)) return lines;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line || !line.text) continue;
      const existingOk = Array.isArray(line.words) && line.words.length > 0 && wordsMatchLine(line.words, line.text);
      if (existingOk && !o.force) continue;
      const words = buildWordTimings({ text: line.text, start: line.start, end: line.end, lang: line.lang || o.lang }, o);
      if (words.length) {
        line.words = words;
        line.wordsExact = false;
      } else {
        delete line.words;
        delete line.wordsExact;
      }
    }
    return lines;
  }

  /* ------------------------------------------------------------------ *
   *  Enhanced LRC word tags: <mm:ss.xx>word ...
   *  A trailing tag with no following word (e.g. "... <00:12.00>") closes the last word.
   *  Tags that split a word (e.g. "<t1>Hel<t2>lo") are glued back into one word so the
   *  result always maps 1:1 onto the tag-free line text.
   * ------------------------------------------------------------------ */
  function tagToSeconds(m, s, frac) {
    let f = 0;
    if (frac != null) {
      const n = parseInt(frac, 10) || 0;
      f = frac.length === 1 ? n / 10 : frac.length === 2 ? n / 100 : n / 1000;
    }
    return (parseInt(m, 10) || 0) * 60 + (parseInt(s, 10) || 0) + f;
  }

  function parseEnhancedLine(raw, start, end, offset) {
    const src = String(raw == null ? '' : raw);
    const tagRe = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
    const off = Number(offset) || 0;
    const tags = [];
    let m;
    while ((m = tagRe.exec(src))) {
      tags.push({ index: m.index, length: m[0].length, time: Math.max(0, tagToSeconds(m[1], m[2], m[3]) + off) });
    }
    if (!tags.length) return null;
    // Untagged text before the first tag cannot be word-timed exactly.
    if (src.slice(0, tags[0].index).trim()) return null;

    const parts = [];
    for (let i = 0; i < tags.length; i++) {
      const from = tags[i].index + tags[i].length;
      const to = i + 1 < tags.length ? tags[i + 1].index : src.length;
      parts.push({ time: tags[i].time, text: src.slice(from, to) });
    }

    const words = [];
    let prevEndsSpace = true;
    for (let pi = 0; pi < parts.length; pi++) {
      const part = parts[pi];
      const nextT = pi + 1 < parts.length ? parts[pi + 1].time : null;
      const text = part.text;
      if (!text) {
        // Trailing (or whitespace-less) tag: closes the previous word when it is later.
        if (words.length && nextT != null && nextT > words[words.length - 1].start) {
          words[words.length - 1].end = nextT;
        }
        prevEndsSpace = true;
        continue;
      }
      const tokenRe = /\S+/g;
      let tm;
      while ((tm = tokenRe.exec(text))) {
        const tokText = tm[0];
        let spaceBefore;
        if (tm.index > 0) spaceBefore = /\s/.test(text.charAt(tm.index - 1));
        else spaceBefore = prevEndsSpace;
        if (!spaceBefore && words.length) {
          // Sub-word tag: glue this piece onto the previous word.
          const last = words[words.length - 1];
          last.text += tokText;
          if (nextT != null && nextT > last.start) last.end = nextT;
        } else {
          const w = { text: tokText, start: part.time, end: nextT != null && nextT > part.time ? nextT : null };
          words.push(w);
        }
      }
      prevEndsSpace = /\s$/.test(text);
    }
    if (!words.length) return null;

    // Tags must not run backwards; clamp out-of-order stamps to the previous start.
    for (let i = 1; i < words.length; i++) {
      if (!(words[i].start >= words[i - 1].start)) words[i].start = words[i - 1].start;
    }

    let lineEnd = Number(end);
    const fallbackEnd = isFinite(lineEnd) && lineEnd > 0 ? lineEnd : null;

    // When one tag covers several words ("<t1>one two <t2>three"), share [t1, t2] between
    // them using the same syllable weighting as estimated timing.
    let i = 0;
    while (i < words.length) {
      let j = i;
      while (j + 1 < words.length && Math.abs(words[j + 1].start - words[i].start) < 1e-6) j++;
      if (j > i) {
        let ge = null;
        if (j + 1 < words.length && words[j + 1].start > words[i].start) ge = words[j + 1].start;
        for (let k = i; k <= j; k++) {
          const e = words[k].end;
          if (e != null && isFinite(e) && e > words[i].start) ge = ge == null ? e : Math.max(ge, e);
        }
        if (ge == null || !(ge > words[i].start)) {
          ge = fallbackEnd != null && fallbackEnd > words[i].start ? fallbackEnd : words[i].start + 0.45 * (j - i + 1);
        }
        const sub = buildWordTimings({ text: words.slice(i, j + 1).map((w) => w.text).join(' '), start: words[i].start, end: ge });
        for (let k = i; k <= j; k++) {
          const sw = sub[k - i];
          if (sw) { words[k].start = sw.start; words[k].end = sw.end; }
        }
      }
      i = j + 1;
    }

    const out = [];
    for (let k = 0; k < words.length; k++) {
      const w = words[k];
      let ws = w.start;
      let we;
      if (k + 1 < words.length) {
        // Each word lasts until the next word starts (standard Enhanced LRC semantics).
        we = words[k + 1].start;
      } else {
        we = (w.end != null && isFinite(w.end) && w.end > ws) ? w.end : null;
        if (we == null) we = fallbackEnd != null && fallbackEnd > ws ? fallbackEnd : ws + 0.45;
        if (fallbackEnd != null && fallbackEnd > ws && we > fallbackEnd) we = fallbackEnd;
      }
      if (!(we > ws)) we = ws + 0.02;
      out.push({ text: w.text, start: round3(ws), end: round3(we) });
      if (out[out.length - 1].end <= out[out.length - 1].start) out[out.length - 1].end = round3(out[out.length - 1].start + 0.005);
    }

    return {
      text: out.map((w) => w.text).join(' '),
      words: out,
      exact: true,
      start: out[0].start,
      end: out[out.length - 1].end
    };
  }

  /* ------------------------------------------------------------------ *
   *  Runtime lookups (used by player UI and film renderer every frame)
   * ------------------------------------------------------------------ */
  // The word being sung at time t. Returns -1 before the first word, in gaps between words,
  // and after the last word (so no shimmer runs on a silent beat).
  function activeWordIndex(words, t) {
    if (!Array.isArray(words) || !words.length) return -1;
    const time = Number(t);
    if (!isFinite(time)) return -1;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (!w) continue;
      if (time < w.start) return -1;
      if (time < w.end) return i;
    }
    return -1;
  }

  // Most recent word that has started at time t (stays lit through short gaps / trailing silence).
  function lastSpokenIndex(words, t) {
    if (!Array.isArray(words) || !words.length) return -1;
    const time = Number(t);
    if (!isFinite(time)) return -1;
    let last = -1;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (!w) continue;
      if (time >= w.start) last = i;
      else break;
    }
    return last;
  }

  /* ------------------------------------------------------------------ *
   *  Exports
   * ------------------------------------------------------------------ */
  const api = {
    version: '1.0.0',
    splitWords: splitWords,
    cleanSpaces: cleanSpaces,
    wordsMatchLine: wordsMatchLine,
    buildWordTimings: buildWordTimings,
    buildLinesWordTimings: buildLinesWordTimings,
    parseEnhancedLine: parseEnhancedLine,
    activeWordIndex: activeWordIndex,
    lastSpokenIndex: lastSpokenIndex,
    // exposed for tests / other modules
    wordWeight: wordWeight,
    pauseWeight: pauseWeight,
    latinSyllables: latinSyllables
  };

  global.SargamWords = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
