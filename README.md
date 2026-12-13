# Lumen Deep — a cartographer's maze

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/renprayoga/best-maze-game-20261212-1200/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/renprayoga/best-maze-game-20261212-1200/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

A complete maze game, played offline in a desktop browser from static
files. Built for the make.fun bounty
[Make the best maze game](https://make.fun/bounty/best-maze-game-20261212-1200).

## The descent

You are the mapmaker of a drowned, glowing cave. Three depths, each a
fresh braided maze. Your lantern charts the map as you walk — the
cartographer's map on the right fills in where you have been. Recover
the **3 lumen shards** that seal each depth's portal, gather gems if
you dare, and climb out. The run is **timed** and **every step is
counted**; finish all three depths for a grade from D to S.

## How to play

- **WASD / arrow keys** — walk the cave.
- **Mouse** — hover previews a route, click a tile to chart a course
  there (shortest-path walk).
- **Compass** — points to the nearest shard, then to the open portal,
  with the shortest-way step count.
- **P** pause · **R** re-chart the depth · **M** mute.

## Run it

Open `game/index.html` in a desktop browser, or serve it:

```sh
node serve.ts   # http://localhost:8080
```

No build step, no network requests, no assets: art is drawn on canvas,
sound is synthesized with WebAudio, mazes are generated per run
(recursive backtracker + braiding, BFS for paths and placement).

## Hand-in

`main.ts` (Node 22) copies `game/` and `screenshots/` to the output
directory and writes `dossier.json` with the vendored
`vendor/makefun-game.ts`. Screenshots are real renders of the game,
staged through its own `?shot=` autopilot (see `shots.json`).
