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


## Team elimination and pre-joining

The elimination workflow is result-driven and deliberately disabled until the organizers manually approve the final results of both Qualifiers.

- `data/elimination.json` starts with `qualifiers.approved: false`. Nothing changes on Lichess while this gate is closed.
- After all six Qualifier Battles are imported and final, run the GitHub Action **UBWC automatic team eliminations** with mode `qualifier-preview`.
- Review both top-10 lists. Copy the generated approval object into `data/elimination.json`, replacing the initial `qualifiers` object. Set the real organizer name and approval timestamp. Commit the change.
- The automatic workflow verifies the approval against the current Team Championship results and checks all six Qualifier Battles against the public Lichess team standings before adding the 20 approved teams to every future Battle.
- After Quarterfinals Part 3 and Semifinals Part 3 finish, the workflow waits for all three stage results, confirms that imported team placements and scores exactly match Lichess, and applies the configured team advancement rule.
- Quarterfinals and Semifinals advance by the combined official team score across the three Battles. A tie at the qualification boundary, incomplete result set, unexpected team roster, changed result fingerprint, or started target tournament stops the operation for manual review.
- Successful transitions remove eliminated teams from every future Battle, not just the next stage. Lichess removes pre-joined players who selected a team that is no longer in the Battle. Players may then rejoin with an eligible team.
- The workflow checks every five minutes and also runs after relevant result or configuration commits. GitHub scheduled workflows can be delayed; the workflow is not a second-accurate trigger.
- Use `dry-run` before any live operation. The manual `apply` option is intentionally explicit; scheduled and relevant push runs apply only after all safety gates pass.

### Existing Battles only — no tournament creation

The elimination synchronizer is deliberately limited to the 21 Lichess tournament IDs already listed in `data/tournaments.json`. It never calls a tournament-creation endpoint and never generates replacement IDs. The only write operation is the Team Battle update endpoint for one of those existing IDs; it changes the configured eligible team list and preserves the existing `nbLeaders` value. Tournament IDs, start times, duration, and other tournament settings are not recreated or changed.

Before enabling the actual result-driven workflow, organizers can run **UBWC automatic team eliminations → Run workflow → existing-preflight**. This read-only check inspects all 21 already-created Team Battles on Lichess and prints their current team counts and `nbLeaders` values. It sends no write request. If one ID is missing, is not a Team Battle, has already started, or does not expose a safe `nbLeaders` value, the preflight stops.

### Lichess configuration

Set the repository secret `LICHESS_TOKEN` to an OAuth token with the `tournament:write` scope. The token is used only by GitHub Actions and must never be placed in website files.

The synchronizer preserves each target tournament's `nbLeaders` value. It first reads that value from the Lichess tournament response. If Lichess does not expose it there, set `format.teamBattleNbLeaders` in `data/tournaments.json` or provide `nbLeaders` on each affected Battle entry. The current value is intentionally unset rather than guessed. If it cannot be verified, the synchronizer stops before changing any tournament.

The initial qualifier approval is a manual gate. The generated approval record includes the exact 20 team IDs and a SHA-256 fingerprint of the final Qualifier team results. Any later change to those source results invalidates the approval and requires a new review.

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
