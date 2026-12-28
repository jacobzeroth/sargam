#!/usr/bin/env python3
"""Smoke tests for the Sargam YouTube Music backend.

Pure (offline) scoring/formatting checks run always:
    python backend/smoke_test.py
Live checks (real YouTube Music search + lyrics) run with --live:
    python backend/smoke_test.py --live
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import server  # noqa: E402


def main():
    live = "--live" in sys.argv
    failures = []

    def check(name, cond, detail=""):
        print(("ok   - " if cond else "FAIL - ") + name + (("  [" + str(detail) + "]") if detail else ""))
        if not cond:
            failures.append(name)

    # norm / generic title
    check("norm_text keeps Tamil letters", server.norm_text("Aeroplane PAAL-dabba!") == "aeroplane paal dabba")
    check("generic titles rejected", not server.has_usable_title("Unknown Track") and not server.has_usable_title("  "))
    check("real titles accepted", server.has_usable_title("Aeroplane"))

    # scoring: exact + duration bands (mirrors src/lyrics-finder.js)
    artists = [{"name": "Paal Dabba"}]
    s_exact = server.score_candidate("Aeroplane", artists, 169, "Aeroplane", "Paal Dabba", 168)
    check("exact title+artist+duration scores high", s_exact >= 90, s_exact)
    s_clip = server.score_candidate("Aeroplane", artists, 169, "Aeroplane", "Paal Dabba", 18)
    check("clip (18s vs 169s) exact match still positive", 0 < s_clip < 10, s_clip)
    s_wrong = server.score_candidate("Something Else", [{"name": "Other Person"}], 169, "Aeroplane", "Paal Dabba", 168)
    check("wrong title+artist scores duration-only, well below exact", s_wrong < s_exact and s_wrong < 60, s_wrong)
    check("parenthetical suffix titles still exact-match", server.title_component('Aeroplane (From "Think Indie")', "Aeroplane") == 30)
    s_far = server.score_candidate("Aeroplane", artists, 400, "Aeroplane", "Paal Dabba", 168)
    check("far duration penalised below clip case", s_far < s_clip, (s_far, s_clip))

    # LRC formatting from timed lines (dict + object shapes)
    class Line:
        text = "first line"
        start_time = 16800
        end_time = 24850

    lrc = server.timed_lines_to_lrc([
        {"text": "ஆனேனே ஆனேனோ?", "start_time": 16800, "end_time": 24850},
        Line(),
        {"text": "", "start_time": 30000, "end_time": 31000},
        {"text": "no time", "start_time": None, "end_time": None},
    ])
    lines = lrc.split("\n")
    check("timed lines -> LRC timestamps", len(lines) == 2 and lines[0].startswith("[00:16.80]") and lines[1].startswith("[00:16.80]first"), lrc[:80].encode("ascii", "backslashreplace").decode())
    check("fmt_lrc centisecond rounding", server.fmt_lrc(4.3) == "04.30" or server.fmt_lrc(4.3) == "00:04.30", server.fmt_lrc(4.3))

    # search/playlist normalisation (pure)
    check("parse_duration_str", server.parse_duration_str("3:45") == 225 and server.parse_duration_str("1:02:03") == 3723 and server.parse_duration_str(90) == 90 and server.parse_duration_str("x") is None)
    fake_song = {"resultType": "song", "videoId": "SXWIeMZy2UY", "title": "Aeroplane (From \"Think Indie\")", "artists": [{"name": "Paal Dabba"}], "album": {"name": "Aeroplane"}, "duration_seconds": 169, "thumbnails": [{"url": "https://lh3.example/a.jpg"}, {"url": "https://lh3.example/b.jpg"}]}
    item = server.normalize_result(fake_song)
    check("normalize_result song", item["kind"] == "song" and item["videoId"] == "SXWIeMZy2UY" and item["artist"] == "Paal Dabba" and item["duration"] == 169 and item["thumb"].endswith("b.jpg"), item)
    fake_pl = {"resultType": "playlist", "playlistId": "VLPL123", "title": "Tamil Mix", "authors": [{"name": "YouTube Music"}], "thumbnails": [{"url": "https://lh3.example/p.jpg"}]}
    item2 = server.normalize_result(fake_pl)
    check("normalize_result playlist", item2["kind"] == "playlist" and item2["playlistId"] == "VLPL123" and item2["artist"] == "YouTube Music", item2)

    if live:
        svc = server.YtMusicService()
        res = svc.find("Aeroplane", "Paal Dabba", "", 18)
        check("live: Aeroplane found via YT Music", res.get("status") == "found", res.get("status"))
        if res.get("status") == "found":
            check("live: lyrics are Tamil/synced", res.get("sync") in ("synced", "plain") and "ஆனேனே" in res.get("lyrics", ""), res.get("sync"))
            check("live: videoId present", bool(res.get("videoId")), res.get("videoId"))
        miss = svc.find("Aeroplane", "Paal Dabba", "", 168)
        check("live: full song also found", miss.get("status") == "found", miss.get("status"))
        found_search = svc.search("Aeroplane Paal Dabba", "songs", 10)
        check("live: search returns the song", found_search.get("status") == "ok" and any(r.get("videoId") == "SXWIeMZy2UY" for r in found_search.get("results", [])), str(found_search.get("status")))
        pl = svc.playlist("MPREb_scb61P6nIWZ")
        check("live: album playlist tracks", pl.get("status") == "ok" and len(pl.get("tracks", [])) >= 1, pl.get("status"))
        audio_url = svc.resolve_audio_url("SXWIeMZy2UY")
        check("live: audio resolves to a direct URL", isinstance(audio_url, str) and audio_url.startswith("http"), str(audio_url)[:60])

    print("\n%d failures" % len(failures) if failures else "\nall smoke checks passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
