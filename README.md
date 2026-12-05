# UBWC 2026 — Website V4

Official website for the **UltraBullet World Championship 2026/27**.

## Championship concept

**One Championship. Two Titles.**

- **Individual Championship:** each player's official Lichess points earned in the UBWC Battles they play are added to their personal total. A player uses the same Lichess account so their results can be combined.
- **Team Championship:** teams compete through two qualifiers, quarterfinals, semifinals and a three-day final.
- The same Lichess Team Battles count for both titles. Each Battle requires a player to select one eligible participating team. Players may represent different teams in different Battles.
- There is no separate Individual Competitors team.

## Main pages

- `index.html` — shared 2-in-1 landing page
- `players.html` — Individual Championship information and player ranking
- `teams.html` — Team Championship information for teams and team leaders
- `rules.html` — official rules and scoring format
- `schedule.html` — all scheduled Lichess Battles
- `standings.html` — team rankings and qualification outlook

## Schedule and data

The official schedule and Lichess tournament IDs are stored in:

`data/tournaments.json`

The site loads the configuration and published schedule dynamically. The event timezone is Europe/Berlin.

## Results and standings

Canonical result input:

`data/results.json`

The standings engine is:

`js/engine.js`

Manual import and organizer controls are kept separate from public result views. Test fixtures never write to production result data.

### Qualifier scoring

For both qualifiers, a team may participate in one, two or all three Battles.

- Before all three result files are imported, the displayed ranking is provisional and does not apply missing-Battle penalties.
- Once all three results are imported, a missed Battle contributes zero team score.
- For the adjusted placement average, a missed Battle is assigned one place below the last officially ranked team in that Battle.
- Qualification is ranked by adjusted average placement, then total official team score.
- Missing a Battle does not automatically disqualify a team.

### Final scoring

The Team Champion is decided by the combined official Lichess team score across all nine Final Battles.

The Individual Champion is decided by each player's combined official Lichess score across all imported official UBWC Battles.

## Tests

Run deterministic engine checks:

```bash
node tests/engine-unit.test.mjs
```

Run the isolated live Lichess fixture checks:

```bash
node tests/lichess-fixtures.test.mjs
```

Live fixtures are temporary test data only and are never published as UBWC results.

## GitHub Pages

The repository is configured for GitHub Pages. Keep `index.html` in the repository root and preserve the relative `css/`, `js/` and `data/` folders.

## Credits

Website made via Vibecoding.
