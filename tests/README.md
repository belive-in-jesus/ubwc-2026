# UBWC test fixtures

This folder contains a **test-only runner**, not championship results.

It uses four public Lichess tournaments as temporary input:
- https://lichess.org/tournament/0WhJt0EZ
- https://lichess.org/tournament/WpHmULYT
- https://lichess.org/tournament/086csWSG
- https://lichess.org/tournament/aGYNkhu8

Run from the repository root with Node.js 18 or newer:

```bash
node tests/lichess-fixtures.test.mjs
```

The runner fetches Lichess team standings and player results, converts them to the
Standing Engine's battle format, and imports them **only into an in-memory test
instance**. It does not write to `data/results.json`, does not change the public
standings, and is not loaded by any public website page.

All four sample events are temporarily treated as parts of one test stage so that
the engine can be exercised with different team populations. This is not a proposed
UBWC tournament format or a real championship ranking.
