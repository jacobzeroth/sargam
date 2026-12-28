/*!
 * Sargam Lyrics Finder
 * Automatic lyrics lookup: embedded audio metadata (ID3v2 USLT/SYLT, MP4 ©lyr,
 * FLAC VORBIS_COMMENT) and online synced-lyrics search on LRCLIB.
 * Dependency-free ES2017-compatible UMD. Works as window.SargamLyricsFinder and
 * as a CommonJS module. Public APIs never throw.
 */
(function (global) {
  'use strict';

  const LRCLIB_BASE = 'https://lrclib.net/api';

  const GENERIC_TITLE_RE = /^(untitled( song)?|unknown( title| track)?|track\s*\d+|audio|song)$/i;
  const UNKNOWN_ARTISTS = { 'unknown artist': 1, 'unknown': 1, 'various artists': 1 };
  const LRC_LINE_START_RE = /^\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/m;
  const LRC_STRIP_TS_RE = /^\s*(?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]\s*)+/;
  const LRC_ANY_TS_RE = /^\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/;

  /* ------------------------------------------------------------------ *
   *  Small helpers
   * ------------------------------------------------------------------ */
  function isPositiveFinite(n) {
    return typeof n === 'number' && isFinite(n) && n > 0;
  }

  function collapseSpaces(s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  }

  function errorMessage(err) {
    if (!err) return 'unknown error';
    if (typeof err === 'string') return err;
    if (typeof err.message === 'string' && err.message) return err.message;
    try { return String(err); } catch (e) { return 'unknown error'; }
  }

  /* ------------------------------------------------------------------ *
   *  Track field helpers
   * ------------------------------------------------------------------ */
  function rawTitle(track) {
    if (track === null || track === undefined) return '';
    if (typeof track === 'string') return track;
    if (typeof track !== 'object') return '';
    const t = track.title;
    if (typeof t === 'string') return t;
    if (typeof t === 'number' && isFinite(t)) return String(t);
    return '';
  }

  function hasUsableTitle(track) {
    try {
      const t = collapseSpaces(rawTitle(track));
      if (!t) return false;
      return !GENERIC_TITLE_RE.test(t);
    } catch (e) {
      return false;
    }
  }

  function isKnownArtist(artist) {
    try {
      if (typeof artist !== 'string') return false;
      const a = collapseSpaces(artist).toLowerCase();
      if (!a) return false;
      return !UNKNOWN_ARTISTS[a];
    } catch (e) {
      return false;
    }
  }

  function isKnownAlbum(album) {
    if (typeof album !== 'string') return false;
    const a = collapseSpaces(album);
    if (!a) return false;
    if (/^single$/i.test(a)) return false;
    return true;
  }

  /* ------------------------------------------------------------------ *
   *  Search URL builder
   * ------------------------------------------------------------------ */
  function buildSearchUrls(track, baseUrl) {
    try {
      if (!hasUsableTitle(track)) return [];
      let base = LRCLIB_BASE;
      if (typeof baseUrl === 'string' && baseUrl.trim()) {
        base = baseUrl.trim().replace(/\/+$/, '');
      }
      const tr = typeof track === 'string' ? { title: track } : track;
      const title = collapseSpaces(rawTitle(tr));
      const artist = isKnownArtist(tr.artist) ? collapseSpaces(tr.artist) : '';
      const album = isKnownAlbum(tr.album) ? collapseSpaces(tr.album) : '';

      let url1 = base + '/search?track_name=' + encodeURIComponent(title);
      if (artist) url1 += '&artist_name=' + encodeURIComponent(artist);
      if (album) url1 += '&album_name=' + encodeURIComponent(album);

      const q = artist ? title + ' ' + artist : title;
      const url2 = base + '/search?q=' + encodeURIComponent(collapseSpaces(q));

      return [url1, url2];
    } catch (e) {
      return [];
    }
  }

  /* ------------------------------------------------------------------ *
   *  Text normalisation (for comparison / scoring only)
   * ------------------------------------------------------------------ */
  let MARK_RE = null;
  try { MARK_RE = new RegExp('\\p{M}', 'gu'); } catch (e) { MARK_RE = null; }
  const MARK_FALLBACK_RE = /[\u0300-\u036f\u0483-\u0489\u0591-\u05bd\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0900-\u0903\u093a-\u094f\u0951-\u0957\u0962-\u0963\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]/g;

  let ALNUM_RE = null;
  try { ALNUM_RE = new RegExp('^[\\p{L}\\p{N}]$', 'u'); } catch (e) { ALNUM_RE = null; }
  const FALLBACK_PUNCT_RE = /[\u2000-\u206f\u2e00-\u2e7f\u3000-\u303f\uff00-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/;

  function isAlnumChar(ch, cp) {
    if (ALNUM_RE) return ALNUM_RE.test(ch);
    if ((cp >= 48 && cp <= 57) || (cp >= 97 && cp <= 122)) return true;
    return cp >= 0x00c0 && !FALLBACK_PUNCT_RE.test(ch);
  }

  function normText(s) {
    try {
      if (s === null || s === undefined) return '';
      let str = String(s).toLowerCase();
      if (typeof str.normalize === 'function') {
        try { str = str.normalize('NFD'); } catch (e) { /* ignore */ }
      }
      str = MARK_RE ? str.replace(MARK_RE, '') : str.replace(MARK_FALLBACK_RE, '');

      // Remove parenthetical / bracket groups, e.g. (From "X"), [Official Video]
      let prev = '';
      let guard = 0;
      while (str !== prev && guard < 4) {
        prev = str;
        str = str.replace(/[\(\[\{（【][^\)\]\}）】]*[\)\]\}）】]/g, ' ');
        guard++;
      }
      // Remove trailing " - Suffix" (e.g. "- Remastered")
      str = str.replace(/\s+[-–—]\s+[\s\S]*$/, ' ');

      let out = '';
      for (let i = 0; i < str.length; i++) {
        const cp = str.codePointAt(i);
        const ch = String.fromCodePoint(cp);
        if (cp > 0xffff) i++;
        if (/\s/.test(ch)) { out += ' '; continue; }
        out += isAlnumChar(ch, cp) ? ch : ' ';
      }
      return out.replace(/\s+/g, ' ').trim();
    } catch (e) {
      return '';
    }
  }

  function tokensOf(norm) {
    if (!norm) return [];
    const parts = norm.split(' ');
    const out = [];
    for (let i = 0; i < parts.length; i++) if (parts[i]) out.push(parts[i]);
    return out;
  }

  function jaccard(a, b) {
    const ta = tokensOf(a);
    const tb = tokensOf(b);
    if (!ta.length || !tb.length) return 0;
    const seen = Object.create(null);
    for (let i = 0; i < ta.length; i++) seen[ta[i]] = true;
    const setB = Object.create(null);
    for (let i = 0; i < tb.length; i++) setB[tb[i]] = true;
    let inter = 0;
    let union = 0;
    for (const k in seen) {
      union++;
      if (setB[k]) inter++;
    }
    for (const k in setB) {
      if (!seen[k]) union++;
    }
    return union > 0 ? inter / union : 0;
  }

  /* ------------------------------------------------------------------ *
   *  Candidate scoring & selection
   * ------------------------------------------------------------------ */
  function trackDuration(track, opts) {
    if (track && typeof track === 'object') {
      if (isPositiveFinite(track.duration)) return track.duration;
      if (track.analysis && typeof track.analysis === 'object' && isPositiveFinite(track.analysis.duration)) {
        return track.analysis.duration;
      }
    }
    if (opts && typeof opts === 'object' && isPositiveFinite(opts.duration)) return opts.duration;
    return null;
  }

  function candidateDurationDiff(cand, track, opts) {
    const td = trackDuration(track, opts);
    const cd = cand && isPositiveFinite(cand.duration) ? cand.duration : null;
    if (td === null || cd === null) return Infinity;
    return Math.abs(cd - td);
  }

  function scoreCandidate(cand, track, opts) {
    try {
      if (!cand || typeof cand !== 'object') return -Infinity;
      if (cand.instrumental === true) return -Infinity;
      const synced = typeof cand.syncedLyrics === 'string' ? cand.syncedLyrics : '';
      const plain = typeof cand.plainLyrics === 'string' ? cand.plainLyrics : '';
      const hasSynced = synced.trim().length > 0;
      const hasPlain = plain.trim().length > 0;
      if (!hasSynced && !hasPlain) return -Infinity;

      const tr = track && typeof track === 'object' ? track : (typeof track === 'string' ? { title: track } : {});
      let score = 0;

      // Title similarity: max 30
      const nt = normText(rawTitle(tr));
      const nc = normText(cand.trackName);
      if (nt && nc) {
        if (nt === nc) score += 30;
        else if (nc.indexOf(nt) !== -1 || nt.indexOf(nc) !== -1) score += 18;
        else score += jaccard(nt, nc) * 16;
      }

      // Artist similarity: max 20 (only when track artist known and candidate artist exists)
      if (isKnownArtist(tr.artist)) {
        const ta = normText(tr.artist);
        const ca = normText(cand.artistName);
        if (ta && ca) {
          if (ta === ca) score += 20;
          else if (ca.indexOf(ta) !== -1 || ta.indexOf(ca) !== -1) score += 12;
          else score += jaccard(ta, ca) * 10;
        }
      }

      // Duration: max 35, only when both sides have positive finite durations
      const td = trackDuration(tr, opts);
      const cd = isPositiveFinite(cand.duration) ? cand.duration : null;
      if (td !== null && cd !== null) {
        const delta = Math.abs(cd - td);
        if (delta <= 1.5) score += 35;
        else if (delta <= 3.5) score += 25;
        else if (delta <= 7) score += 12;
        else if (delta <= 12) score += 0;
        else if (delta <= 20) score += -25;
        else score += -25 - Math.min(35, (delta - 20) * 0.25);
      }
      // Beyond 20s the penalty is heavy but NOT a hard reject: Shorts clips and
      // excerpts have wildly different durations from the full song, yet an exact
      // title+artist match is still the right lyrics. Closer durations still win.

      // Synced bonus
      if (hasSynced) score += 12;

      return score;
    } catch (e) {
      return -Infinity;
    }
  }

  function pickBest(candidates, track, opts) {
    try {
      if (!Array.isArray(candidates) || !candidates.length) return null;
      const scored = [];
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        const s = scoreCandidate(c, track, opts);
        if (s === -Infinity || !isFinite(s) || s <= 0) continue;
        scored.push({
          candidate: c,
          score: s,
          index: i,
          diff: candidateDurationDiff(c, track, opts)
        });
      }
      if (!scored.length) return null;
      scored.sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        if (a.diff !== b.diff) return a.diff < b.diff ? -1 : 1;
        return a.index - b.index;
      });
      const best = scored[0];
      return { candidate: best.candidate, score: best.score, index: best.index };
    } catch (e) {
      return null;
    }
  }

  /* ------------------------------------------------------------------ *
   *  Online lookup (LRCLIB)
   * ------------------------------------------------------------------ */
  function hasTimedText(text) {
    if (typeof text !== 'string' || !text) return false;
    const lines = text.split(/\r\n|\r|\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!LRC_ANY_TS_RE.test(line)) continue;
      const rest = line.replace(LRC_STRIP_TS_RE, '');
      if (rest && rest.trim()) return true;
    }
    return false;
  }

  function normalizeLyricsText(s) {
    return String(s).replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').trim();
  }

  function fetchJson(fetchFn, url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      let settled = false;
      let timer = null;
      let controller = null;

      function finish(fn, value) {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        fn(value);
      }

      try {
        const AC = typeof AbortController !== 'undefined' ? AbortController
          : (global && typeof global.AbortController !== 'undefined' ? global.AbortController : null);
        if (AC) controller = new AC();
        const init = {
          method: 'GET',
          headers: { Accept: 'application/json' }
        };
        if (controller) init.signal = controller.signal;

        timer = setTimeout(function () {
          timer = null;
          try { if (controller) controller.abort(); } catch (e) { /* ignore */ }
          finish(reject, new Error('request timed out after ' + timeoutMs + 'ms'));
        }, timeoutMs);

        let req;
        try {
          req = fetchFn(url, init);
        } catch (syncErr) {
          finish(reject, syncErr);
          return;
        }
        Promise.resolve(req)
          .then(function (res) {
            if (!res) throw new Error('empty response');
            if (res.ok === false) throw new Error('HTTP ' + (res.status || 'error'));
            if (typeof res.status === 'number' && (res.status < 200 || res.status >= 300)) {
              throw new Error('HTTP ' + res.status);
            }
            if (typeof res.json !== 'function') throw new Error('invalid response body');
            return res.json();
          })
          .then(function (data) {
            if (!Array.isArray(data)) throw new Error('invalid JSON response');
            finish(resolve, data);
          }, function (err) {
            finish(reject, err);
          });
      } catch (outer) {
        finish(reject, outer);
      }
    });
  }

  function resultFromCandidate(cand, score) {
    const synced = typeof cand.syncedLyrics === 'string' ? cand.syncedLyrics : '';
    const plain = typeof cand.plainLyrics === 'string' ? cand.plainLyrics : '';
    let lyrics = '';
    let sync = null;
    if (hasTimedText(synced)) {
      lyrics = normalizeLyricsText(synced);
      sync = 'synced';
    } else if (plain.trim()) {
      lyrics = normalizeLyricsText(plain);
      sync = 'plain';
    }
    if (!sync || !lyrics) return null;
    return {
      status: 'found',
      source: 'lrclib',
      id: cand.id,
      sync: sync,
      lyrics: lyrics,
      meta: {
        trackName: typeof cand.trackName === 'string' ? cand.trackName : '',
        artistName: typeof cand.artistName === 'string' ? cand.artistName : '',
        albumName: typeof cand.albumName === 'string' ? cand.albumName : '',
        duration: isPositiveFinite(cand.duration) ? cand.duration : null,
        score: score
      }
    };
  }

  function pickUsableResult(candidates, track, opts) {
    let pool = candidates.slice();
    let guard = 0;
    while (pool.length && guard < 64) {
      guard++;
      const best = pickBest(pool, track, opts);
      if (!best) return null;
      const res = resultFromCandidate(best.candidate, best.score);
      if (res) return res;
      pool = pool.slice(0, best.index).concat(pool.slice(best.index + 1));
    }
    return null;
  }

  function findOnline(track, opts) {
    return Promise.resolve().then(function () {
      opts = (opts && typeof opts === 'object') ? opts : {};

      if (!hasUsableTitle(track)) return { status: 'needs-info', field: 'title' };

      let fetchFn = typeof opts.fetch === 'function' ? opts.fetch : null;
      if (!fetchFn) {
        const g = typeof globalThis !== 'undefined' ? globalThis : (typeof global !== 'undefined' ? global : global);
        if (g && typeof g.fetch === 'function') fetchFn = g.fetch.bind(g);
      }
      if (typeof fetchFn !== 'function') {
        return { status: 'error', error: 'fetch unavailable' };
      }

      let timeoutMs = 8000;
      if (typeof opts.timeoutMs === 'number' && isFinite(opts.timeoutMs) && opts.timeoutMs > 0) {
        timeoutMs = opts.timeoutMs;
      }

      const urls = buildSearchUrls(track, opts.baseUrl);
      if (!urls.length) return { status: 'needs-info', field: 'title' };

      let anySucceeded = false;
      let lastError = '';
      let i = 0;

      function step() {
        if (i >= urls.length) {
          if (anySucceeded) return { status: 'not-found' };
          return { status: 'error', error: lastError || 'request failed' };
        }
        const url = urls[i++];
        return fetchJson(fetchFn, url, timeoutMs).then(function (arr) {
          anySucceeded = true;
          if (arr.length) {
            const res = pickUsableResult(arr, track, opts);
            if (res) return res;
          }
          return step();
        }, function (err) {
          lastError = errorMessage(err);
          return step();
        });
      }

      return step();
    }).catch(function (err) {
      return { status: 'error', error: errorMessage(err) };
    });
  }

  /* ------------------------------------------------------------------ *
   *  Embedded lyrics: binary helpers & text decoding
   * ------------------------------------------------------------------ */
  const LYR_ATOM = '\u00A9lyr';
  const MP4_CONTAINERS = { moov: 1, udta: 1, meta: 1, ilst: 1, trak: 1, mdia: 1, minf: 1, stbl: 1 };

  function toBytes(input) {
    if (input === null || input === undefined) return null;
    if (typeof ArrayBuffer !== 'undefined') {
      const tag = Object.prototype.toString.call(input);
      if (tag === '[object ArrayBuffer]' || tag === '[object SharedArrayBuffer]') {
        try { return new Uint8Array(input); } catch (e) { return null; }
      }
      if (typeof ArrayBuffer.isView === 'function' && ArrayBuffer.isView(input)) {
        try { return new Uint8Array(input.buffer, input.byteOffset, input.byteLength); } catch (e) { return null; }
      }
    }
    return null;
  }

  function collectParts(input) {
    const out = [];
    function add(item, depth) {
      if (item === null || item === undefined || depth > 3) return;
      if (Array.isArray(item)) {
        let allNums = item.length > 0;
        for (let k = 0; k < item.length; k++) {
          if (typeof item[k] !== 'number') { allNums = false; break; }
        }
        if (allNums) {
          try { out.push(new Uint8Array(item)); } catch (e) { /* ignore */ }
          return;
        }
        for (let k = 0; k < item.length; k++) add(item[k], depth + 1);
        return;
      }
      const bytes = toBytes(item);
      if (bytes) out.push(bytes);
    }
    add(input, 0);
    return out;
  }

  function readU32BE(view, pos) {
    return view[pos] * 0x1000000 + (view[pos + 1] << 16) + (view[pos + 2] << 8) + view[pos + 3];
  }

  function readU32LE(view, pos) {
    return view[pos] + (view[pos + 1] << 8) + (view[pos + 2] << 16) + view[pos + 3] * 0x1000000;
  }

  function synchsafe32(view, pos) {
    return ((view[pos] & 0x7f) * 0x200000) + ((view[pos + 1] & 0x7f) << 14) + ((view[pos + 2] & 0x7f) << 7) + (view[pos + 3] & 0x7f);
  }

  function fourCC(view, pos) {
    return String.fromCharCode(view[pos], view[pos + 1], view[pos + 2], view[pos + 3]);
  }

  function decodeLatin1(view, start, end) {
    let out = '';
    const CHUNK = 0x2000;
    for (let p = start; p < end; p += CHUNK) {
      const stop = Math.min(end, p + CHUNK);
      for (let i = p; i < stop; i++) out += String.fromCharCode(view[i]);
    }
    return out;
  }

  function decodeUtf8(view, start, end) {
    if (start >= end) return '';
    const bytes = view.subarray(start, end);
    if (typeof TextDecoder !== 'undefined') {
      try { return new TextDecoder('utf-8').decode(bytes); } catch (e) { /* fall through */ }
    }
    let out = '';
    let i = 0;
    const n = bytes.length;
    while (i < n) {
      const b0 = bytes[i++];
      if (b0 < 0x80) { out += String.fromCharCode(b0); continue; }
      if (b0 >= 0xc2 && b0 <= 0xdf && i < n) {
        const b1 = bytes[i];
        if ((b1 & 0xc0) === 0x80) {
          i++;
          out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
          continue;
        }
      } else if (b0 >= 0xe0 && b0 <= 0xef && i + 1 < n) {
        const b1 = bytes[i];
        const b2 = bytes[i + 1];
        if ((b1 & 0xc0) === 0x80 && (b2 & 0xc0) === 0x80) {
          const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
          if (cp >= 0x800 && !(cp >= 0xd800 && cp <= 0xdfff)) {
            i += 2;
            out += String.fromCharCode(cp);
            continue;
          }
        }
      } else if (b0 >= 0xf0 && b0 <= 0xf4 && i + 2 < n) {
        const b1 = bytes[i];
        const b2 = bytes[i + 1];
        const b3 = bytes[i + 2];
        if ((b1 & 0xc0) === 0x80 && (b2 & 0xc0) === 0x80 && (b3 & 0xc0) === 0x80) {
          let cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
          if (cp >= 0x10000 && cp <= 0x10ffff) {
            i += 3;
            cp -= 0x10000;
            out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
            continue;
          }
        }
      }
      out += '\uFFFD';
    }
    return out;
  }

  // defaultBE is used only when there is no BOM.
  function decodeUtf16(view, start, end, defaultBE) {
    let s = start;
    let e = end;
    let be = !!defaultBE;
    if (e - s >= 2) {
      if (view[s] === 0xff && view[s + 1] === 0xfe) { be = false; s += 2; }
      else if (view[s] === 0xfe && view[s + 1] === 0xff) { be = true; s += 2; }
    }
    if (e - s < 2) return '';
    if ((e - s) % 2 === 1) e--;
    if (typeof TextDecoder !== 'undefined') {
      try {
        return new TextDecoder(be ? 'utf-16be' : 'utf-16le').decode(view.subarray(s, e));
      } catch (err) { /* fall through to manual */ }
    }
    const CHUNK = 0x2000;
    let out = '';
    for (let p = s; p < e; p += CHUNK) {
      const stop = Math.min(e, p + CHUNK);
      if (be) {
        for (let i = p; i + 1 < stop; i += 2) out += String.fromCharCode((view[i] << 8) | view[i + 1]);
      } else {
        for (let i = p; i + 1 < stop; i += 2) out += String.fromCharCode(view[i] | (view[i + 1] << 8));
      }
    }
    return out;
  }

  function decodeId3Text(view, start, end, enc) {
    if (start >= end) return '';
    if (enc === 1) return decodeUtf16(view, start, end, false);
    if (enc === 2) return decodeUtf16(view, start, end, true);
    if (enc === 3) return decodeUtf8(view, start, end);
    return decodeLatin1(view, start, end);
  }

  function findTerminator(view, start, end, enc) {
    if (enc === 1 || enc === 2) {
      for (let i = start; i + 1 < end; i += 2) {
        if (view[i] === 0 && view[i + 1] === 0) return i;
      }
      return -1;
    }
    for (let i = start; i < end; i++) {
      if (view[i] === 0) return i;
    }
    return -1;
  }

  function cleanLyrics(raw) {
    if (typeof raw !== 'string') return '';
    return raw
      .replace(/\r\n?/g, '\n')
      .replace(/^[\s\uFEFF\u0000]+/, '')
      .replace(/[\s\uFEFF\u0000]+$/, '');
  }

  function makeResult(raw, format) {
    const text = cleanLyrics(raw);
    if (!text) return null;
    return {
      text: text,
      mode: LRC_LINE_START_RE.test(text) ? 'lrc' : 'plain',
      format: format
    };
  }

  /* ------------------------------------------------------------------ *
   *  ID3v2 (USLT / SYLT)
   * ------------------------------------------------------------------ */
  function isId3IdBytes(view, pos, n) {
    for (let i = 0; i < n; i++) {
      const b = view[pos + i];
      if (!((b >= 0x41 && b <= 0x5a) || (b >= 0x30 && b <= 0x39))) return false;
    }
    return true;
  }

  function parseUslt(view, start, end) {
    if (end - start < 4) return '';
    const enc = view[start];
    const descStart = start + 4;
    const term = findTerminator(view, descStart, end, enc);
    if (term < 0) return '';
    const textStart = term + (enc === 1 || enc === 2 ? 2 : 1);
    if (textStart >= end) return '';
    return decodeId3Text(view, textStart, end, enc);
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function fmtLrcTime(ms) {
    if (typeof ms !== 'number' || !isFinite(ms) || ms < 0) ms = 0;
    const total = Math.floor(ms);
    const m = Math.floor(total / 60000);
    const s = Math.floor((total % 60000) / 1000);
    const cs = Math.floor((total % 1000) / 10);
    return '[' + pad2(m) + ':' + pad2(s) + '.' + pad2(cs) + ']';
  }

  function syltEntriesToLrc(entries) {
    let hasNewline = false;
    for (let i = 0; i < entries.length; i++) {
      if (/[\r\n]/.test(entries[i].text)) { hasNewline = true; break; }
    }
    const lines = [];
    if (!hasNewline) {
      for (let i = 0; i < entries.length; i++) {
        const txt = entries[i].text.replace(/\uFEFF/g, '').replace(/[\r\n]+/g, ' ').trim();
        if (!txt) continue;
        lines.push(fmtLrcTime(entries[i].time) + ' ' + txt);
      }
      return lines.join('\n');
    }

    let curText = '';
    let curTime = null;
    function flushLine() {
      const txt = curText.replace(/\uFEFF/g, '').replace(/[\r\n]+/g, ' ').trim();
      if (txt) {
        lines.push(fmtLrcTime(curTime === null ? 0 : curTime) + ' ' + txt);
      }
      curText = '';
      curTime = null;
    }
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const txt = e.text.replace(/\uFEFF/g, '');
      let segStart = 0;
      if (curTime !== null) { /* keep first-chunk timestamp */ }
      for (let k = 0; k < txt.length; k++) {
        const ch = txt.charAt(k);
        if (ch === '\n' || ch === '\r') {
          if (curTime === null) curTime = e.time;
          curText += txt.slice(segStart, k);
          flushLine();
          segStart = k + 1;
        }
      }
      if (segStart < txt.length) {
        if (curTime === null) curTime = e.time;
        curText += txt.slice(segStart);
      }
    }
    if (curText.trim()) {
      if (curTime === null) curTime = 0;
      flushLine();
    }
    return lines.join('\n');
  }

  function parseSylt(view, start, end) {
    if (end - start < 6) return null;
    const enc = view[start];
    const tsFormat = view[start + 4];
    if (tsFormat !== 2) return null; // only millisecond timestamps are supported
    const wide = enc === 1 || enc === 2;
    const descStart = start + 6;
    const term = findTerminator(view, descStart, end, enc);
    if (term < 0) return null;
    let p = term + (wide ? 2 : 1);
    const entries = [];
    let guard = 0;
    while (p < end && guard < 20000) {
      guard++;
      if (p + (wide ? 2 : 1) > end) break;
      const t = findTerminator(view, p, end, enc);
      if (t < 0) break;
      const tsPos = t + (wide ? 2 : 1);
      if (tsPos + 4 > end) break;
      const ts = readU32BE(view, tsPos);
      const txt = decodeId3Text(view, p, t, enc);
      p = tsPos + 4;
      if (!txt && ts === 0 && entries.length > 0) break; // trailing zero padding
      entries.push({ text: txt, time: ts });
    }
    if (!entries.length) return null;
    const lrc = syltEntriesToLrc(entries);
    return lrc || null;
  }

  function parseId3(view) {
    const len = view.length;
    if (len < 10) return null;
    if (!(view[0] === 0x49 && view[1] === 0x44 && view[2] === 0x33)) return null;
    const major = view[3];
    if (major !== 2 && major !== 3 && major !== 4) return null;
    const flags = view[5];
    const tagSize = synchsafe32(view, 6);
    let pos = 10;
    let end = 10 + tagSize;
    if (tagSize <= 0 || end > len) end = len;

    if (flags & 0x40) {
      if (major === 3) {
        if (pos + 4 > end) return null;
        const extSize = readU32BE(view, pos);
        pos += 4 + extSize;
      } else if (major === 4) {
        if (pos + 4 > end) return null;
        const extSize = synchsafe32(view, pos);
        pos += extSize >= 6 ? extSize : 4 + extSize;
      }
      if (pos >= end) return null;
    }

    let usltText = null;
    let syltResult = null;
    let guard = 0;
    while (pos < end && guard < 8192) {
      guard++;
      if (view[pos] === 0) break; // padding

      let id = '';
      let size = 0;
      let headerLen = 0;
      let validId = false;

      if (major === 2) {
        if (pos + 6 > end) break;
        validId = isId3IdBytes(view, pos, 3);
        headerLen = 6;
        id = fourCC(view, pos).slice(0, 3);
        size = view[pos + 3] * 0x10000 + (view[pos + 4] << 8) + view[pos + 5];
        if (id === 'USL') id = 'USLT';
        else if (id === 'SYL') id = 'SYLT';
      } else {
        if (pos + 10 > end) break;
        validId = isId3IdBytes(view, pos, 4);
        headerLen = 10;
        id = fourCC(view, pos);
        size = major === 4 ? synchsafe32(view, pos + 4) : readU32BE(view, pos + 4);
      }

      const bodyStart = pos + headerLen;
      if (!validId) {
        // Skip unknown/invalid frames when their size is plausible; otherwise stop.
        if (size > 0 && bodyStart + size <= end) { pos = bodyStart + size; continue; }
        if (size === 0) { pos = bodyStart; if (guard > 4096) break; continue; }
        break;
      }
      if (size <= 0) { pos = bodyStart; continue; }
      if (bodyStart + size > end) break; // truncated frame

      if (id === 'USLT') {
        if (usltText === null) {
          const txt = parseUslt(view, bodyStart, bodyStart + size);
          if (txt && txt.trim()) usltText = txt;
        }
      } else if (id === 'SYLT') {
        if (syltResult === null) {
          const lrc = parseSylt(view, bodyStart, bodyStart + size);
          if (lrc) syltResult = lrc;
        }
      }
      pos = bodyStart + size;
    }

    if (usltText !== null) return makeResult(usltText, 'id3-uslt');
    if (syltResult !== null) return makeResult(syltResult, 'id3-sylt');
    return null;
  }

  /* ------------------------------------------------------------------ *
   *  MP4 / M4A (©lyr atom inside ilst)
   * ------------------------------------------------------------------ */
  function looksLikeAtomHeader(view, pos, end) {
    if (pos + 8 > end) return false;
    const size = readU32BE(view, pos);
    if (size === 1) return pos + 16 <= end;
    if (size !== 0 && size < 8) return false;
    for (let k = 4; k < 8; k++) {
      const b = view[pos + k];
      if (!((b >= 0x20 && b <= 0x7e) || b === 0xa9)) return false;
    }
    return true;
  }

  function mp4MetaChildStart(view, payloadStart, atomEnd) {
    if (payloadStart + 4 > atomEnd) return payloadStart;
    const first = readU32BE(view, payloadStart);
    if (first === 0) return payloadStart + 4; // standard FullBox version/flags
    if (looksLikeAtomHeader(view, payloadStart, atomEnd)) return payloadStart; // non-standard, no version/flags
    return payloadStart + 4;
  }

  function readMp4LyrPayload(view, start, end) {
    let pos = start;
    let guard = 0;
    while (pos + 8 <= end && guard < 256) {
      guard++;
      let size = readU32BE(view, pos);
      const type = fourCC(view, pos + 4);
      let headerLen = 8;
      if (size === 1) {
        if (pos + 16 > end) break;
        const hi = readU32BE(view, pos + 8);
        const lo = readU32BE(view, pos + 12);
        if (hi > 0x1fffff) break;
        size = hi * 0x100000000 + lo;
        headerLen = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (size < headerLen || pos + size > end) break;
      if (type === 'data' && size - headerLen >= 8) {
        const typeInd = readU32BE(view, pos + headerLen) & 0x00ffffff;
        const dataStart = pos + headerLen + 8;
        const dataEnd = pos + size;
        let txt = '';
        if (typeInd === 1) txt = decodeUtf8(view, dataStart, dataEnd);
        else if (typeInd === 2) txt = decodeUtf16(view, dataStart, dataEnd, true);
        if (txt && txt.trim()) return txt;
      }
      pos += size;
    }
    return '';
  }

  function findMp4Lyrics(view, start, end, depth) {
    if (depth > 12) return '';
    let pos = start;
    let guard = 0;
    while (pos + 8 <= end && guard < 2000) {
      guard++;
      let size = readU32BE(view, pos);
      const type = fourCC(view, pos + 4);
      let headerLen = 8;
      if (size === 1) {
        if (pos + 16 > end) break;
        const hi = readU32BE(view, pos + 8);
        const lo = readU32BE(view, pos + 12);
        if (hi > 0x1fffff) break;
        size = hi * 0x100000000 + lo;
        headerLen = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (size < headerLen) break;

      const payloadStart = pos + headerLen;
      let atomEnd = pos + size;
      if (atomEnd > end) {
        // Truncated atom: only descend into known containers, clamped to buffer end.
        if (MP4_CONTAINERS[type] && depth < 12) {
          let childStart = payloadStart;
          if (type === 'meta') childStart = mp4MetaChildStart(view, payloadStart, end);
          return findMp4Lyrics(view, childStart, end, depth + 1);
        }
        break;
      }

      if (type === LYR_ATOM) {
        const txt = readMp4LyrPayload(view, payloadStart, atomEnd);
        if (txt && txt.trim()) return txt;
      } else if (MP4_CONTAINERS[type]) {
        let childStart = payloadStart;
        if (type === 'meta') childStart = mp4MetaChildStart(view, payloadStart, atomEnd);
        const r = findMp4Lyrics(view, childStart, atomEnd, depth + 1);
        if (r) return r;
      }
      pos = atomEnd;
    }
    return '';
  }

  // Bounded raw scan: locate ©lyr signature, use the 4 bytes before it as atom
  // size, then look for a `data` child within [atomStart, atomStart + size].
  function scanMp4Lyrics(view) {
    const len = view.length;
    if (len < 24) return '';
    let attempts = 0;
    for (let i = 4; i + 4 <= len; i++) {
      if (view[i] !== 0xa9 || view[i + 1] !== 0x6c || view[i + 2] !== 0x79 || view[i + 3] !== 0x72) continue;
      if (++attempts > 64) break;
      const atomStart = i - 4;
      const size = readU32BE(view, atomStart);
      let dataStart = i + 4;
      let payloadEnd = -1;
      if (size >= 16) {
        payloadEnd = atomStart + size;
      } else if (size === 1) {
        if (dataStart + 8 > len) continue;
        const hi = readU32BE(view, dataStart);
        const lo = readU32BE(view, dataStart + 4);
        if (hi > 0x1fffff) continue;
        dataStart += 8;
        payloadEnd = atomStart + hi * 0x100000000 + lo;
      } else {
        continue; // sizes 0..15 cannot hold a ©lyr atom with a data child
      }
      if (payloadEnd > len || payloadEnd - dataStart < 8) continue;
      const txt = readMp4LyrPayload(view, dataStart, payloadEnd);
      if (txt && txt.trim()) return txt;
    }
    return '';
  }

  /* ------------------------------------------------------------------ *
   *  FLAC (VORBIS_COMMENT: LYRICS / UNSYNCEDLYRICS / UNSYNCED LYRICS)
   * ------------------------------------------------------------------ */
  function parseVorbisComment(view, start, end) {
    let p = start;
    if (p + 4 > end) return '';
    const vendorLen = readU32LE(view, p);
    p += 4;
    if (vendorLen > end - p) return '';
    p += vendorLen;
    if (p + 4 > end) return '';
    const count = readU32LE(view, p);
    p += 4;
    const maxCount = Math.min(count, Math.floor((end - p) / 4));
    for (let i = 0; i < maxCount; i++) {
      if (p + 4 > end) break;
      const clen = readU32LE(view, p);
      p += 4;
      if (clen > end - p) break;
      const s = decodeUtf8(view, p, p + clen);
      p += clen;
      const eq = s.indexOf('=');
      if (eq <= 0) continue;
      const key = s.slice(0, eq).trim().toUpperCase();
      if (key === 'LYRICS' || key === 'UNSYNCEDLYRICS' || key === 'UNSYNCED LYRICS') {
        const val = s.slice(eq + 1);
        if (val && val.trim()) return val;
      }
    }
    return '';
  }

  function parseFlac(view) {
    const len = view.length;
    if (len < 8) return null;
    if (!(view[0] === 0x66 && view[1] === 0x4c && view[2] === 0x61 && view[3] === 0x43)) return null;
    let pos = 4;
    let blocks = 0;
    while (pos + 4 <= len && blocks < 1024) {
      blocks++;
      const h = view[pos];
      const last = (h & 0x80) !== 0;
      const type = h & 0x7f;
      const blen = (view[pos + 1] << 16) | (view[pos + 2] << 8) | view[pos + 3];
      const dataStart = pos + 4;
      const dataEnd = dataStart + blen;
      if (dataEnd > len) break; // truncated metadata block
      if (type === 4) {
        const txt = parseVorbisComment(view, dataStart, dataEnd);
        if (txt && txt.trim()) return makeResult(txt, 'flac-lyrics');
      }
      pos = dataEnd;
      if (last) break;
    }
    return null;
  }

  /* ------------------------------------------------------------------ *
   *  extractEmbeddedLyrics (public)
   * ------------------------------------------------------------------ */
  function extractFromPart(view, hintKind) {
    const len = view.length;
    const isId3 = len >= 10 && view[0] === 0x49 && view[1] === 0x44 && view[2] === 0x33;
    const isFlacMagic = len >= 4 && view[0] === 0x66 && view[1] === 0x4c && view[2] === 0x61 && view[3] === 0x43;
    const isFtyp = len >= 8 && view[4] === 0x66 && view[5] === 0x74 && view[6] === 0x79 && view[7] === 0x70;
    const tried = {};

    function tryId3() {
      if (tried.id3) return null;
      tried.id3 = true;
      try { return parseId3(view); } catch (e) { return null; }
    }
    function tryFlac() {
      if (tried.flac) return null;
      tried.flac = true;
      try { return parseFlac(view); } catch (e) { return null; }
    }
    function tryMp4Walk() {
      if (tried.mp4walk) return null;
      tried.mp4walk = true;
      try { return makeResult(findMp4Lyrics(view, 0, len, 0), 'mp4-lyr'); } catch (e) { return null; }
    }
    function tryMp4Scan() {
      if (tried.mp4scan) return null;
      tried.mp4scan = true;
      try { return makeResult(scanMp4Lyrics(view), 'mp4-lyr'); } catch (e) { return null; }
    }

    let r = null;
    if (hintKind === 'mp3') { r = tryId3(); if (r) return r; }
    else if (hintKind === 'flac') { r = tryFlac(); if (r) return r; }
    else if (hintKind === 'mp4') { r = tryMp4Walk() || tryMp4Scan(); if (r) return r; }

    if (isId3) { r = tryId3(); if (r) return r; }
    if (isFlacMagic) { r = tryFlac(); if (r) return r; }
    if (isFtyp) { r = tryMp4Walk() || tryMp4Scan(); if (r) return r; }

    // Bounded raw scan: lets tail slices (moov/udta/meta/ilst/©lyr/data) work too.
    r = tryMp4Scan();
    if (r) return r;
    return null;
  }

  function extractEmbeddedLyrics(input, opts) {
    try {
      const parts = collectParts(input);
      if (!parts.length) return null;
      let hintKind = 'auto';
      if (opts && typeof opts === 'object' && typeof opts.hint === 'string') {
        const h = opts.hint.trim().toLowerCase();
        if (h === 'mp3') hintKind = 'mp3';
        else if (h === 'mp4' || h === 'm4a') hintKind = 'mp4';
        else if (h === 'flac') hintKind = 'flac';
        else if (h === 'ogg') hintKind = 'ogg';
      }
      for (let i = 0; i < parts.length; i++) {
        const view = parts[i];
        if (!view || !view.length) continue;
        const res = extractFromPart(view, hintKind);
        if (res) return res;
      }
      return null;
    } catch (e) {
      return null;
    }
  }

  /* ------------------------------------------------------------------ *
   *  Public API
   * ------------------------------------------------------------------ */
  const API = {
    LRCLIB_BASE: LRCLIB_BASE,
    hasUsableTitle: hasUsableTitle,
    isKnownArtist: isKnownArtist,
    buildSearchUrls: buildSearchUrls,
    normText: normText,
    scoreCandidate: scoreCandidate,
    pickBest: pickBest,
    extractEmbeddedLyrics: extractEmbeddedLyrics,
    findOnline: findOnline
  };

  global.SargamLyricsFinder = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
