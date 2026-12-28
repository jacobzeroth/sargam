/*!
 * Sargam YouTube Music backend — edge implementation (framework-free).
 *
 * Same HTTP contract as backend/server.py (the Python original), implemented
 * directly against the YouTube Music Innertube JSON API so it can run on any
 * fetch-based edge runtime: Cloudflare Workers (backend/worker) or Supabase
 * Edge Functions (supabase/functions/sargam). No platform APIs are used here —
 * only fetch/Request/Response — so the same file serves both.
 *
 * Endpoints (all CORS `*`, incl. Private-Network-Access for loopback/HTTPS):
 *   GET /health
 *   GET /lyrics?title=&artist=&album=&duration=   -> {status, sync, lyrics, ...}
 *   GET /search?q=&type=songs|playlists|albums&limit=
 *   GET /playlist?id=<playlistId|albumBrowseId>
 *   GET /audio?videoId=                           Range-aware stream proxy
 *
 * Audio uses the IOS_PRODUCER Innertube client, which returns direct
 * (unciphered) audio/mp4 URLs — no signature deciphering needed.
 */

const VERSION = '1.1.0';
const API_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8'; // public YouTube web client key
const API_BASE = 'https://music.youtube.com/youtubei/v1/';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

function webRemixVersion() {
  // ytmusicapi derives this from the current UTC date ("1.YYYYMMDD.01.00").
  return '1.' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.01.00';
}

const CLIENTS = {
  webRemix: {
    clientName: 'WEB_REMIX', clientVersion: webRemixVersion(),
    hl: 'en', gl: 'IN', platform: 'DESKTOP'
  },
  // ytmusicapi switches to this client for timed-lyrics browse requests.
  androidMusic: {
    clientName: 'ANDROID_MUSIC', clientVersion: '7.21.50', hl: 'en', gl: 'IN'
  },
  iosProducer: {
    clientName: 'IOS_PRODUCER', clientVersion: '0.147.945',
    deviceMake: 'Apple', deviceModel: 'iPhone16,2',
    userAgent: 'com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    osName: 'iPhone', osVersion: '18.3.2.22D82', hl: 'en', gl: 'IN'
  },
  // Player fallbacks (no PO-token policy / direct URLs when YouTube allows):
  visionos: {
    clientName: 'VISIONOS', clientVersion: '1.02',
    deviceMake: 'Apple', deviceModel: 'RealityDevice17,1',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    osName: 'visionOS', osVersion: '26.5.23O471', hl: 'en', gl: 'IN'
  },
  mweb: {
    clientName: 'MWEB', clientVersion: '2.20260708.05.00',
    userAgent: 'Mozilla/5.0 (iPad; CPU OS 16_7_10 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1,gzip(gfe)',
    hl: 'en', gl: 'IN'
  }
};
const IOS_PRODUCER_NUM = '92';

/* ---------------- generic helpers ---------------- */

function nav(obj, path) {
  let cur = obj;
  for (const k of path) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[k];
  }
  return cur;
}

function corsHeaders(extra) {
  return Object.assign({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Range',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
    'Access-Control-Allow-Private-Network': 'true'
  }, extra || {});
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Per-isolate response caches. YouTube throttles datacenter egress IPs in
// bursts (intermittent 403/404), so repeat answers are served from here and
// transient failures get retries instead of surfacing as hard errors.
const caches = { search: new Map(), lyrics: new Map(), audio: new Map(), playlist: new Map() };
function cacheGet(kind, key) {
  const e = caches[kind].get(key);
  if (!e) return null;
  if (Date.now() > e.exp) { caches[kind].delete(key); return null; }
  return e.v;
}
function cacheSet(kind, key, v, ttlMs) {
  const m = caches[kind];
  if (m.size > 200) m.delete(m.keys().next().value);
  m.set(key, { v: v, exp: Date.now() + ttlMs });
}
function cacheDel(kind, key) { caches[kind].delete(key); }

function jsonResponse(obj, code) {
  return new Response(JSON.stringify(obj), {
    status: code || 200,
    headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' })
  });
}

function findByPrefix(obj, prefix, depth) {
  if (!obj || typeof obj !== 'object' || depth > 14) return null;
  if (typeof obj.browseId === 'string' && obj.browseId.startsWith(prefix)) return obj.browseId;
  const vals = Array.isArray(obj) ? obj : Object.values(obj);
  for (const v of vals) {
    const hit = findByPrefix(v, prefix, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function parseDurationStr(value) {
  if (typeof value === 'number' && value > 0) return Math.floor(value);
  if (typeof value !== 'string' || !value.trim()) return null;
  const parts = value.trim().split(':');
  let total = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p.trim())) return null;
    total = total * 60 + parseInt(p, 10);
  }
  return total > 0 ? total : null;
}

function runsOf(flexItem) {
  return nav(flexItem, ['text', 'runs']) || nav(flexItem, ['musicResponsiveListItemFlexColumnRenderer', 'text', 'runs']) || [];
}

function flexRuns(item, index) {
  const cols = (item && item.flexColumns) || [];
  return runsOf(cols[index]);
}

function runsText(runs) {
  return (runs || []).map((r) => (r && typeof r.text === 'string' ? r.text : '')).join('');
}

function thumbOf(item) {
  const th = nav(item, ['thumbnail', 'musicThumbnailRenderer', 'thumbnail', 'thumbnails']) || [];
  const last = th[th.length - 1];
  return (last && last.url) || '';
}

function playVideoId(item) {
  const direct = nav(item, [
    'overlay', 'musicItemThumbnailOverlayRenderer', 'content', 'musicPlayButtonRenderer',
    'playNavigationEndpoint', 'watchEndpoint', 'videoId'
  ]);
  if (direct) return direct;
  // Fallback: first watchEndpoint videoId anywhere in the item.
  let found = null;
  (function walk(o, d) {
    if (!o || typeof o !== 'object' || d > 12 || found) return;
    if (typeof o.videoId === 'string' && o.playlistId !== undefined) { found = o.videoId; return; }
    const vals = Array.isArray(o) ? o : Object.values(o);
    for (const v of vals) walk(v, d + 1);
  })(item, 0);
  return found;
}

/* ---------------- Innertube transport ---------------- */

// X-Goog-Visitor-Id: ytmusicapi always sends one (scraped from the YTM home
// page ytcfg). Datacenter egress IPs get 403s without it on some endpoints.
let visitorIdPromise = null;
function getVisitorId() {
  if (!visitorIdPromise) {
    visitorIdPromise = (async () => {
      try {
        const res = await fetch('https://music.youtube.com/', {
          headers: { 'User-Agent': DESKTOP_UA, 'Accept': '*/*' }
        });
        const text = await res.text();
        const m = text.match(/ytcfg\.set\s*\(\s*({.+?})\s*\)\s*;/);
        if (m) {
          const cfg = JSON.parse(m[1]);
          if (cfg && cfg.VISITOR_DATA) return cfg.VISITOR_DATA;
        }
      } catch (e) { /* proceed without */ }
      return '';
    })();
  }
  return visitorIdPromise;
}

async function innertube(endpoint, body, client, extraHeaders) {
  const headers = Object.assign({
    'Content-Type': 'application/json',
    'Accept': '*/*',
    'Origin': 'https://music.youtube.com',
    'User-Agent': (client && client.userAgent) || DESKTOP_UA
  }, extraHeaders || {});
  const visitorId = await getVisitorId();
  if (visitorId && !headers['X-Goog-Visitor-Id']) headers['X-Goog-Visitor-Id'] = visitorId;
  const res = await fetch(API_BASE + endpoint + '?key=' + API_KEY + '&prettyPrint=false', {
    method: 'POST',
    headers: headers,
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error('Innertube ' + endpoint + ' HTTP ' + res.status);
  return res.json();
}

function searchParamsFor(type) {
  // Mirrors ytmusicapi get_search_params (filter set, spelling not ignored).
  if (type === 'albums') return 'EgWKAQIYAWoMEA4QChADEAQQCRAF';
  if (type === 'playlists') return 'Eg-KAQwIABAAGAAgACgBMABqChAEEAMQCRAFEAo%3D';
  return 'EgWKAQIIAWoMEA4QChADEAQQCRAF'; // songs
}

/* ---------------- song-run parsing (mirrors ytmusicapi parsers/songs.py) ---------------- */

const DURATION_RE = /^(\d+:)*\d+:\d+$/;
const YEAR_RE = /^\d{4}$/;

function classifyRun(run) {
  const text = run && typeof run.text === 'string' ? run.text : '';
  const browseId = nav(run, ['navigationEndpoint', 'browseEndpoint', 'browseId']);
  if (browseId) {
    if (browseId.startsWith('MPRE') || browseId.includes('release_detail')) return { type: 'album', name: text, id: browseId };
    return { type: 'artist', name: text, id: browseId };
  }
  if (DURATION_RE.test(text)) return { type: 'duration', data: text };
  if (YEAR_RE.test(text)) return { type: 'year', data: text };
  if (/^\d[\d,]*\.?\d*\s*(K|M|B)?\s+/i.test(text) && /\b(plays?|views?)\b/i.test(text)) {
    return { type: 'views', data: text }; // e.g. "116K plays" — not an artist
  }
  return { type: 'artist', name: text, id: null };
}

function parseSongRuns(runsIn, skipTypeSpec) {
  let runs = runsIn || [];
  if (skipTypeSpec && runs.length > 2 && !nav(runs[0], ['navigationEndpoint']) &&
      classifyRun(runs[0]).type === 'artist' &&
      runs[1] && runs[1].text === ' • ' &&
      ['artist', 'duration', 'year'].includes(classifyRun(runs[2]).type)) {
    runs = runs.slice(2);
  }
  const out = { artists: [], album: null, duration: null, durationSeconds: null };
  runs.forEach((run, i) => {
    if (i % 2) return; // odd entries are separators
    const c = classifyRun(run);
    if (c.type === 'album') out.album = { name: c.name, id: c.id };
    else if (c.type === 'artist') out.artists.push({ name: c.name, id: c.id });
    else if (c.type === 'duration') {
      out.duration = c.data;
      out.durationSeconds = parseDurationStr(c.data);
    }
  });
  return out;
}

function songInfoFromItem(item) {
  let runs = flexRuns(item, 1).slice();
  const second = flexRuns(item, 2);
  if (second.length) runs = runs.concat([{ text: '' }], second);
  return parseSongRuns(runs, true);
}

/* ---------------- search ---------------- */

function shelfItems(searchResp) {
  const contents = searchResp && searchResp.contents;
  const sectionList = nav(contents, [
    'tabbedSearchResultsRenderer', 'tabs', 0, 'tabRenderer', 'content', 'sectionListRenderer', 'contents'
  ]) || nav(contents, ['sectionListRenderer', 'contents']) || [];
  const items = [];
  for (const section of sectionList) {
    const shelf = section.musicShelfRenderer || section.itemSectionRenderer;
    if (!shelf || !Array.isArray(shelf.contents)) continue;
    for (const entry of shelf.contents) {
      const item = entry && entry.musicResponsiveListItemRenderer;
      if (item) items.push(item);
    }
  }
  return items;
}

function normalizeSongItem(item) {
  const info = songInfoFromItem(item);
  return {
    kind: 'song',
    videoId: playVideoId(item),
    browseId: nav(item, ['navigationEndpoint', 'browseEndpoint', 'browseId']) || null,
    playlistId: null,
    title: runsText(flexRuns(item, 0)).trim(),
    artist: info.artists.map((a) => a.name).filter(Boolean).join(', '),
    album: info.album ? info.album.name : '',
    duration: info.durationSeconds,
    thumb: thumbOf(item),
    _artists: info.artists,
    _album: info.album
  };
}

function splitSegments(runs) {
  const segs = [];
  let cur = [];
  for (const r of runs || []) {
    if (r && r.text === ' • ') { segs.push(cur); cur = []; }
    else if (r && typeof r.text === 'string') cur.push(r.text);
  }
  segs.push(cur);
  return segs.map((s) => s.join('').trim());
}

function normalizePlaylistItem(item, kind) {
  const title = runsText(flexRuns(item, 0)).trim();
  let browseId = null;
  for (const r of flexRuns(item, 0)) {
    browseId = nav(r, ['navigationEndpoint', 'browseEndpoint', 'browseId']) || browseId;
  }
  if (!browseId) browseId = findByPrefix(item, kind === 'album' ? 'MPRE' : 'VL', 0);
  let playlistId = null;
  if (kind === 'album') {
    playlistId = nav(item, [
      'overlay', 'musicItemThumbnailOverlayRenderer', 'content', 'musicPlayButtonRenderer',
      'playNavigationEndpoint', 'watchPlaylistEndpoint', 'playlistId'
    ]) || null;
    if (!playlistId) {
      let found = null;
      (function walk(o, d) {
        if (!o || typeof o !== 'object' || d > 12 || found) return;
        if (typeof o.playlistId === 'string' && o.playlistId.startsWith('OLA')) { found = o.playlistId; return; }
        const vals = Array.isArray(o) ? o : Object.values(o);
        for (const v of vals) walk(v, d + 1);
      })(item, 0);
      playlistId = found;
      if (!playlistId && browseId) playlistId = browseId;
    }
  } else if (browseId) {
    playlistId = browseId.startsWith('VL') ? browseId.slice(2) : browseId;
  }
  const segs = splitSegments(flexRuns(item, 1));
  const artist = segs.length >= 3 ? segs[1] : '';
  return {
    kind: kind,
    videoId: kind === 'song' ? playVideoId(item) : null,
    browseId: browseId,
    playlistId: playlistId,
    title: title,
    artist: artist,
    album: '',
    duration: null,
    thumb: thumbOf(item)
  };
}

async function searchInnertube(query, type) {
  // Web first, mobile second, each twice with a pause: datacenter egress IPs
  // get intermittent 403/404 windows on search from YouTube.
  let lastErr = null;
  const seq = [CLIENTS.webRemix, CLIENTS.androidMusic, CLIENTS.webRemix, CLIENTS.androidMusic];
  for (let i = 0; i < seq.length; i++) {
    try {
      return await innertube('search', {
        context: { client: seq[i] }, query: query, params: searchParamsFor(type)
      }, seq[i]);
    } catch (e) {
      lastErr = e;
      if (i < seq.length - 1) await sleep(350);
    }
  }
  throw lastErr || new Error('search failed');
}

function classifyItem(item) {
  const segs = splitSegments(flexRuns(item, 1));
  const kind = (segs[0] || '').toLowerCase();
  if (kind === 'song') return 'song';
  if (kind === 'playlist') return 'playlist';
  if (kind === 'album' || kind === 'single' || kind === 'ep') return 'album';
  if (kind === 'video' || kind === 'profile' || kind === 'artist' || kind === 'podcast' || kind === 'episode') return null;
  const browseId = findByPrefix(item, 'MPRE', 0) || findByPrefix(item, 'VL', 0);
  if (browseId && browseId.startsWith('MPRE')) return 'album';
  if (browseId) return 'playlist';
  return playVideoId(item) ? 'song' : null;
}

function unescapeHexJsonText(s) {
  // Decode a JS string literal (\xNN, \uXXXX, \', \\, ...) into the JSON text
  // it holds. \xNN-only unescaping desyncs on values containing escaped
  // quotes (e.g. titles like ... (From "Think Indie")).
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== '\\') { out += c; continue; }
    const n = s[i + 1] || '';
    if (n === 'x' && /^[0-9a-fA-F]{2}$/.test(s.substr(i + 2, 2))) {
      out += String.fromCharCode(parseInt(s.substr(i + 2, 2), 16));
      i += 3;
    } else if (n === 'u' && /^[0-9a-fA-F]{4}$/.test(s.substr(i + 2, 4))) {
      out += String.fromCharCode(parseInt(s.substr(i + 2, 4), 16));
      i += 5;
    } else if (n === 'n') { out += '\n'; i += 1; }
    else if (n === 'r') { out += '\r'; i += 1; }
    else if (n === 't') { out += '\t'; i += 1; }
    else if (n === '') { /* trailing backslash: drop */ }
    else { out += n; i += 1; }
  }
  return out;
}

async function htmlSearchItems(query) {
  // Fallback when the Innertube search endpoint 403s this egress IP: the
  // regular /search page embeds the same result JSON in initialData pushes.
  const res = await fetch('https://music.youtube.com/search?q=' + encodeURIComponent(query), {
    headers: { 'User-Agent': DESKTOP_UA, 'Accept-Language': 'en-US,en;q=0.9' }
  });
  if (!res.ok) throw new Error('HTML search HTTP ' + res.status);
  const html = await res.text();
  const pushes = [];
  let idx = 0;
  while (true) {
    const i = html.indexOf('initialData.push(', idx);
    if (i < 0) break;
    const j = html.indexOf("data: '", i);
    if (j >= 0) {
      const start = j + "data: '".length;
      // Scan for the closing quote honouring backslash escapes (\xNN, \'):
      // a naive indexOf("'") truncates on apostrophes inside titles.
      let end = -1;
      for (let k = start; k < html.length; k++) {
        const ch = html[k];
        if (ch === '\\') { k++; continue; }
        if (ch === "'") { end = k; break; }
      }
      if (end > start) {
        try { pushes.push(JSON.parse(unescapeHexJsonText(html.slice(start, end)))); } catch (e) { /* skip */ }
      }
    }
    idx = i + 1;
  }
  for (const obj of pushes) {
    let sections = nav(obj, ['contents', 'tabbedSearchResultsRenderer', 'tabs', 0, 'tabRenderer', 'content', 'sectionListRenderer', 'contents']);
    if (!Array.isArray(sections)) sections = nav(obj, ['contents', 'sectionListRenderer', 'contents']);
    if (!Array.isArray(sections)) continue;
    const items = [];
    for (const section of sections) {
      const shelf = section.musicShelfRenderer || section.itemSectionRenderer;
      if (!shelf || !Array.isArray(shelf.contents)) continue;
      for (const entry of shelf.contents) {
        const item = entry && entry.musicResponsiveListItemRenderer;
        if (item) items.push(item);
      }
    }
    if (items.length) return items;
  }
  return [];
}

async function searchRawItems(query, type) {
  let lastErr = null;
  try {
    const resp = await searchInnertube(query, type);
    const items = shelfItems(resp);
    if (items.length) return { items: items, source: 'innertube' };
  } catch (e) { lastErr = e; }
  const items = await htmlSearchItems(query);
  if (!items.length) {
    if (lastErr) throw lastErr;
    return { items: [], source: 'html' };
  }
  return { items: items, source: 'html' };
}

async function searchSongs(query, type, limit) {
  const cacheKey = type + '|' + limit + '|' + String(query).trim().toLowerCase().replace(/\s+/g, ' ');
  const cached = cacheGet('search', cacheKey);
  if (cached) return cached;
  const { items, source } = await searchRawItems(query, type);
  const wantKind = type === 'albums' ? 'album' : type === 'playlists' ? 'playlist' : 'song';
  const results = [];
  for (const item of items) {
    if (results.length >= limit) break;
    if (source === 'html' && classifyItem(item) !== wantKind) continue;
    if (type === 'songs') {
      const s = normalizeSongItem(item);
      if (!s.videoId) continue;
      delete s._artists; delete s._album;
      s.kind = 'song';
      results.push(s);
    } else {
      const p = normalizePlaylistItem(item, type === 'albums' ? 'album' : 'playlist');
      if (!p.playlistId && !p.browseId) continue;
      results.push(p);
    }
  }
  cacheSet('search', cacheKey, results, 600000);
  return results;
}

/* ---------------- playlist / album browse ---------------- */

function flexColumnPageType(item, index) {
  const first = flexRuns(item, index)[0];
  return nav(first, [
    'navigationEndpoint', 'browseEndpoint', 'browseEndpointContextSupportedConfigs',
    'browseEndpointContextMusicConfig', 'pageType'
  ]) || null;
}

function shelfTrack(item) {
  const videoId = playVideoId(item);
  if (!videoId) return null;
  let artist = '';
  let album = '';
  const cols = (item.flexColumns || []).length;
  for (let i = 0; i < cols; i++) {
    const runs = flexRuns(item, i);
    const names = runs.filter((r) => nav(r, ['navigationEndpoint', 'browseEndpoint'])).map((r) => r.text);
    const pageType = flexColumnPageType(item, i);
    if (pageType === 'MUSIC_PAGE_TYPE_ARTIST' || pageType === 'MUSIC_PAGE_TYPE_UNKNOWN') {
      if (!artist && names.length) artist = names.join(', ');
    } else if (pageType === 'MUSIC_PAGE_TYPE_ALBUM' || pageType === 'MUSIC_PAGE_TYPE_AUDIOBOOK') {
      if (!album && names.length) album = names[0];
    }
  }
  if (!artist) artist = runsText(flexRuns(item, 1)).trim();
  if (!album) album = runsText(flexRuns(item, 2)).trim();
  let duration = null;
  const fixed = nav(item, ['fixedColumns', 0, 'musicResponsiveListItemFixedColumnRenderer', 'text', 'runs', 0, 'text']);
  if (fixed) duration = parseDurationStr(fixed);
  if (!duration) {
    for (let i = 0; i < cols && !duration; i++) {
      for (const r of flexRuns(item, i)) {
        if (r && DURATION_RE.test(r.text || '')) { duration = parseDurationStr(r.text); break; }
      }
    }
  }
  if (album && DURATION_RE.test(album)) {
    // No album column on this item — the fallback grabbed the duration text.
    if (!duration) duration = parseDurationStr(album);
    album = '';
  }
  return {
    kind: 'song',
    videoId: videoId,
    browseId: null,
    playlistId: null,
    title: runsText(flexRuns(item, 0)).trim(),
    artist: artist,
    album: album,
    duration: duration,
    thumb: thumbOf(item)
  };
}

function browseShelfItems(resp) {
  const shelf = nav(resp, [
    'contents', 'twoColumnBrowseResultsRenderer', 'secondaryContents',
    'sectionListRenderer', 'contents', 0, 'musicPlaylistShelfRenderer', 'contents'
  ]);
  if (Array.isArray(shelf)) return shelf;
  // Fallback: first musicPlaylistShelfRenderer anywhere with MRLIR contents.
  let found = null;
  (function walk(o, d) {
    if (!o || typeof o !== 'object' || d > 16 || found) return;
    if (Array.isArray(o.musicPlaylistShelfRenderer?.contents)) { found = o.musicPlaylistShelfRenderer.contents; return; }
    const vals = Array.isArray(o) ? o : Object.values(o);
    for (const v of vals) walk(v, d + 1);
  })(resp, 0);
  return found || [];
}

function headerTitle(resp) {
  let title = null;
  (function walk(o, d) {
    if (!o || typeof o !== 'object' || d > 14 || title) return;
    const h = o.musicResponsiveHeaderRenderer;
    if (h && h.title && Array.isArray(h.title.runs)) { title = h.title.runs.map((r) => r.text || '').join(''); return; }
    const vals = Array.isArray(o) ? o : Object.values(o);
    for (const v of vals) walk(v, d + 1);
  })(resp, 0);
  return title || '';
}

async function fetchPlaylist(id) {
  const pid = String(id || '').trim();
  if (!pid) return { status: 'error', error: 'missing playlist id' };
  const cachedPl = cacheGet('playlist', pid);
  if (cachedPl) return cachedPl;
  const attempts = [];
  if (pid.startsWith('MPRE')) attempts.push(pid);
  attempts.push(pid.startsWith('VL') ? pid : 'VL' + pid);
  if (!attempts.includes(pid)) attempts.push(pid);
  let lastErr = null;
  for (const browseId of attempts) {
    try {
      const resp = await innertube('browse', {
        context: { client: CLIENTS.webRemix }, browseId: browseId
      }, CLIENTS.webRemix);
      const tracks = [];
      for (const entry of browseShelfItems(resp)) {
        const item = entry && entry.musicResponsiveListItemRenderer;
        if (!item) continue;
        const t = shelfTrack(item);
        if (t) tracks.push(t);
      }
      if (tracks.length) {
        const out = { status: 'ok', title: headerTitle(resp), tracks: tracks };
        cacheSet('playlist', pid, out, 600000);
        return out;
      }
    } catch (e) {
      lastErr = e;
    }
  }
  return { status: 'error', error: 'Playlist not found' + (lastErr ? ': ' + lastErr.message : '') };
}

/* ---------------- lyrics (mirrors backend/server.py scoring) ---------------- */

const GENERIC_TITLE_RE = /^(untitled( song)?|unknown( title| track)?|track\s*\d+|audio|song)$/i;
const LRC_TAG_RE = /^\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/m;

function normText(s) {
  return String(s || '').toLowerCase().replace(/[^\w\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

function jaccard(aNorm, bNorm) {
  const a = new Set(aNorm.split(' ').filter(Boolean));
  const b = new Set(bNorm.split(' ').filter(Boolean));
  if (!a.size || !b.size) return 0;
  let inter = 0;
  a.forEach((x) => { if (b.has(x)) inter++; });
  return inter / (a.size + b.size - inter);
}

function titleComponent(candTitle, title) {
  const clean = (s) => normText(String(s || '').replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' '));
  const nt = clean(title);
  const nc = clean(candTitle);
  if (!nt || !nc) return 0;
  if (nt === nc) return 30;
  if (nt.includes(nc) || nc.includes(nt)) return 18;
  return jaccard(nt, nc) * 16;
}

function scoreCandidate(cand, title, artist, duration) {
  let score = titleComponent(cand.title, title);
  const ca = normText((cand._artists || []).map((a) => a.name).join(' '));
  const ta = normText(artist);
  if (ta && ca && ta !== 'unknown artist' && ta !== 'unknown' && ta !== 'various artists') {
    if (ta === ca) score += 20;
    else if (ca.includes(ta) || ta.includes(ca)) score += 12;
    else score += jaccard(ta, ca) * 10;
  }
  const candDur = cand.duration;
  if (duration && candDur) {
    const delta = Math.abs(Number(candDur) - Number(duration));
    if (delta <= 1.5) score += 35;
    else if (delta <= 3.5) score += 25;
    else if (delta <= 7) score += 12;
    else if (delta <= 12) score += 0;
    else if (delta <= 20) score -= 25;
    else score += -25 - Math.min(35, (delta - 20) * 0.25);
  }
  score += 12; // assumed-synced bonus, mirrors server.py; verified on fetch
  return score;
}

function fmtLrc(sec) {
  const totalCs = Math.max(0, Math.round((Number(sec) || 0) * 100));
  const mm = String(Math.floor(totalCs / 6000)).padStart(2, '0');
  const ss = String(Math.floor((totalCs % 6000) / 100)).padStart(2, '0');
  const cs = String(totalCs % 100).padStart(2, '0');
  return mm + ':' + ss + '.' + cs;
}

function timedLinesToLrc(lines) {
  const out = [];
  for (const ln of lines || []) {
    const text = String((ln && ln.text) || '').trim();
    if (!text || !/[\p{L}\p{N}]/u.test(text)) continue; // "♪" placeholders are not lyrics
    const startMs = ln.start_time != null ? ln.start_time : ln.startMs;
    if (startMs == null) continue;
    const startSec = Number(startMs) / 1000;
    if (!isFinite(startSec)) continue;
    out.push('[' + fmtLrc(startSec) + ']' + text);
  }
  return out.join('\n');
}

async function lyricsBrowseId(videoId) {
  const body = {
    enablePersistentPlaylistPanel: true,
    isAudioOnly: true,
    tunerSettingValue: 'AUTOMIX_SETTING_NORMAL',
    videoId: videoId,
    playlistId: 'RDAMVM' + videoId,
    watchEndpointMusicSupportedConfigs: {
      watchEndpointMusicConfig: { hasPersistentPlaylistPanel: true, musicVideoType: 'MUSIC_VIDEO_TYPE_ATV' }
    }
  };
  let resp = null;
  let lastErr = null;
  for (let attempt = 0; attempt < 3 && !resp; attempt++) {
    const client = attempt === 1 ? CLIENTS.androidMusic : CLIENTS.webRemix;
    try {
      resp = await innertube('next', { context: { client: client }, ...body }, client);
    } catch (e) {
      lastErr = e;
      await sleep(350);
    }
  }
  if (!resp) throw lastErr || new Error('next failed');
  const tabs = nav(resp, [
    'contents', 'singleColumnMusicWatchNextResultsRenderer', 'tabbedRenderer',
    'watchNextTabbedResultsRenderer', 'tabs'
  ]) || [];
  for (const tab of tabs) {
    const be = nav(tab, ['tabRenderer', 'endpoint', 'browseEndpoint']);
    const pageType = nav(be, ['browseEndpointContextSupportedConfigs', 'browseEndpointContextMusicConfig', 'pageType']);
    if (pageType === 'MUSIC_PAGE_TYPE_TRACK_LYRICS' && be && be.browseId) return be.browseId;
  }
  return findByPrefix(resp, 'MPLY', 0);
}

async function fetchLyricsBrowse(browseId) {
  // Timed lyrics need the mobile (ANDROID_MUSIC) client, like ytmusicapi.
  let resp = null;
  let lastErr = null;
  for (let attempt = 0; attempt < 3 && !resp; attempt++) {
    try {
      resp = await innertube('browse', {
        context: { client: CLIENTS.androidMusic }, browseId: browseId
      }, CLIENTS.androidMusic);
    } catch (e) {
      lastErr = e;
      await sleep(350);
    }
  }
  if (!resp) throw lastErr || new Error('browse failed');
  const data = nav(resp, [
    'contents', 'elementRenderer', 'newElement', 'type', 'componentType', 'model',
    'timedLyricsModel', 'lyricsData'
  ]);
  if (data && Array.isArray(data.timedLyricsData) && data.timedLyricsData.length) {
    if (data.timedLyricsData.every((l) => l && l.cueRange)) {
      const lines = data.timedLyricsData.map((l) => ({
        text: l.lyricLine,
        start_time: Number(nav(l, ['cueRange', 'startTimeMilliseconds']))
      }));
      const lrc = timedLinesToLrc(lines);
      if (lrc) return { lyrics: lrc, sync: 'synced', source: data.sourceMessage || '' };
    } else {
      const text = data.timedLyricsData.map((l) => l.lyricLine || '').join('\n').trim();
      if (text) return { lyrics: text, sync: 'plain', source: data.sourceMessage || '' };
    }
  }
  // Plain fallback on the web client.
  resp = await innertube('browse', {
    context: { client: CLIENTS.webRemix }, browseId: browseId
  }, CLIENTS.webRemix);
  const shelf = nav(resp, ['contents', 'sectionListRenderer', 'contents', 0, 'musicDescriptionShelfRenderer']);
  const text = shelf ? runsText(nav(shelf, ['description', 'runs']) || []).trim() : '';
  if (text) return { lyrics: text, sync: LRC_TAG_RE.test(text) ? 'synced' : 'plain', source: '' };
  return null;
}

async function findLyrics(params) {
  const title = String(params.title || '').trim();
  if (!title || GENERIC_TITLE_RE.test(title.replace(/\s+/g, ' '))) {
    return { status: 'needs-info', field: 'title' };
  }
  const artist = String(params.artist || '');
  const duration = params.duration != null && params.duration !== '' ? Number(params.duration) : null;
  const query = [title, artist.trim()].filter(Boolean).join(' ');
  const { items: searchItems, source: searchSource } = await searchRawItems(query, 'songs');
  const scored = [];
  (searchItems || []).forEach((item, idx) => {
    if (searchSource === 'html' && classifyItem(item) !== 'song') return;
    const cand = normalizeSongItem(item);
    if (!cand.videoId) return;
    if (titleComponent(cand.title, title) < 6) return;
    const s = scoreCandidate(cand, title, artist, duration);
    if (s > 0) scored.push({ s: s, idx: idx, cand: cand });
  });
  scored.sort((a, b) => (b.s - a.s) || (a.idx - b.idx));
  for (const entry of scored.slice(0, 5)) {
    try {
      let got = cacheGet('lyrics', entry.cand.videoId);
      if (!got) {
        const browseId = await lyricsBrowseId(entry.cand.videoId);
        if (!browseId) continue;
        got = await fetchLyricsBrowse(browseId);
        if (got) cacheSet('lyrics', entry.cand.videoId, got, 1800000);
      }
      if (!got || !got.lyrics) continue;
      return {
        status: 'found',
        source: 'ytmusic',
        sync: got.sync,
        lyrics: got.lyrics,
        title: entry.cand.title,
        artist: (entry.cand._artists && entry.cand._artists[0] && entry.cand._artists[0].name) || '',
        album: entry.cand._album ? entry.cand._album.name : '',
        videoId: entry.cand.videoId,
        duration: entry.cand.duration,
        score: Math.round(entry.s * 1000) / 1000,
        lyricsSource: got.source || ''
      };
    } catch (e) { /* try next candidate */ }
  }
  return { status: 'not-found' };
}

/* ---------------- audio proxy ---------------- */

async function resolveAudioUrl(videoId) {
  const hit = cacheGet('audio', videoId);
  if (hit) return hit;
  // IOS_PRODUCER first (direct URLs, no PO token); fall through to the other
  // no-PO clients per-video — availability varies by video and egress IP,
  // and transient throttle windows clear on a quick retry.
  const attempts = [
    [CLIENTS.iosProducer, IOS_PRODUCER_NUM],
    [CLIENTS.visionos, '101'],
    [CLIENTS.iosProducer, IOS_PRODUCER_NUM],
    [CLIENTS.mweb, '2'],
    [CLIENTS.visionos, '101'],
    [CLIENTS.iosProducer, IOS_PRODUCER_NUM]
  ];
  let lastErr = null;
  for (const [client, num] of attempts) {
    try {
      const body = {
        context: { client: client },
        videoId: videoId,
        playbackContext: { contentPlaybackContext: { vis: 0, splay: false } },
        racyCheckOk: true,
        contentCheckOk: true
      };
      const headers = {
        'X-YouTube-Client-Name': num,
        'X-YouTube-Client-Version': client.clientVersion
      };
      const resp = await innertube('player', body, client, headers);
      const formats = nav(resp, ['streamingData', 'adaptiveFormats']) || [];
      const audio = formats.filter((f) => f && typeof f.mimeType === 'string' && f.mimeType.startsWith('audio/') && f.url);
      if (!audio.length) continue;
      const mp4 = audio.filter((f) => f.mimeType.includes('mp4'));
      const pool = mp4.length ? mp4 : audio;
      pool.sort((a, b) => (b.averageBitrate || 0) - (a.averageBitrate || 0));
      cacheSet('audio', videoId, pool[0].url, 1200000);
      return pool[0].url;
    } catch (e) {
      lastErr = e;
      await sleep(250);
    }
  }
  throw lastErr || new Error('No playable audio format found for this video');
}

async function proxyAudio(request, videoId) {
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId || '')) {
    return jsonResponse({ status: 'error', error: 'invalid videoId' }, 400);
  }
  const clientRange = request.headers.get('Range');
  const fetchUpstream = async (url, range) => {
    const h = { 'User-Agent': DESKTOP_UA };
    if (range) h['Range'] = range;
    return fetch(url, { headers: h, redirect: 'follow' });
  };
  let up = null;
  let lastStatus = 0;
  try {
    const url1 = await resolveAudioUrl(videoId);
    up = await fetchUpstream(url1, clientRange);
    if (!up.ok && up.status === 403) {
      // Some googlevideo URLs refuse an unbounded GET yet serve ranges:
      // re-resolve and retry with an explicit open-ended Range.
      try { if (up.body) await up.body.cancel(); } catch (e) { /* ignore */ }
      cacheDel('audio', videoId);
      const url2 = await resolveAudioUrl(videoId);
      up = await fetchUpstream(url2, clientRange || 'bytes=0-');
    }
  } catch (e) {
    return jsonResponse({ status: 'error', error: (e && e.message) || String(e) }, 502);
  }
  if (!up || !up.ok) {
    lastStatus = up ? up.status : 0;
    return jsonResponse({ status: 'error', error: 'upstream HTTP ' + lastStatus }, 502);
  }
  const headers = corsHeaders();
  const copyIf = (name) => { const v = up.headers.get(name); if (v) headers[name] = v; };
  let status = up.status;
  if (!clientRange && up.status === 206) {
    // We asked upstream for a range only to satisfy it; serve full-file 200.
    const cr = up.headers.get('Content-Range') || '';
    const total = cr.includes('/') ? cr.split('/').pop() : '';
    status = 200;
    copyIf('Content-Type'); copyIf('ETag'); copyIf('Last-Modified');
    if (/^\d+$/.test(total)) headers['Content-Length'] = total;
    headers['Accept-Ranges'] = 'bytes';
  } else {
    ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']
      .forEach(copyIf);
  }
  return new Response(up.body, { status: status, headers: headers });
}

/* ---------------- router ---------------- */

export async function handleRequest(request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  try {
    if (path === '/health') {
      return jsonResponse({ ok: true, service: 'sargam-ytmusic-backend', version: VERSION });
    }
    if (path === '/lyrics') {
      const result = await findLyrics({
        title: url.searchParams.get('title'),
        artist: url.searchParams.get('artist') || '',
        album: url.searchParams.get('album') || '',
        duration: url.searchParams.get('duration')
      });
      return jsonResponse(result);
    }
    if (path === '/search') {
      const q = url.searchParams.get('q') || '';
      const type = url.searchParams.get('type') || 'songs';
      const filt = ['songs', 'playlists', 'albums'].includes(type) ? type : 'songs';
      let limit = parseInt(url.searchParams.get('limit') || '20', 10);
      if (!isFinite(limit)) limit = 20;
      limit = Math.max(1, Math.min(50, limit));
      const results = q ? await searchSongs(q, filt, limit) : [];
      return jsonResponse({ status: 'ok', results: results });
    }
    if (path === '/playlist') {
      return jsonResponse(await fetchPlaylist(url.searchParams.get('id') || ''));
    }
    if (path === '/audio') {
      return await proxyAudio(request, url.searchParams.get('videoId') || '');
    }
    return jsonResponse({ status: 'error', error: 'unknown route' }, 404);
  } catch (e) {
    return jsonResponse({
      status: 'error',
      error: ((e && e.name) || 'Error') + ': ' + ((e && e.message) || String(e))
    }, 502);
  }
}

export default { fetch: handleRequest };
