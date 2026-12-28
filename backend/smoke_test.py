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

    if live:
        svc = server.YtMusicService()
        res = svc.find("Aeroplane", "Paal Dabba", "", 18)
        check("live: Aeroplane found via YT Music", res.get("status") == "found", res.get("status"))
        if res.get("status") == "found":
            check("live: lyrics are Tamil/synced", res.get("sync") in ("synced", "plain") and "ஆனேனே" in res.get("lyrics", ""), res.get("sync"))
            check("live: videoId present", bool(res.get("videoId")), res.get("videoId"))
        miss = svc.find("Aeroplane", "Paal Dabba", "", 168)
        check("live: full song also found", miss.get("status") == "found", miss.get("status"))

    print("\n%d failures" % len(failures) if failures else "\nall smoke checks passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
