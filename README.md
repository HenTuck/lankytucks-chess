# LankyTucks · 10 min

**Live site: https://hentuck.github.io/lankytucks-chess/**

A personal chess training site for my 10-minute games on chess.com:

- **Review**: every game analysed by Stockfish, with move-quality badges, accuracy, an evaluation bar and graph, best-move arrows, plain-English explanations, "practise my mistakes", and free analysis of your own lines (Stockfish.js runs in the browser).
- **Puzzles**: every position where you blundered or missed a win becomes a puzzle. Solve it first time and it comes back in 3, 7, 16, 35 then 80 days; miss it and it comes back tomorrow. Ten new ones a day. Progress is saved in your browser, and syncs across devices through the `progress` branch once you add a GitHub token (fine-grained, this repo only, Contents read and write) under "Sync across devices".
- **Openings**: finds where I left my London System plan in recent games and drills the right move on a board.
- **Progress**: rating, accuracy, clock and habit stats, all counted from my 357 low on 13 Nov 2026.

## How it updates

`.github/workflows/update.yml` runs every hour. It pulls new 10 min games from the chess.com public API,
analyses them with Stockfish (`scripts/update.py`), commits `data/games.txt`, `site/games.js` and
`site/analysis.json`, and deploys `site/` to GitHub Pages. To update straight away: **Actions → Update games and deploy → Run workflow**.

The page itself also checks chess.com when it opens, so a game you just finished appears immediately; its full engine review arrives with the next hourly run.

## Setup (once)

**Settings → Pages → Build and deployment → Source: GitHub Actions.** Then run the workflow once.

## Credits

Board: [chessground](https://github.com/lichess-org/chessground) (GPL-3.0). Move logic: [chess.js](https://github.com/jhlywa/chess.js).
Engine: [Stockfish](https://stockfishchess.org) and [Stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL-3.0, see `site/sf/COPYING.txt`).
Game data: chess.com Published-Data API.
