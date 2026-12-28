/*!
 * Sargam YouTube Music Lyrics Finder (client)
 * Talks to the optional local backend in backend/server.py, which looks up
 * lyrics on YouTube Music via the unofficial ytmusicapi client and returns
 * synced (timestamped) lyrics when available, plain lyrics otherwise.
 * The backend is opt-in: with no URL configured this module is never called
 * and the app behaves exactly as before (embedded -> LRCLIB -> Whisper).
 * Only title/artist/duration are sent to the backend — never audio.
 * Dependency-free UMD; works as window.SargamYtMusic and as a CommonJS module.
 * Public APIs never throw.
 */
(function (global) {
  'use strict';

  const GENERIC_TITLE_RE = /^(untitled( song)?|unknown( title| track)?|track\s*\d+|audio|song)$/i;

  function collapseSpaces(s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  }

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

  function isPositiveFinite(n) {
    return typeof n === 'number' && isFinite(n) && n > 0;
  }

  function trackDurationOf(track, opts) {
    try {
      if (track && isPositiveFinite(track.duration)) return track.duration;
      if (track && track.analysis && isPositiveFinite(track.analysis.duration)) return track.analysis.duration;
      if (opts && isPositiveFinite(opts.duration)) return opts.duration;
    } catch (e) { /* ignore */ }
    return null;
  }

  function errorMessage(err) {
    if (!err) return 'unknown error';
    if (typeof err === 'string') return err;
    if (typeof err.message === 'string' && err.message) return err.message;
    try { return String(err); } catch (e) { return 'unknown error'; }
  }

  function cleanBase(baseUrl) {
    return String(baseUrl == null ? '' : baseUrl).trim().replace(/\/+$/, '');
  }

  // GET {base}/lyrics?title=&artist=&album=&duration=
  function buildLyricsUrl(baseUrl, params) {
    const base = cleanBase(baseUrl);
    const p = params || {};
    const qs = new URLSearchParams();
    qs.set('title', collapseSpaces(p.title));
    if (collapseSpaces(p.artist)) qs.set('artist', collapseSpaces(p.artist));
    if (collapseSpaces(p.album)) qs.set('album', collapseSpaces(p.album));
    if (isPositiveFinite(Number(p.duration))) qs.set('duration', String(Math.round(Number(p.duration))));
    return base + '/lyrics?' + qs.toString();
  }

  // Backend JSON -> finder result ({status:'found'|'not-found'|'needs-info'|'error', ...})
  function mapResponse(json) {
    if (!json || typeof json !== 'object') return { status: 'error', error: 'Bad response from lyrics backend' };
    if (json.status === 'found' && typeof json.lyrics === 'string' && json.lyrics.trim()) {
      return {
        status: 'found',
        lyrics: json.lyrics,
        sync: json.sync === 'synced' ? 'synced' : 'plain',
        meta: {
          videoId: typeof json.videoId === 'string' ? json.videoId : null,
          trackName: typeof json.title === 'string' ? json.title : '',
          artistName: typeof json.artist === 'string' ? json.artist : '',
          duration: isPositiveFinite(Number(json.duration)) ? Number(json.duration) : null,
          score: isFinite(Number(json.score)) ? Number(json.score) : null
        }
      };
    }
    if (json.status === 'needs-info') return { status: 'needs-info', field: typeof json.field === 'string' ? json.field : 'title' };
    if (json.status === 'error') return { status: 'error', error: typeof json.error === 'string' && json.error ? json.error : 'Lyrics backend error' };
    return { status: 'not-found' };
  }

  // opts: { baseUrl (required), timeoutMs (default 12000), fetchFn (tests) }
  // Never throws. Result mirrors the LRCLIB finder's shape.
  async function findOnline(track, opts) {
    const o = opts || {};
    try {
      const base = cleanBase(o.baseUrl);
      if (!base) return { status: 'error', error: 'YouTube Music backend URL is not configured' };
      if (!hasUsableTitle(track)) return { status: 'needs-info', field: 'title' };
      const fetchFn = typeof o.fetchFn === 'function' ? o.fetchFn
        : (typeof fetch !== 'undefined' ? (url, init) => fetch(url, init) : null);
      if (!fetchFn) return { status: 'error', error: 'fetch unavailable' };

      const url = buildLyricsUrl(base, {
        title: rawTitle(track),
        artist: track && typeof track.artist === 'string' ? track.artist : '',
        album: track && typeof track.album === 'string' ? track.album : '',
        duration: trackDurationOf(track, o)
      });

      const timeoutMs = isPositiveFinite(Number(o.timeoutMs)) ? Number(o.timeoutMs) : 12000;
      let controller = null, timer = null;
      const init = { headers: { Accept: 'application/json' } };
      if (typeof AbortController !== 'undefined') {
        controller = new AbortController();
        init.signal = controller.signal;
        timer = setTimeout(() => { try { controller.abort(); } catch (e) { /* ignore */ } }, timeoutMs);
      }
      let res;
      try {
        res = await fetchFn(url, init);
      } catch (e) {
        const timedOut = (e && (e.name === 'AbortError' || /abort|timed?\s?out/i.test(errorMessage(e))));
        return { status: 'error', error: timedOut ? 'YouTube Music backend timed out' : errorMessage(e) };
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (!res || !res.ok) return { status: 'error', error: 'Lyrics backend HTTP ' + (res ? res.status : 'unknown') };
      let json = null;
      try { json = await res.json(); } catch (e) { json = null; }
      return mapResponse(json);
    } catch (e) {
      return { status: 'error', error: errorMessage(e) };
    }
  }

  const API = {
    buildLyricsUrl: buildLyricsUrl,
    mapResponse: mapResponse,
    hasUsableTitle: hasUsableTitle,
    trackDurationOf: trackDurationOf,
    findOnline: findOnline
  };

  global.SargamYtMusic = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
