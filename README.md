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

The site loads the configuration and published schedule dynamically. Lichess tournament start times are stored in Europe/Berlin; the public website displays schedule and countdown times in UTC.

### Published daily timetable

- **1st Qualifier (25 December) and 2nd Qualifier (27 December):** keep their existing Lichess start times and 30-minute breaks. Their tournament start settings are not changed.
- **Separate Best Ultra League series:** 12:00–13:30 UTC on the five main-event days.
- **Quarterfinals (28 December), Semifinals (29 December) and all three Finals days (30 December–1 January):** Part 1 runs 13:40–15:10 UTC, Part 2 runs 15:20–16:50 UTC and Part 3 runs 17:00–18:30 UTC. There are 10-minute breaks between UBWC Battles.
- `timezone` in `data/tournaments.json` remains `Europe/Berlin` for the actual Lichess start-date conversion. The separate `displayTimezone` is `UTC`; public website times and countdowns are displayed in UTC. The `startTime` / `endTime` fields retain the German local times used to match the existing Lichess tournaments, while `displayStartTime` / `displayEndTime` contain the UTC display values.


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
- A team that Lichess lists in a Battle's team standings with score 0 but without any player counts as having missed that Battle. The organizer import marks such rows with `"participated": false`; the qualifier ranking then applies the missed-Battle rule instead of Lichess's arbitrary order among zero-score teams. Battle placements are otherwise taken exactly as ranked by Lichess.

### Quarterfinals and semifinals scoring

- Quarterfinals and Semifinals are ranked by the sum of official Lichess team scores across the three Battles in the stage.
- Battle placements are displayed for reference only; they are not an additional ranking criterion or tiebreak.
- A missed Battle contributes zero team score.
- A tie at the qualification boundary is held for manual organizer review; the engine does not decide the tied places automatically.

### Final scoring

The Team Champion is decided by the combined official Lichess team score across all nine Final Battles. A missed Final Battle contributes zero team score. If teams tie for the highest total, they share first place in the provisional ranking and the result requires manual organizer review.

The Individual Champion is decided by each player's combined official Lichess score across all imported official UBWC Battles, grouped by the normalized Lichess account. Equal personal totals share the same competition rank; a tie for first requires manual organizer review.


## Publishing results

- The organizer import accepts only Battles that Lichess reports as finished; live standings are never imported.
- `data/config.json` → `visibility.standingsVisible` controls the public team standings and `visibility.playersPublished` controls the public individual ranking. While a flag is `false`, the page shows the matching text from `messages`. **Set both to `true` when the first official results should go public.**

## Ties at a qualification boundary

The engine never decides a tie at the cutoff (Qualifiers, Quarterfinals, Semifinals). The automation stops for that stage until an organizer records the decision in `data/elimination.json`:

```json
"tieResolutions": {
  "quarterfinals": {
    "qualifiedTeamIds": ["…all 15 advancing team IDs…"],
    "approvedBy": "organizer Lichess username",
    "approvedAt": "2026-12-28T19:00:00Z",
    "resultsFingerprint": "…fingerprint printed in the safety-stop message or preview…"
  }
}
```

Valid stage keys are `qualifier-1`, `qualifier-2`, `quarterfinals` and `semifinals`. The decision must contain every clearly qualified team, may add only teams from the tie, and must list exactly the number of advancing teams. It is bound to the stage's results fingerprint; if results change later, the decision becomes invalid and the automation stops again. The public standings show the decision as soon as it is committed. Then continue with the normal approval steps below (for the Qualifiers, re-run the preview to get the approval record).

## Team elimination and pre-joining

The pre-join roster is managed in stages. All 21 existing Battles receive one shared master list before the event, so players can pre-join later rounds early. The list is then reduced only at the agreed qualification checkpoints.

### Initial master roster

- The source of truth is **1st UBWC Qualifier — Part 1** (`rxkv3IfU`). Its complete configured team list is authoritative (currently expected to contain 161 teams).
- The two placeholder entries on the other 20 Battles are replaced by this complete source list. **No team is subtracted from Part 1**, even if a placeholder ID happens to appear there.
- The initial roster is approved in `data/elimination.json` as `sourceMode: "full-source-roster"`. The first scheduled or push-triggered apply run reads the live Part 1 team IDs, checks all 21 existing Battles, and synchronizes the exact same list to them.
- The read-only **master-roster-preview** mode remains available for an audit. It reports the source list and current differences but does not modify Lichess.
- The initial synchronization preserves each Battle's current `nbLeaders`, verifies every updated list against Lichess, and records the previous placeholder lists in the elimination audit log. No tournament is created or replaced.

### Qualifier 1 → Qualifier 2

After all three first-qualifier results are imported and the Battles are confirmed finished:

- Run **qualifier1-preview** and review the ten qualifying teams.
- Copy the generated approval record into `data/elimination.json` under `qualifier1`, set the organizer name and timestamp, and commit it.
- The scheduled workflow then removes those ten teams from **only the three Battles of Qualifier 2**. The remaining eligible master-list teams can still pre-join Qualifier 2. First-qualifier teams remain on all later Battles until the second qualifier has finished.

### Both Qualifiers → Knockout stages

After all three Battles of the second qualifier are imported and confirmed finished:

- Run **qualifier-preview** and review the combined 20-team pool (top 10 from each qualifier).
- Copy the generated approval record into `data/elimination.json` under `qualifiers`, enter the organizer name and timestamp, and commit it.
- The workflow synchronizes those 20 teams to all Quarterfinal, Semifinal and Final Battles.

### Knockout eliminations

- Quarterfinals advance 15 of 20 teams to all Semifinal and Final Battles.
- Semifinals advance 10 of 15 teams to all nine Final Battles.
- Both stages use the combined official team score across all three Battles. A tie at the qualification boundary, incomplete results, unexpected roster, changed result fingerprint or started target tournament stops the operation for manual review.
- Successful transitions remove eliminated teams from every future Battle, not just the next stage. Lichess removes pre-joined players who selected a team that is no longer eligible. Players can then rejoin with a remaining team.

The workflow checks every five minutes and after relevant result or configuration commits. GitHub scheduled workflows can be delayed; this is not a second-accurate trigger. Each roster batch first checks every target Battle and starts only when all targets are more than ten minutes from their scheduled start. The synchronizer stops rather than risk updating a Battle that is about to begin. Subsequent result-driven changes are automatically applied only after their corresponding manual approval gates.


### Existing Battles only — no tournament creation

The elimination synchronizer is deliberately limited to the 21 Lichess tournament IDs already listed in `data/tournaments.json`. It never calls a tournament-creation endpoint and never generates replacement IDs. The only write operation is the Team Battle update endpoint for one of those existing IDs; it changes the configured eligible team list and preserves the existing `nbLeaders` value. Tournament IDs, start times, duration, and other tournament settings are not recreated or changed.

Before enabling the actual result-driven workflow, organizers can run **UBWC automatic team eliminations → Run workflow → existing-preflight**. This read-only check inspects all 21 already-created Team Battles on Lichess and prints their current team counts and `nbLeaders` values. It sends no write request. If one ID is missing, is not a Team Battle, has already started, or does not expose a safe `nbLeaders` value, the preflight stops.

### Lichess configuration

Set the repository secret `LICHESS_TOKEN` to an OAuth token with the `tournament:write` scope. The token is used only by GitHub Actions and must never be placed in website files.

The synchronizer reads each target tournament's existing `nbLeaders` value directly from its Lichess Team Battle configuration and rechecks it immediately before and after each update. If Lichess does not expose a valid value, the synchronizer stops before changing any tournament; it never guesses or substitutes a setting.

The initial qualifier approval is a manual gate. The generated approval record includes the exact 20 team IDs and a SHA-256 fingerprint of the final Qualifier team results. Any later change to those source results invalidates the approval and requires a new review.

## Tests

Run deterministic engine checks:

```bash
node tests/engine-unit.test.mjs
```

Run the rule checks for teams without players and for manual tie decisions:

```bash
node tests/engine-rules.test.mjs
```

Run the elimination safety checks and the end-to-end synchronizer run against a local mock of the Lichess API (no request reaches lichess.org):

```bash
node tests/elimination.test.mjs
node tests/sync-workflow.test.mjs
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
