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

  // Streaming URL served by the backend's /audio proxy (Range + CORS aware,
  // so the app's WebAudio graph and offline decode both work on it).
  function audioUrl(baseUrl, videoId) {
    return cleanBase(baseUrl) + '/audio?videoId=' + encodeURIComponent(String(videoId || ''));
  }

  function normalizeItem(it) {
    if (!it || typeof it !== 'object') return null;
    const numOrNull = (v) => (isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
    return {
      kind: (it.kind === 'playlist' || it.kind === 'album') ? it.kind : 'song',
      videoId: typeof it.videoId === 'string' && it.videoId ? it.videoId : null,
      browseId: typeof it.browseId === 'string' && it.browseId ? it.browseId : null,
      playlistId: typeof it.playlistId === 'string' && it.playlistId ? it.playlistId : null,
      title: typeof it.title === 'string' ? it.title : '',
      artist: typeof it.artist === 'string' ? it.artist : '',
      album: typeof it.album === 'string' ? it.album : '',
      duration: numOrNull(it.duration),
      thumb: typeof it.thumb === 'string' ? it.thumb : ''
    };
  }

  function backendError(json) {
    return (json && typeof json.error === 'string' && json.error) ? json.error : 'Backend error';
  }

  function mapSearchResults(json) {
    if (!json || typeof json !== 'object') return { status: 'error', error: 'Bad response from lyrics backend' };
    if (json.status === 'error') return { status: 'error', error: backendError(json) };
    const list = Array.isArray(json.results) ? json.results : [];
    return { status: 'ok', results: list.map(normalizeItem).filter(Boolean) };
  }

  function mapPlaylist(json) {
    if (!json || typeof json !== 'object') return { status: 'error', error: 'Bad response from lyrics backend' };
    if (json.status === 'error') return { status: 'error', error: backendError(json) };
    const list = Array.isArray(json.tracks) ? json.tracks : [];
    return {
      status: 'ok',
      title: typeof json.title === 'string' ? json.title : '',
      tracks: list.map(normalizeItem).filter((t) => t && t.videoId)
    };
  }

  // Shared JSON fetch with timeout. Returns { json } or { error }; never throws.
  async function fetchJson(url, opts) {
    const o = opts || {};
    const fetchFn = typeof o.fetchFn === 'function' ? o.fetchFn
      : (typeof fetch !== 'undefined' ? (u, i) => fetch(u, i) : null);
    if (!fetchFn) return { error: 'fetch unavailable' };
    const timeoutMs = isPositiveFinite(Number(o.timeoutMs)) ? Number(o.timeoutMs) : 12000;
    let controller = null, timer = null;
    const init = { headers: { Accept: 'application/json' } };
    if (typeof AbortController !== 'undefined') {
      controller = new AbortController();
      init.signal = controller.signal;
      timer = setTimeout(() => { try { controller.abort(); } catch (e) { /* ignore */ } }, timeoutMs);
    }
    try {
      const res = await fetchFn(url, init);
      if (!res || !res.ok) return { error: 'Backend HTTP ' + (res ? res.status : 'unknown') };
      let json = null;
      try { json = await res.json(); } catch (e) { json = null; }
      if (!json) return { error: 'Bad response from lyrics backend' };
      return { json: json };
    } catch (e) {
      const timedOut = (e && (e.name === 'AbortError' || /abort|timed?\s?out/i.test(errorMessage(e))));
      return { error: timedOut ? 'YouTube Music backend timed out' : errorMessage(e) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // opts: { baseUrl (required), timeoutMs (default 12000), fetchFn (tests) }
  // Never throws. Result mirrors the LRCLIB finder's shape.
  async function findOnline(track, opts) {
    const o = opts || {};
    try {
      const base = cleanBase(o.baseUrl);
      if (!base) return { status: 'error', error: 'YouTube Music backend URL is not configured' };
      if (!hasUsableTitle(track)) return { status: 'needs-info', field: 'title' };
      const url = buildLyricsUrl(base, {
        title: rawTitle(track),
        artist: track && typeof track.artist === 'string' ? track.artist : '',
        album: track && typeof track.album === 'string' ? track.album : '',
        duration: trackDurationOf(track, o)
      });
      const r = await fetchJson(url, o);
      if (r.error) return { status: 'error', error: r.error };
      return mapResponse(r.json);
    } catch (e) {
      return { status: 'error', error: errorMessage(e) };
    }
  }

  // Search songs/playlists/albums on YouTube Music via the backend.
  // opts: { type: 'songs'|'playlists'|'albums', limit, timeoutMs, fetchFn }
  async function searchSongs(baseUrl, query, opts) {
    const o = opts || {};
    try {
      const base = cleanBase(baseUrl || o.baseUrl);
      if (!base) return { status: 'error', error: 'YouTube Music backend URL is not configured' };
      const q = collapseSpaces(query);
      if (!q) return { status: 'error', error: 'Type a search term' };
      const type = (o.type === 'playlists' || o.type === 'albums') ? o.type : 'songs';
      const limit = isPositiveFinite(Number(o.limit)) ? Math.min(50, Math.max(1, Math.round(Number(o.limit)))) : 20;
      const url = base + '/search?' + new URLSearchParams({ q: q, type: type, limit: String(limit) }).toString();
      const r = await fetchJson(url, o);
      if (r.error) return { status: 'error', error: r.error };
      return mapSearchResults(r.json);
    } catch (e) {
      return { status: 'error', error: errorMessage(e) };
    }
  }

  // Tracks of a playlist/album (playlistId or album browseId).
  async function getPlaylistTracks(baseUrl, playlistId, opts) {
    const o = opts || {};
    try {
      const base = cleanBase(baseUrl || o.baseUrl);
      if (!base) return { status: 'error', error: 'YouTube Music backend URL is not configured' };
      const id = collapseSpaces(playlistId);
      if (!id) return { status: 'error', error: 'Missing playlist id' };
      const url = base + '/playlist?' + new URLSearchParams({ id: id }).toString();
      const r = await fetchJson(url, o);
      if (r.error) return { status: 'error', error: r.error };
      return mapPlaylist(r.json);
    } catch (e) {
      return { status: 'error', error: errorMessage(e) };
    }
  }

  const API = {
    buildLyricsUrl: buildLyricsUrl,
    mapResponse: mapResponse,
    hasUsableTitle: hasUsableTitle,
    trackDurationOf: trackDurationOf,
    audioUrl: audioUrl,
    mapSearchResults: mapSearchResults,
    mapPlaylist: mapPlaylist,
    findOnline: findOnline,
    searchSongs: searchSongs,
    getPlaylistTracks: getPlaylistTracks
  };

  global.SargamYtMusic = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
