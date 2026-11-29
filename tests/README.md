# UBWC standings tests

These are test-only checks. They do not provide real championship results.

## 1. Deterministic engine checks

Run:

```bash
node tests/engine-unit.test.mjs
```

This checks validation, average-placement standings, team-score tie ordering,
qualification cutoffs including teams with only 1 or 2 played Battles, case-insensitive player-account aggregation, team switching,
and rejection of duplicate accounts / invalid placements using controlled sample
data.

## 2. Live Lichess fixture checks

The live runner uses these four public tournaments as temporary input:
- https://lichess.org/tournament/0WhJt0EZ
- https://lichess.org/tournament/WpHmULYT
- https://lichess.org/tournament/086csWSG
- https://lichess.org/tournament/aGYNkhu8

Run:

```bash
node tests/lichess-fixtures.test.mjs
```

It fetches Lichess team standings and player results, converts them to the
Standing Engine's battle format, and imports them **only into an in-memory test
instance**. It does not write to `data/results.json`, does not change public
standings, and is not loaded by any public website page.

All four sample events are temporarily treated as parts of one test stage so that
the engine can be exercised with different team populations. This is only a
test arrangement, not a proposed UBWC tournament format or real championship
ranking.

## GitHub Actions

The workflow `.github/workflows/ubwc-fixture-tests.yml` runs both checks on pushes
that change the engine, schedule, or test files, and can also be started manually
from the repository's Actions tab.
