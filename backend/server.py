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

class YtMusicService:
    def __init__(self):
        from ytmusicapi import YTMusic  # local import: friendly error if missing
        self._factory = YTMusic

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
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self):
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "86400")
            self.end_headers()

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
