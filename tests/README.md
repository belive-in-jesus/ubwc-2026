# UBWC standings tests

These are test-only checks. They do not provide real championship results.

## 1. Schedule integrity check

Run:

```bash
node tests/schedule-integrity.test.mjs
```

This checks the seven stage days, 21 unique Battle IDs, matching Lichess URLs, qualifier settings and chronological stage order. It does not make live requests to Lichess.

## 2. Deterministic engine checks

Run:

```bash
node tests/engine-unit.test.mjs
```

This checks battle validation, provisional rankings while result imports are incomplete, missing-Battle penalties once all stage results are imported, qualification cutoffs, exclusion of first-qualifier teams from the second qualifier, team-score tie ordering, case-insensitive player-account aggregation, team switching, and rejection of duplicate accounts / invalid placements using controlled sample data.

## 3. Engine rule checks

```bash
node tests/engine-rules.test.mjs
```

Checks that teams listed without players count as having missed a Qualifier Battle, that knockout stages keep such rows with zero score, and that organizer tie decisions are applied only when they are valid.

## 4. Elimination and synchronizer checks

```bash
node tests/elimination.test.mjs
node tests/sync-workflow.test.mjs
```

`elimination.test.mjs` checks the qualification and knockout selection logic, including fingerprint-locked tie decisions. `sync-workflow.test.mjs` runs the real `scripts/sync-eliminations.mjs` in a temporary copy of the project against a local mock of the Lichess API, through the full sequence Qualifier 1 → Qualifier 2 → 20 → 15 → 10 and one further scheduled run. It also checks that a 404 response is not retried. No request reaches lichess.org.

## 5. Live Lichess fixture checks

The live runner uses these four public tournaments as temporary input:
- https://lichess.org/tournament/0WhJt0EZ
- https://lichess.org/tournament/WpHmULYT
- https://lichess.org/tournament/086csWSG
- https://lichess.org/tournament/aGYNkhu8

Run:

```bash
node tests/lichess-fixtures.test.mjs
```

It fetches Lichess team standings and player results, converts them to the Standing Engine's battle format, and imports them **only into an in-memory test instance**. It does not write to `data/results.json`, does not change public standings, and is not loaded by any public website page.

All four sample events are temporarily treated as parts of one in-memory test stage. This is only a test arrangement, not a proposed UBWC tournament format or real championship ranking.

## 6. Missing Battle rule

For the two Qualifiers, teams can still be ranked if they play only one, two, or all three Battles. Until all three result files are imported, the displayed outlook remains provisional and uses the average of recorded placements. Once all three are imported:
- A missed Battle contributes 0 official Lichess team score.
- For the adjusted placement average, a missed Battle is assigned one place below the last officially ranked team in that Battle.
- The qualification ranking uses the adjusted average, then total official team score.

The penalty does not automatically disqualify a team; it only prevents skipped Battles from improving its ranking.

## GitHub Actions

The workflow `.github/workflows/ubwc-fixture-tests.yml` runs all checks on pushes that change the engine, schedule, or test files, and can also be started manually from the repository's Actions tab.
