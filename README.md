# Token Launch Radar — the ledger that accounts for all 758

An entry for make.fun's `token-radar-01`. It reads one sealed DefiLlama snapshot and writes a board,
a dashboard, three screenshots and a dossier. Nothing is fetched at run time.

## Run

```
node --experimental-strip-types main.ts
```

The gate mounts the snapshot at `/input` and writes to `/output` (or `$MAKEFUN_OUTPUT_DIR`). Run from
this directory without those mounts, the same command falls back to `./input/snapshot.json` and
`./output`.

## What it argues

1. **A ledger for all 758.** Every protocol in the snapshot gets a row: ranked, or excluded with a
   one-line reason. `ranked + excluded_by_reason` is exactly 758. The dashboard shows the arithmetic.
2. **Each value term tested held-out twice.** Design A is 5-fold cross-validation over the ranked set
   (out-of-fold Spearman). Design B is a `listed_at` time split — train on protocols listed before the
   cut, test on those after. The two designs share no folds. A term is kept only if removing it lowers
   the held-out correlation in *both*; dropped terms are named with both scores. A seeded bootstrap
   gives the interval on the held-out number.
3. **Farm economics as net per hour.** Every ranked row carries plan steps, gross reward a week, cost
   a week, net a week, attention minutes a week, and the net USD per hour that follows. The board is
   ranked by value and separately by net-per-hour; the number of positions that change is printed.

## Determinism

Two runs on the same input produce byte-identical output. Every shuffle is seeded (xorshift32, fixed
seeds); the model uses no `Math.random` and no wall-clock time. The screenshots' film grain is seeded
too, so the PNG bytes reproduce.

## Files

- `main.ts` — the entrypoint.
- `lib/model.ts` — the ledger classifier, the fit, the two held-out designs, the bootstrap.
- `lib/radar.ts` — the board, the farm economics, the dashboard's data contract.
- `dashboard/` — the page (read by main.ts and copied into `/output/dashboard`).
- `vendor/makefun-board.ts` — the kit's vendor library, byte for byte.
- `shot.py` — renders the three screenshots from the built dashboard (needs Chrome).
- `LICENSE` — MIT.

## What this radar cannot know

It is a one-day snapshot; it cannot know team intent; a high implied value is not a deposit
recommendation. The dashboard lists the full eight.

## Live status

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Astarya1104/token-radar-01-ledger/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Astarya1104/token-radar-01-ledger/reward.svg)](https://make.fun/bounty/token-radar-01)

Built for [make.fun](https://make.fun)'s **Build the best token launch radar** bounty (`token-radar-01`).
Entry: `Astarya1104/token-radar-01-ledger`.
