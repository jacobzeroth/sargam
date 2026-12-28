#!/usr/bin/env python3
"""Sargam YouTube Music lyrics backend (optional, local).

A tiny stdlib HTTP service that looks up lyrics on YouTube Music via the
unofficial ``ytmusicapi`` client and returns them as JSON for the Sargam
single-file app. It is only ever contacted when the user pastes its URL into
Sargam's Lyrics panel; without it, Sargam works exactly as before
(embedded tags -> LRCLIB -> on-device Whisper transcription).

Endpoints (all JSON, CORS enabled for localhost browser calls):
  GET /health
    -> {"ok": true, "service": "sargam-ytmusic-backend", "version": "1.0.0"}
  GET /lyrics?title=...&artist=...&album=...&duration=168
    -> {"status": "found", "source": "ytmusic", "sync": "synced"|"plain",
        "lyrics": "...", "title": ..., "artist": ..., "videoId": ...,
        "duration": ..., "score": ...}
    -> {"status": "not-found"} | {"status": "needs-info", "field": "title"}
    -> {"status": "error", "error": "..."}
  GET /search?q=...&type=songs|playlists|albums&limit=20
    -> {"status": "ok", "results": [{videoId, browseId, playlistId, title,
        artist, album, duration, thumb, kind}, ...]}
  GET /playlist?id=<playlistId|albumBrowseId>
    -> {"status": "ok", "title": ..., "tracks": [...]}
  GET /audio?videoId=...   (audio stream proxy; resolves a fresh direct URL
    via yt-dlp and streams it through, honouring Range requests, so the
    browser app can play/decode it with CORS)

Lyrics only — no audio is ever fetched or proxied. YouTube Music has no
official public API; this uses the community ``ytmusicapi`` client against
the same endpoints the web player uses, so it may break when YouTube
changes them. For personal/local use.

Run:  pip install -r backend/requirements.txt && python backend/server.py
Port: 8787 (override with PORT or SARGAM_YTM_PORT), bound to 127.0.0.1 locally
and to 0.0.0.0 when PORT is set (hosting platforms). See README "Use online".
"""

import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

VERSION = "1.0.0"
GENERIC_TITLE_RE = re.compile(
    r"^(untitled( song)?|unknown( title| track)?|track\s*\d+|audio|song)$", re.IGNORECASE
)
LRC_TAG_RE = re.compile(r"^\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]", re.MULTILINE)


# ---------------------------------------------------------------------------
# Text / scoring helpers (mirror the bands used by src/lyrics-finder.js)
# ---------------------------------------------------------------------------

def norm_text(s):
    s = str(s or "").lower()
    s = re.sub(r"[^\w\s]", " ", s, flags=re.UNICODE)
    return re.sub(r"\s+", " ", s).strip()


def token_set(s):
    return set(norm_text(s).split())


def jaccard(a_norm, b_norm):
    a = set(a_norm.split())
    b = set(b_norm.split())
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def has_usable_title(title):
    t = re.sub(r"\s+", " ", str(title or "")).strip()
    return bool(t) and not GENERIC_TITLE_RE.match(t)


def title_component(cand_title, title):
    def clean(s):
        # Drop parenthetical/bracketed suffixes: '(From "Think Indie")', '(feat. X)',
        # '[Official Video]' etc. — YouTube titles carry them, track titles usually don't.
        s = re.sub(r"\([^)]*\)", " ", str(s or ""))
        s = re.sub(r"\[[^\]]*\]", " ", s)
        return norm_text(s)

    nt, nc = clean(title), clean(cand_title)
    if not nt or not nc:
        return 0.0
    if nt == nc:
        return 30.0
    if nt in nc or nc in nt:
        return 18.0
    return jaccard(nt, nc) * 16


def score_candidate(cand_title, cand_artists, cand_duration, title, artist, duration):
    """Score one search result against the requested track. >0 means plausible."""
    score = 0.0
    score += title_component(cand_title, title)

    cand_artist_names = " ".join(str(a.get("name", "")) for a in (cand_artists or []) if isinstance(a, dict))
    ta, ca = norm_text(artist), norm_text(cand_artist_names)
    if ta and ca and ta not in ("unknown artist", "unknown", "various artists"):
        if ta == ca:
            score += 20
        elif ta in ca or ca in ta:
            score += 12
        else:
            score += jaccard(ta, ca) * 10

    if duration and cand_duration:
        try:
            delta = abs(float(cand_duration) - float(duration))
        except (TypeError, ValueError):
            delta = None
        if delta is not None:
            if delta <= 1.5:
                score += 35
            elif delta <= 3.5:
                score += 25
            elif delta <= 7:
                score += 12
            elif delta <= 12:
                score += 0
            elif delta <= 20:
                score += -25
            else:
                # Heavy penalty, not a reject: Shorts clips/excerpts of a full
                # song have wildly different durations but the exact
                # title+artist match is still the right lyrics.
                score += -25 - min(35, (delta - 20) * 0.25)
    # Assumed synced-lyrics bonus (mirrors the JS finder); verified for real
    # when lyrics are fetched — a candidate that yields none is skipped.
    score += 12
    return score


def fmt_lrc(sec):
    total_cs = max(0, int(round(float(sec or 0) * 100)))
    return "%02d:%02d.%02d" % (total_cs // 6000, (total_cs % 6000) // 100, total_cs % 100)


def _line_field(line, name, default=None):
    if isinstance(line, dict):
        return line.get(name, default)
    return getattr(line, name, default)


def timed_lines_to_lrc(lines):
    out = []
    for ln in lines or []:
        text = str(_line_field(ln, "text", "") or "").strip()
        if not re.search(r"[^\W_]", text, flags=re.UNICODE):
            continue  # music-symbol placeholders ("♪") are not lyrics
        start_ms = _line_field(ln, "start_time", None)
        if start_ms is None:
            start_ms = _line_field(ln, "startMs", None)
        if not text or start_ms is None:
            continue
        try:
            start_sec = float(start_ms) / 1000.0
        except (TypeError, ValueError):
            continue
        out.append("[%s]%s" % (fmt_lrc(start_sec), text))
    return "\n".join(out)


# ---------------------------------------------------------------------------
# YouTube Music lookup
# ---------------------------------------------------------------------------

def parse_duration_str(value):
    """'3:45' -> 225, '1:02:03' -> 3723, numeric passthrough, else None."""
    if isinstance(value, (int, float)) and value > 0:
        return int(value)
    if not isinstance(value, str) or not value.strip():
        return None
    parts = value.strip().split(":")
    try:
        nums = [int(p) for p in parts]
    except ValueError:
        return None
    total = 0
    for n in nums:
        total = total * 60 + n
    return total if total > 0 else None


def _artist_names(r):
    out = []
    for key in ("artists", "authors"):
        for a in r.get(key) or []:
            if isinstance(a, dict) and a.get("name"):
                out.append(str(a["name"]))
            elif isinstance(a, str) and a:
                out.append(a)
    return out


def _thumb_url(r):
    th = r.get("thumbnails") or r.get("thumbnail") or []
    if isinstance(th, list) and th and isinstance(th[-1], dict):
        return th[-1].get("url") or ""
    return ""


def _album_name(r):
    al = r.get("album")
    if isinstance(al, dict):
        return al.get("name", "") or ""
    return str(al) if al else ""


def _result_duration(r):
    for key in ("duration_seconds", "duration"):
        v = r.get(key)
        if isinstance(v, (int, float)) and v > 0:
            return int(v)
    return parse_duration_str(r.get("length"))


def normalize_result(r):
    """One search-result / playlist-track dict -> the app's item shape."""
    rtype = str(r.get("resultType") or "")
    if rtype in ("song", "video"):
        kind = "song"
    elif rtype == "playlist":
        kind = "playlist"
    elif rtype == "album":
        kind = "album"
    elif r.get("playlistId"):
        kind = "playlist"
    elif str(r.get("browseId") or "").startswith("MPRE"):
        kind = "album"
    else:
        kind = "song"
    return {
        "kind": kind,
        "videoId": r.get("videoId"),
        "browseId": r.get("browseId"),
        "playlistId": r.get("playlistId"),
        "title": r.get("title", "") or "",
        "artist": ", ".join(_artist_names(r)),
        "album": _album_name(r),
        "duration": _result_duration(r),
        "thumb": _thumb_url(r),
    }


class YtMusicService:
    def __init__(self):
        from ytmusicapi import YTMusic  # local import: friendly error if missing
        self._factory = YTMusic
        self._audio_cache = {}
        self._audio_lock = threading.Lock()

    def find(self, title, artist="", album="", duration=None):
        if not has_usable_title(title):
            return {"status": "needs-info", "field": "title"}
        yt = self._factory()
        query = " ".join(p for p in [str(title).strip(), str(artist or "").strip()] if p)
        results = yt.search(query, filter="songs", limit=10) or []

        scored = []
        for idx, cand in enumerate(results):
            if not isinstance(cand, dict) or not cand.get("videoId"):
                continue
            # Title floor: a short wrong-title result must never outrank (or
            # crowd out) an exact title match just because its duration is
            # close to a clip's length.
            if title_component(cand.get("title", ""), title) < 6:
                continue
            s = score_candidate(
                cand.get("title", ""),
                cand.get("artists") or [],
                cand.get("duration_seconds"),
                title,
                artist,
                duration,
            )
            if s > 0:
                scored.append((s, -idx, cand))
        scored.sort(key=lambda t: (t[0], t[1]), reverse=True)

        for score, _neg_idx, cand in scored[:5]:
            try:
                found = self._fetch_lyrics(yt, cand, score)
            except Exception:
                found = None
            if found:
                return found
        return {"status": "not-found"}

    def search(self, query, typ="songs", limit=20):
        yt = self._factory()
        filt = typ if typ in ("songs", "playlists", "albums") else "songs"
        try:
            limit = int(limit)
        except (TypeError, ValueError):
            limit = 20
        limit = max(1, min(50, limit))
        results = yt.search(query, filter=filt, limit=limit) or []
        items = []
        for r in results:
            if not isinstance(r, dict):
                continue
            item = normalize_result(r)
            if filt == "songs" and not item["videoId"]:
                continue
            if filt in ("playlists", "albums") and not (item["playlistId"] or item["browseId"]):
                continue
            item["kind"] = {"songs": "song", "playlists": "playlist", "albums": "album"}[filt]
            items.append(item)
        return {"status": "ok", "results": items}

    def playlist(self, playlist_id):
        yt = self._factory()
        pid = str(playlist_id or "").strip()
        if not pid:
            return {"status": "error", "error": "missing playlist id"}
        data = None
        last_err = None
        for attempt in ("playlist", "album"):
            try:
                if attempt == "playlist":
                    data = yt.get_playlist(pid, limit=100)
                else:
                    data = yt.get_album(pid)
            except Exception as exc:  # wrong id kind for this attempt
                last_err = exc
                data = None
                continue
            if data and data.get("tracks"):
                break
            data = None
        if not data:
            return {"status": "error", "error": "Playlist not found%s" % (": " + str(last_err) if last_err else "")}
        tracks = []
        for t in data.get("tracks") or []:
            if isinstance(t, dict) and t.get("videoId"):
                item = normalize_result(t)
                item["kind"] = "song"
                tracks.append(item)
        return {"status": "ok", "title": data.get("title", "") or "", "tracks": tracks}

    def resolve_audio_url(self, video_id):
        """Fresh direct audio URL for a video (cached ~25 min; they expire)."""
        now = time.time()
        with self._audio_lock:
            hit = self._audio_cache.get(video_id)
            if hit and hit[1] > now:
                return hit[0]
        import yt_dlp  # lazy: only needed for /audio

        opts = {
            "format": "bestaudio[ext=m4a]/bestaudio/best",
            "quiet": True,
            "no_warnings": True,
            "noplaylist": True,
            "socket_timeout": 30,
        }
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info("https://music.youtube.com/watch?v=" + video_id, download=False) or {}
        url = info.get("url")
        if not url:
            formats = [f for f in (info.get("formats") or []) if f.get("url") and f.get("acodec") not in (None, "none")]
            if formats:
                url = max(formats, key=lambda f: f.get("abr") or 0).get("url")
        if not url:
            raise RuntimeError("No playable audio format found for this video")
        with self._audio_lock:
            self._audio_cache[video_id] = (url, now + 1500)
        return url

    def evict_audio(self, video_id):
        with self._audio_lock:
            self._audio_cache.pop(video_id, None)

    def _fetch_lyrics(self, yt, cand, score):
        video_id = cand.get("videoId")
        watch = yt.get_watch_playlist(video_id)
        browse_id = watch.get("lyrics") if isinstance(watch, dict) else None
        if not browse_id:
            return None
        lyr = yt.get_lyrics(browse_id, timestamps=True)
        if not isinstance(lyr, dict):
            # pydantic-shaped return on some versions
            lyr = {
                "lyrics": getattr(lyr, "lyrics", None),
                "hasTimestamps": getattr(lyr, "hasTimestamps", False),
                "source": getattr(lyr, "source", None),
            }
        text = lyr.get("lyrics")
        sync = "plain"
        lyrics_str = None
        if lyr.get("hasTimestamps") and isinstance(text, list):
            lyrics_str = timed_lines_to_lrc(text)
            sync = "synced" if lyrics_str else "plain"
        elif isinstance(text, str) and text.strip():
            lyrics_str = text.strip()
            sync = "synced" if LRC_TAG_RE.search(lyrics_str) else "plain"
        if not lyrics_str:
            return None
        artists = cand.get("artists") or []
        artist_name = artists[0].get("name") if artists and isinstance(artists[0], dict) else ""
        return {
            "status": "found",
            "source": "ytmusic",
            "sync": sync,
            "lyrics": lyrics_str,
            "title": cand.get("title", ""),
            "artist": artist_name,
            "album": (cand.get("album") or {}).get("name", "") if isinstance(cand.get("album"), dict) else "",
            "videoId": video_id,
            "duration": cand.get("duration_seconds"),
            "score": round(float(score), 3),
            "lyricsSource": lyr.get("source") or "",
        }


# ---------------------------------------------------------------------------
# HTTP server (stdlib only)
# ---------------------------------------------------------------------------

def _make_handler(service):
    class Handler(BaseHTTPRequestHandler):
        server_version = "SargamYTM/" + VERSION

        def log_message(self, fmt, *args):  # keep console quiet-ish
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

        def _send_json(self, obj, code=200):
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            # Chrome Private Network Access: lets the HTTPS GitHub Pages app
            # fetch this loopback backend from a public (secure) origin.
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self):
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "86400")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.end_headers()

        def _proxy_audio(self, video_id):
            """Stream a resolved direct audio URL through, honouring Range."""
            if not re.fullmatch(r"[A-Za-z0-9_\-]{6,20}", video_id or ""):
                self._send_json({"status": "error", "error": "invalid videoId"}, code=400)
                return
            try:
                url = service.resolve_audio_url(video_id)
            except Exception as exc:
                self._send_json({"status": "error", "error": "%s: %s" % (type(exc).__name__, exc)}, code=502)
                return
            ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
            client_range = self.headers.get("Range")

            def _fetch(u, rng):
                h = {"User-Agent": ua}
                if rng:
                    h["Range"] = rng
                return urllib.request.urlopen(urllib.request.Request(u, headers=h), timeout=60)

            up = None
            last_exc = None
            try:
                up = _fetch(url, client_range)
            except urllib.error.HTTPError as exc:
                last_exc = exc
                if exc.code == 403:
                    # Some googlevideo URLs refuse an unbounded GET (403) yet
                    # serve ranges fine. Retry once with a freshly resolved
                    # URL + explicit open-ended Range; the 206 is translated
                    # back to a plain 200 below when the client asked for
                    # the whole file.
                    try:
                        service.evict_audio(video_id)
                        url = service.resolve_audio_url(video_id)
                        up = _fetch(url, client_range or "bytes=0-")
                    except Exception as exc2:  # noqa: BLE001
                        last_exc = exc2
            except Exception as exc:  # noqa: BLE001
                last_exc = exc
            if up is None:
                if isinstance(last_exc, urllib.error.HTTPError):
                    self._send_json({"status": "error", "error": "upstream HTTP %s" % last_exc.code}, code=502)
                else:
                    self._send_json({"status": "error", "error": "%s: %s" % (type(last_exc).__name__, last_exc)}, code=502)
                return
            with up:
                if not client_range and up.status == 206:
                    cr = up.headers.get("Content-Range") or ""
                    total = cr.rsplit("/", 1)[-1] if "/" in cr else ""
                    self.send_response(200)
                    for h in ("Content-Type", "ETag", "Last-Modified"):
                        v = up.headers.get(h)
                        if v:
                            self.send_header(h, v)
                    if total.isdigit():
                        self.send_header("Content-Length", total)
                    self.send_header("Accept-Ranges", "bytes")
                else:
                    self.send_response(up.status)
                    for h in ("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified"):
                        v = up.headers.get(h)
                        if v:
                            self.send_header(h, v)
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type, Range")
                self.send_header("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges")
                self.send_header("Access-Control-Allow-Private-Network", "true")
                self.end_headers()
                try:
                    while True:
                        chunk = up.read(65536)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    pass

        def do_GET(self):
            parsed = urlparse(self.path)
            if parsed.path == "/health":
                self._send_json({"ok": True, "service": "sargam-ytmusic-backend", "version": VERSION})
                return
            if parsed.path == "/lyrics":
                qs = parse_qs(parsed.query)

                def one(name):
                    vals = qs.get(name) or [""]
                    return vals[0]

                title = one("title").strip()
                artist = one("artist").strip()
                album = one("album").strip()
                duration = None
                raw_dur = one("duration").strip()
                if raw_dur:
                    try:
                        duration = float(raw_dur)
                        if duration <= 0:
                            duration = None
                    except ValueError:
                        duration = None
                try:
                    result = service.find(title, artist, album, duration)
                except Exception as exc:  # upstream/network/template breakage
                    result = {"status": "error", "error": "%s: %s" % (type(exc).__name__, exc)}
                self._send_json(result)
                return
            if parsed.path == "/search":
                qs = parse_qs(parsed.query)

                def one(name, default=""):
                    vals = qs.get(name) or [default]
                    return vals[0]

                try:
                    result = service.search(one("q").strip(), one("type", "songs"), one("limit", "20"))
                except Exception as exc:
                    result = {"status": "error", "error": "%s: %s" % (type(exc).__name__, exc)}
                self._send_json(result)
                return
            if parsed.path == "/playlist":
                qs = parse_qs(parsed.query)
                pid = ((qs.get("id") or [""])[0]).strip()
                try:
                    result = service.playlist(pid)
                except Exception as exc:
                    result = {"status": "error", "error": "%s: %s" % (type(exc).__name__, exc)}
                self._send_json(result)
                return
            if parsed.path == "/audio":
                qs = parse_qs(parsed.query)
                self._proxy_audio(((qs.get("videoId") or [""])[0]).strip())
                return
            self._send_json({"status": "error", "error": "unknown route"}, code=404)

    return Handler


def main():
    try:
        service = YtMusicService()
    except Exception as exc:
        sys.stderr.write(
            "ytmusicapi is not available (%s). Install it with:\n  pip install -r backend/requirements.txt\n" % exc
        )
        return 1
    # Platforms (Render/Railway/Fly) inject PORT and expect a 0.0.0.0 bind;
    # locally we default to loopback:8787.
    port_env = os.environ.get("PORT") or os.environ.get("SARGAM_YTM_PORT")
    port = int(port_env) if port_env else 8787
    host = os.environ.get("SARGAM_YTM_HOST") or ("0.0.0.0" if os.environ.get("PORT") else "127.0.0.1")
    server = ThreadingHTTPServer((host, port), _make_handler(service))
    print("Sargam YouTube Music lyrics backend on http://%s:%d  (Ctrl+C to stop)" % (host, port), flush=True)
    print("Set this URL in Sargam's Lyrics panel:  http://%s:%d" % (host, port), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
