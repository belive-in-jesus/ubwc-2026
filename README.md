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

## Automation overview

The workflow **UBWC automation** (`.github/workflows/ubwc-elimination.yml`, loop in `scripts/run-automation.sh`) performs the whole daily closeout without manual steps.

**Live watch:** GitHub starts scheduled workflows only a few times per day, regardless of the `*/5` cron. Therefore, inside the event window (one day before `eventStart` until one day after `eventEnd` in `data/tournaments.json`), one run keeps polling every three minutes for about 5.5 hours and then re-dispatches itself, so there is no gap. Outside the window, or once all 21 Battles are imported, each run performs a single cycle. Each cycle first pulls the latest repository state, so organizer commits made during a run are picked up.

Each cycle:

1. **Result import** (`scripts/import-results.mjs`): every scheduled Battle that is not yet in `data/results.json` is checked on Lichess. As soon as Lichess reports it finished, the official team standings and player results are imported, validated with the standings engine and committed. Already imported Battles are never overwritten automatically. Player rows without an unambiguous team match keep their individual score with a blank team label and are listed as a warning in the run summary.
2. **Public status** (`deriveConfig` in `scripts/results-import-lib.mjs`): after the first import, `standingsVisible`, `resultsVisible` and `playersPublished` are switched on and the event status changes to `live`; after the last Final Battle it changes to `completed`. Other `config.json` fields are not touched.
3. **Approvals and eliminations** (`scripts/sync-eliminations.mjs`): qualifier approvals are granted automatically when the result is unambiguous (see below); quarterfinal and semifinal eliminations follow automatically as before.
4. **Alerts**: whenever a run stops, an issue labelled `ubwc-automation-alert` is opened (or commented once per new reason). It is closed automatically after the next successful run.

The browser importer in `organizer.html` remains available as a manual fallback.

### Automatic qualifier approval

The approvals for **Qualifier 1** (top 10) and the **combined Qualifier pool** (top 20) are written automatically, with `approvedBy: "automatic (unambiguous result)"`, only if all of the following hold:

- all three Battles of the stage are imported and confirmed finished by Lichess,
- the imported team results are identical to the current official Lichess team standings,
- every ranked team belongs to the eligible roster,
- there is no tie at the qualification boundary and exactly 10 (respectively 20 unique) teams qualify.

If any condition fails, nothing is approved and nothing is changed on Lichess; the alert issue explains why. The automatic approval can be switched off per gate in `data/elimination.json`:

```json
"autoApprove": { "qualifier1": false, "qualifiers": false }
```

With a gate switched off, the previous manual process (preview → copy approval record) applies unchanged.

### Qualifier scoring

For both qualifiers, a team may participate in one, two or all three Battles.

- Before all three result files are imported, the displayed ranking is provisional and does not apply missing-Battle penalties.
- Once all three results are imported, a missed Battle contributes zero team score.
- For the adjusted placement average, a missed Battle is assigned one place below the last officially ranked team in that Battle.
- Qualification is ranked by adjusted average placement, then total official team score.
- Missing a Battle does not automatically disqualify a team.

### Quarterfinals and semifinals scoring

- Quarterfinals and Semifinals are ranked by the sum of official Lichess team scores across the three Battles in the stage.
- Battle placements are displayed for reference only; they are not an additional ranking criterion or tiebreak.
- A missed Battle contributes zero team score.
- A tie at the qualification boundary is held for manual organizer review; the engine does not decide the tied places automatically.

### Final scoring

The Team Champion is decided by the combined official Lichess team score across all nine Final Battles. A missed Final Battle contributes zero team score. If teams tie for the highest total, they share first place in the provisional ranking and the result requires manual organizer review.

The Individual Champion is decided by each player's combined official Lichess score across all imported official UBWC Battles, grouped by the normalized Lichess account. Equal personal totals share the same competition rank; a tie for first requires manual organizer review.


## Team elimination and pre-joining

The pre-join roster is managed in stages. All 21 existing Battles receive one shared master list before the event, so players can pre-join later rounds early. The list is then reduced only at the agreed qualification checkpoints.

### Initial master roster

- The source of truth is **1st UBWC Qualifier — Part 1** (`rxkv3IfU`). Its complete configured team list is authoritative; late additions are adopted automatically (see *Late registrations*).
- The two placeholder entries on the other 20 Battles are replaced by this complete source list. **No team is subtracted from Part 1**, even if a placeholder ID happens to appear there.
- The initial roster is approved in `data/elimination.json` as `sourceMode: "full-source-roster"`. The first scheduled or push-triggered apply run reads the live Part 1 team IDs, checks all 21 existing Battles, and synchronizes the exact same list to them.
- The read-only **master-roster-preview** mode remains available for an audit. It reports the source list and current differences but does not modify Lichess.
- The initial synchronization preserves each Battle's current `nbLeaders`, verifies every updated list against Lichess, and records the previous placeholder lists in the elimination audit log. No tournament is created or replaced.

### Late registrations (automatic)

Until **1st UBWC Qualifier — Part 1** (`rxkv3IfU`) is less than ten minutes from its start, every automation cycle compares its Lichess team list with the master roster:

- Teams **added** to Part 1 are added to the master roster and synchronized to all 21 Battles (recorded in `masterRoster.lateAdditions` and the audit log). To register a late team, the organizer only adds it to Part 1 on Lichess.
- Teams are never **removed** automatically. If a master-roster team is missing from Part 1, or another Battle contains a team that is not in Part 1, the automation stops and opens an alert issue.
- After Part 1 has started (or is within ten minutes of starting), the roster is frozen.
- Switch off with `"autoSyncLateRegistrations": false` in `data/elimination.json`.

### Qualifier 1 → Qualifier 2

After all three first-qualifier results are imported and the Battles are confirmed finished:

- By default the approval is written automatically when the result is unambiguous (see *Automatic qualifier approval*).
- Manual path (if `autoApprove.qualifier1` is `false`): run **qualifier1-preview**, review the ten qualifying teams, copy the generated approval record into `data/elimination.json` under `qualifier1`, set the organizer name and timestamp, and commit it.
- The scheduled workflow then removes those ten teams from **only the three Battles of Qualifier 2**. The remaining eligible master-list teams can still pre-join Qualifier 2. First-qualifier teams remain on all later Battles until the second qualifier has finished.

### Both Qualifiers → Knockout stages

After all three Battles of the second qualifier are imported and confirmed finished:

- By default the approval is written automatically when the result is unambiguous.
- Manual path (if `autoApprove.qualifiers` is `false`): run **qualifier-preview**, review the combined 20-team pool (top 10 from each qualifier), copy the generated approval record into `data/elimination.json` under `qualifiers`, enter the organizer name and timestamp, and commit it.
- The workflow synchronizes those 20 teams to all Quarterfinal, Semifinal and Final Battles.

### Knockout eliminations

- Quarterfinals advance 15 of 20 teams to all Semifinal and Final Battles.
- Semifinals advance 10 of 15 teams to all nine Final Battles.
- Both stages use the combined official team score across all three Battles. A tie at the qualification boundary, incomplete results, unexpected roster, changed result fingerprint or started target tournament stops the operation for manual review.
- Successful transitions remove eliminated teams from every future Battle, not just the next stage. Lichess removes pre-joined players who selected a team that is no longer eligible. Players can then rejoin with a remaining team.

The workflow runs on its schedule, after relevant commits to `main`, and continuously during the event window (see *Live watch*). It is not a second-accurate trigger. Each roster batch first checks every target Battle and starts only when all targets are more than ten minutes from their scheduled start. The synchronizer stops rather than risk updating a Battle that is about to begin. Subsequent result-driven changes are applied only after their approval gates (automatic for unambiguous qualifier results, manual otherwise).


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

Run the end-to-end automation test (local mock of the Lichess API; plays the whole event from Qualifier 1 to the Finals, including tie and disabled-approval cases):

```bash
node tests/automation-e2e.test.mjs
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
