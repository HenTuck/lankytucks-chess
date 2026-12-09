"""Pull LankyTucks's new 10 min games from chess.com, analyse them with Stockfish, and rebuild the site's data files.

Run by .github/workflows/update.yml every hour. Safe to run by hand: `python scripts/update.py`.
Needs: pip install chess, and a Stockfish binary (apt install stockfish, or set STOCKFISH=/path/to/stockfish).
"""
import datetime
import json
import math
import os
import re
import shutil
import sys
import time
import urllib.request

USER = "lankytucks"
ERA = 1794598348  # 13 Nov 2026, the 357 rating low: the site counts everything from here
ERA_MONTH = (2026, 11)
DEPTH = int(os.environ.get("DEPTH", "15"))
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GAMES_TXT = os.path.join(ROOT, "data", "games.txt")
GAMES_JS = os.path.join(ROOT, "site", "games.js")
ANALYSIS = os.path.join(ROOT, "site", "analysis.json")
UA = "lankytucks-chess-site/1.0 (personal stats page; GitHub Actions)"
DRAWS = {"agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"}


def get(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception as e:  # chess.com occasionally answers 429 or 5xx: wait and retry
            if i == tries - 1:
                raise
            print(f"retrying {url}: {e}", flush=True)
            time.sleep(5 * (i + 1))


def js_round(x):
    return math.floor(x + 0.5)


def clean(s):
    return re.sub(r"[|\n]", "", str(s))


def api_to_line(g):
    """Same format as apiToLine() in site/app.js: one game per line, fields joined with |."""
    if not g or g.get("rules") != "chess" or g.get("time_control") != "600" or not g.get("pgn"):
        return None
    w = (g["white"].get("username") or "").lower() == USER
    b = (g["black"].get("username") or "").lower() == USER
    if not w and not b:
        return None
    side = "w" if w else "b"
    mine, opp = (g["white"], g["black"]) if w else (g["black"], g["white"])
    r = "W" if mine["result"] == "win" else "D" if mine["result"] in DRAWS else "L"
    body = " ".join(re.split(r"\n\n", g["pgn"])[1:])
    k = [js_round(int(h) * 3600 + int(m) * 60 + float(s)) for h, m, s in re.findall(r"\[%clk (\d+):(\d+):(\d+(?:\.\d+)?)\]", body)]
    spent = [max(0, (600 if i < 2 else k[i - 2]) - v) for i, v in enumerate(k)]
    text = re.sub(r"\{[^}]*\}", " ", body)
    text = re.sub(r"\d+\.(\.\.)?", " ", text)
    text = re.sub(r"(1-0|0-1|1/2-1/2|\*)\s*$", "", text).strip()
    moves = [t for t in re.split(r"\s+", text) if t]
    eco = (re.search(r'\[ECOUrl "[^"]*/openings/([^"]+)"\]', g["pgn"]) or [None, ""])[1]
    acc = ""
    if g.get("accuracies"):
        a = g["accuracies"]
        acc = ",".join(f"{float(x):.1f}" for x in (a["white" if w else "black"], a["black" if w else "white"]))
    return "|".join([
        str(g["url"]).split("/")[-1], str(g["end_time"]), side, r, opp["result"] if r == "W" else mine["result"],
        str(mine["rating"]), str(opp["rating"]), clean(opp["username"]), "1" if g.get("rated") else "0",
        acc, clean(eco), " ".join(moves), ",".join(map(str, spent)),
    ])


def score(s):
    s = s.white()
    return f"M{s.mate()}" if s.is_mate() else s.score()


def analyse(engine, sans):
    """One record per position: [eval (white's view), best move, 2nd eval, 2nd move, best line]."""
    import chess
    import chess.engine
    board, out = chess.Board(), []
    for i in range(len(sans) + 1):
        if board.is_game_over():
            out.append(["M-0" if board.turn == chess.WHITE else "M+0"] if board.is_checkmate() else [0])
        else:
            infos = engine.analyse(board, chess.engine.Limit(depth=DEPTH), multipv=2)
            a = infos[0]
            rec = [score(a["score"]), a["pv"][0].uci()]
            rec += [score(infos[1]["score"]), infos[1]["pv"][0].uci()] if len(infos) > 1 and infos[1].get("pv") else [None, None]
            rec.append(" ".join(m.uci() for m in a["pv"][:6]))
            out.append(rec)
        if i < len(sans):
            board.push_san(sans[i])
    return out


def main():
    lines = [l for l in open(GAMES_TXT).read().split("\n") if l.strip()] if os.path.exists(GAMES_TXT) else []
    have = {l.split("|")[0] for l in lines}

    archives = get(f"https://api.chess.com/pub/player/{USER}/games/archives")["archives"]
    months = [u for u in archives if (int(u.rstrip("/").split("/")[-2]), int(u.rstrip("/").split("/")[-1])) >= ERA_MONTH]
    if lines:  # after the first run, only the latest two months can hold new games
        months = months[-2:]
    new = []
    for u in months:
        for g in get(u).get("games", []):
            line = api_to_line(g)
            if line and int(line.split("|")[1]) >= ERA and line.split("|")[0] not in have:
                have.add(line.split("|")[0])
                new.append(line)
        time.sleep(1)
    lines = sorted(lines + new, key=lambda l: int(l.split("|")[1]))
    print(f"{len(new)} new 10 min game(s); {len(lines)} in total since the low", flush=True)

    an = json.load(open(ANALYSIS)) if os.path.exists(ANALYSIS) else {}
    todo = [l for l in lines if l.split("|")[0] not in an]
    if todo:
        import chess.engine
        path = os.environ.get("STOCKFISH") or shutil.which("stockfish") or "/usr/games/stockfish"
        engine = chess.engine.SimpleEngine.popen_uci(path)
        engine.configure({"Threads": max(1, os.cpu_count() or 1), "Hash": 256})
        try:
            for l in todo:
                f = l.split("|")
                an[f[0]] = analyse(engine, f[11].split(" ") if f[11] else [])
                print(f"analysed {f[0]} vs {f[7]} ({len(an[f[0]])} positions)", flush=True)
        finally:
            engine.quit()

    if not new and not todo and os.path.exists(GAMES_JS):
        print("nothing new", flush=True)
        return 0
    keep = {l.split("|")[0] for l in lines}
    an = {k: v for k, v in an.items() if k in keep}
    os.makedirs(os.path.dirname(GAMES_TXT), exist_ok=True)
    open(GAMES_TXT, "w").write("\n".join(lines) + "\n")
    json.dump(an, open(ANALYSIS, "w"), separators=(",", ":"))
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    open(GAMES_JS, "w").write("window.GAMES_RAW = " + json.dumps(lines) + ";\nwindow.GAMES_UPDATED = " + json.dumps(stamp) + ";\n")
    with open(os.environ.get("GITHUB_OUTPUT", os.devnull), "a") as fh:
        fh.write(f"new={len(new)}\n")


if __name__ == "__main__":
    sys.exit(main())
