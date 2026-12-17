/**
 * End-to-end test of the full UBWC automation against a local mock of the
 * Lichess API. No real Lichess request is made and no repository data file is
 * written: the scripts run in a temporary copy of the project.
 *
 * Flow: Q1 finishes -> import -> auto-approval -> Q2 rosters reduced
 *       Q2 finishes -> import -> auto-approval -> 20-team pool on all knockout Battles
 *       QF finishes -> 15 teams, SF finishes -> 10 teams, Finals finish -> completed
 * Plus safety cases: cutoff tie, disabled auto-approval, unfinished Battles.
 *
 * Run: node tests/automation-e2e.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { buildBattleFromLichess, deriveConfig, teamStandingRows, watchPlan } from "../scripts/results-import-lib.mjs";

const run = promisify(execFile);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ids = (prefix, start, end) =>
  Array.from({ length: end - start + 1 }, (_, i) => prefix + String(start + i).padStart(2, "0"));
const sorted = list => [...list].sort();

// ---------------------------------------------------------------- unit checks
assert.deepEqual(teamStandingRows({ id: "x", teams: [{ id: "a" }] }), [{ id: "a" }]);
assert.deepEqual(teamStandingRows([{ id: "a" }]), [{ id: "a" }]);
assert.equal(teamStandingRows({}), null);
{
  const { battle, unmatchedAccounts } = buildBattleFromLichess({
    tournamentId: "t1", stageId: "qualifier-1",
    teamPayload: { id: "t1", teams: [
      { rank: 1, id: "alpha", name: "Alpha", score: 50, players: [{ user: { name: "Ann", id: "ann" }, score: 30 }] },
      { rank: 2, id: "beta", score: 40, players: [{ user: { name: "Bob", id: "bob" }, score: 40 }] }
    ] },
    playerRows: [
      { username: "Ann", score: 30, team: "alpha" },
      { username: "Bob", score: 40 },                  // team only from roster
      { username: "Cid", score: 5, team: "Alpha" },    // team by name alias
      { username: "Dan", score: 2 }                    // unmatched
    ]
  });
  assert.deepEqual(battle.teamResults.map(r => [r.teamId, r.placement, r.score]), [["alpha", 1, 50], ["beta", 2, 40]]);
  assert.deepEqual(battle.scores.map(r => r.teamId), ["alpha", "beta", "alpha", ""]);
  assert.deepEqual(unmatchedAccounts, ["Dan"]);
  assert.throws(() => buildBattleFromLichess({ tournamentId: "t", stageId: "s", teamPayload: { teams: [] }, playerRows: [{}] }), /no team standings/);
}
{
  const tournaments = { schedule: [
    { id: "qualifier-1", parts: [{ id: "a" }] },
    { id: "finals-day-1", parts: [{ id: "b" }] }
  ] };
  const base = { event: { status: "scheduled" }, visibility: { standingsVisible: false } };
  assert.deepEqual(deriveConfig(base, tournaments, { battles: [] }), base);
  const live = deriveConfig(base, tournaments, { battles: [{ id: "a" }] });
  assert.equal(live.event.status, "live");
  assert.equal(live.visibility.standingsVisible, true);
  assert.equal(live.visibility.playersPublished, true);
  assert.equal(deriveConfig(base, tournaments, { battles: [{ id: "a" }, { id: "b" }] }).event.status, "completed");
}

{
  const t = { eventStart: "2026-12-25", eventEnd: "2027-01-01", schedule: [{ id: "q", parts: [{ id: "a" }, { id: "b" }] }] };
  assert.equal(watchPlan(t, { battles: [] }, Date.parse("2026-12-20T12:00:00Z")).watch, false);
  assert.equal(watchPlan(t, { battles: [] }, Date.parse("2026-12-24T06:00:00Z")).watch, true, "starts one day early");
  assert.equal(watchPlan(t, { battles: [{ id: "a" }] }, Date.parse("2026-12-30T12:00:00Z")).watch, true);
  assert.equal(watchPlan(t, { battles: [{ id: "a" }, { id: "b" }] }, Date.parse("2026-12-30T12:00:00Z")).watch, false, "stops when complete");
  assert.equal(watchPlan(t, { battles: [] }, Date.parse("2027-01-03T12:00:00Z")).watch, false);
}

// ------------------------------------------------------------ mock Lichess API
const stageIds = ["qualifier-1", "qualifier-2", "quarterfinals", "semifinals",
  "finals-day-1", "finals-day-2", "finals-day-3"];
const schedule = {
  season: 2026, timezone: "Europe/Berlin",
  schedule: stageIds.map((id, index) => ({
    id, name: id, date: "2026-01-0" + (index + 1),
    ...(id.startsWith("qualifier") ? { advance: 10, advancementMetric: "adjustedAveragePlacement",
      missingBattlePolicy: "zero-score-last-place-plus-one" } : {}),
    ...(id === "quarterfinals" ? { advance: 15, advancementMetric: "score" } : {}),
    ...(id === "semifinals" ? { advance: 10, advancementMetric: "score" } : {}),
    parts: [1, 2, 3].map(n => ({ name: "Part " + n, id: id.replace(/[^a-z0-9]/g, "") + n }))
  }))
};
const partsOf = stageId => schedule.schedule.find(s => s.id === stageId).parts.map(p => p.id);
const master = sorted([...ids("A", 1, 15), ...ids("B", 1, 15)]);

const lichess = new Map();
for (const stage of schedule.schedule) {
  for (const part of stage.parts) {
    lichess.set(part.id, { teams: master.slice(), nbLeaders: 5, finished: false, standings: null, writes: 0 });
  }
}

function finish(stageId, rankedTeamIds, scoreFor = (teamId, index) => 1000 - index * 10) {
  for (const id of partsOf(stageId)) {
    const t = lichess.get(id);
    t.finished = true;
    t.standings = rankedTeamIds.map((teamId, index) => ({
      rank: index + 1, id: teamId, score: scoreFor(teamId, index),
      players: [{ user: { name: "P_" + teamId, id: "p_" + teamId.toLowerCase() }, score: 10 }]
    }));
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const send = (status, body, type = "application/json") => {
    res.writeHead(status, { "Content-Type": type });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };
  let match;
  if (req.method === "POST" && (match = url.pathname.match(/^\/api\/tournament\/team-battle\/([^/]+)$/))) {
    let raw = "";
    req.on("data", chunk => { raw += chunk; });
    req.on("end", () => {
      const t = lichess.get(match[1]);
      if (!t || t.finished) return send(400, { error: "not updatable" });
      if (req.headers.authorization !== "Bearer test-token") return send(401, { error: "auth" });
      const form = new URLSearchParams(raw);
      t.teams = form.get("teams").split(",").filter(Boolean);
      assert.equal(Number(form.get("nbLeaders")), t.nbLeaders, "nbLeaders must be preserved");
      t.writes += 1;
      send(200, {});
    });
    return;
  }
  if ((match = url.pathname.match(/^\/api\/tournament\/([^/]+)(\/teams|\/results)?$/))) {
    const t = lichess.get(match[1]);
    if (!t) return send(404, { error: "Not found" });
    if (!match[2]) {
      return send(200, {
        id: match[1], isFinished: t.finished, secondsToStart: t.finished ? 0 : (t.secondsToStart ?? 86400),
        teamBattle: { teams: Object.fromEntries(t.teams.map(id => [id, [id + " name", null]])), nbLeaders: t.nbLeaders }
      });
    }
    if (match[2] === "/teams") return send(200, { id: match[1], teams: t.standings || [] });
    const lines = (t.standings || []).map((row, index) =>
      JSON.stringify({ rank: index + 1, score: 10, username: "P_" + row.id, team: row.id }));
    return send(200, lines.join("\n") + "\n", "application/x-ndjson");
  }
  send(404, { error: "Not found" });
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const API = "http://127.0.0.1:" + server.address().port + "/api";

// ------------------------------------------------------- temporary project copy
const root = await fs.mkdtemp(path.join(os.tmpdir(), "ubwc-automation-"));
for (const dir of ["data", "js", "scripts"]) await fs.mkdir(path.join(root, dir), { recursive: true });
await fs.copyFile(path.join(REPO, "js/engine.js"), path.join(root, "js/engine.js"));
for (const file of await fs.readdir(path.join(REPO, "scripts"))) {
  await fs.copyFile(path.join(REPO, "scripts", file), path.join(root, "scripts", file));
}
const write = (file, value) => fs.writeFile(path.join(root, "data", file), JSON.stringify(value, null, 2));
const read = async file => JSON.parse(await fs.readFile(path.join(root, "data", file), "utf8"));
await write("config.json", { event: { status: "scheduled", statusLabel: "Scheduled" },
  visibility: { standingsVisible: false, resultsVisible: false, playersPublished: false } });
await write("teams.json", { teams: [] });
await write("players.json", { players: [] });
await write("results.json", { schemaVersion: 3, battles: [] });
await write("tournaments.json", schedule);
const pendingApproval = { approved: false, approvedBy: "", approvedAt: "", approvedTeamIds: [], resultsFingerprint: "" };
const pendingTransition = stage => ({ status: "pending", sourceStage: stage, qualifiedTeamIds: [],
  eliminatedTeamIds: [], resultsFingerprint: "", completedAt: "", synchronizedTournamentIds: [] });
const initialElimination = {
  schemaVersion: 1,
  autoApprove: { qualifier1: true, qualifiers: true },
  masterRoster: { status: "completed", approved: true, sourceMode: "full-source-roster",
    sourceTournamentId: "qualifier11", teamIds: master },
  qualifier1: pendingApproval,
  qualifier1Sync: { status: "pending", completedAt: "", resultsFingerprint: "", qualifiedTeamIds: [],
    eligibleQualifier2TeamIds: [], synchronizedTournamentIds: [] },
  qualifiers: pendingApproval,
  qualifierPoolSync: { status: "pending", completedAt: "", resultsFingerprint: "", teamIds: [], synchronizedTournamentIds: [] },
  currentTeamIds: master,
  transitions: { quarterfinals: pendingTransition("quarterfinals"), semifinals: pendingTransition("semifinals") },
  auditLog: []
};
await write("elimination.json", initialElimination);

const env = { ...process.env, LICHESS_API_BASE: API, LICHESS_TOKEN: "test-token", GITHUB_STEP_SUMMARY: "" };
async function script(name, args = [], { expectFailure = false } = {}) {
  try {
    const { stdout } = await run(process.execPath, [path.join(root, "scripts", name), ...args], { env, cwd: root });
    process.exitCode = 0;
    if (expectFailure) assert.fail(name + " was expected to stop but succeeded:\n" + stdout);
    return stdout;
  } catch (error) {
    if (!expectFailure || error.code === "ERR_ASSERTION") throw error;
    return String(error.stdout) + String(error.stderr);
  }
}
const cycle = async () => (await script("import-results.mjs", ["--apply"])) + (await script("sync-eliminations.mjs", ["--apply"]));
const rosterOf = stageId => partsOf(stageId).map(id => sorted(lichess.get(id).teams));

const totalWrites = () => [...lichess.values()].reduce((sum, t) => sum + t.writes, 0);
const resetLichess = () => {
  for (const t of lichess.values()) { t.teams = master.slice(); delete t.secondsToStart; }
};

try {
  // --- Late registrations (Variant B): a team added to Q1 Part 1 before the
  // start is adopted into the master roster and copied to all 21 Battles.
  lichess.get("qualifier11").teams.push("C01");
  lichess.get("finalsday21").teams.push("C01");                   // partially added elsewhere
  let lateOut = await script("sync-eliminations.mjs", ["--apply"]);
  assert.match(lateOut, /LATE REGISTRATION: new team\(s\) in qualifier11: C01/);
  const withC01 = sorted([...master, "C01"]);
  for (const t of lichess.values()) assert.deepEqual(sorted(t.teams), withC01);
  let lateState = await read("elimination.json");
  assert.deepEqual(lateState.masterRoster.teamIds, withC01);
  assert.deepEqual(lateState.currentTeamIds, withC01);
  assert.deepEqual(lateState.masterRoster.lateAdditions, ["C01"]);
  assert.ok(lateState.auditLog.some(entry => entry.type === "late-registration-sync"));

  // Idempotent: nothing new -> no Lichess write.
  let writes = totalWrites();
  await script("sync-eliminations.mjs", ["--apply"]);
  assert.equal(totalWrites(), writes);

  // A team removed from the source is never removed automatically.
  lichess.get("qualifier11").teams = withC01.filter(id => id !== "A15");
  lateOut = await script("sync-eliminations.mjs", ["--apply"], { expectFailure: true });
  assert.match(lateOut, /A15 are in the master roster but no longer in source Battle/);
  lichess.get("qualifier11").teams = withC01.slice();

  // A team added to another Battle only (not to the source) stops the sync.
  lichess.get("quarterfinals1").teams.push("C09");
  lateOut = await script("sync-eliminations.mjs", ["--apply"], { expectFailure: true });
  assert.match(lateOut, /Unexpected team list in quarterfinals1.*C09/);
  lichess.get("quarterfinals1").teams = withC01.slice();

  // Registration window closed: the source starts in less than 10 minutes.
  lichess.get("qualifier11").teams.push("C02");
  lichess.get("qualifier11").secondsToStart = 300;
  writes = totalWrites();
  await script("sync-eliminations.mjs", ["--apply"]);
  assert.equal(totalWrites(), writes, "no late sync inside the pre-start window");
  assert.deepEqual((await read("elimination.json")).masterRoster.teamIds, withC01);

  // Disabled switch: no late sync at all.
  delete lichess.get("qualifier11").secondsToStart;
  await write("elimination.json", { ...lateState, autoSyncLateRegistrations: false });
  await script("sync-eliminations.mjs", ["--apply"]);
  assert.equal(totalWrites(), writes);

  // Reset for the championship flow below.
  resetLichess();
  await write("elimination.json", initialElimination);

  // Nothing finished yet: no import, no roster change, config untouched.
  let out = await cycle();
  assert.match(out, /No newly finished Battle/);
  assert.match(out, /WAITING: qualifier-1 is not complete/);
  assert.equal((await read("config.json")).event.status, "scheduled");

  // --- Qualifier 1 with a tie at the 10/11 cutoff: import, but stop eliminations.
  const q1Order = [...ids("A", 1, 15), ...ids("B", 1, 15)];
  finish("qualifier-1", q1Order);
  for (const id of partsOf("qualifier-1")) {
    const rows = lichess.get(id).standings;
    rows[10].rank = 10; rows[10].score = rows[9].score;            // A11 ties A10
  }
  out = await script("import-results.mjs", ["--apply"]);
  assert.match(out, /IMPORTED qualifier11/);
  assert.equal((await read("results.json")).battles.length, 3);
  const config = await read("config.json");
  assert.equal(config.event.status, "live");
  assert.equal(config.visibility.standingsVisible, true);
  out = await script("sync-eliminations.mjs", ["--apply"], { expectFailure: true });
  assert.match(out, /tie exists at the qualification boundary/);
  assert.equal((await read("elimination.json")).qualifier1.approved, false, "a tie must never be auto-approved");
  assert.deepEqual(rosterOf("qualifier-2")[0], master, "no roster change on a tie");

  // Organizer corrects the source (simulated re-import with unambiguous result).
  finish("qualifier-1", q1Order);
  await write("results.json", { schemaVersion: 3, battles: [] });

  // --- Disabled auto-approval keeps the manual gate.
  await write("elimination.json", { ...initialElimination, autoApprove: { qualifier1: false, qualifiers: true } });
  out = await cycle();
  assert.match(out, /require manual approval/);
  assert.equal((await read("elimination.json")).qualifier1.approved, false);

  // --- Auto-approval enabled: Q1 top 10 removed from Qualifier 2 only.
  await write("elimination.json", initialElimination);
  out = await cycle();
  assert.match(out, /AUTO-APPROVED: first-qualifier top 10/);
  let state = await read("elimination.json");
  assert.equal(state.qualifier1.approvedBy, "automatic (unambiguous result)");
  assert.deepEqual(state.qualifier1.approvedTeamIds, ids("A", 1, 10));
  assert.equal(state.qualifier1Sync.status, "completed");
  const q2Eligible = sorted([...ids("A", 11, 15), ...ids("B", 1, 15)]);
  for (const roster of rosterOf("qualifier-2")) assert.deepEqual(roster, q2Eligible);
  for (const roster of rosterOf("quarterfinals")) assert.deepEqual(roster, master, "later stages untouched after Q1");

  // Idempotent: a second run changes nothing on Lichess.
  const writesBefore = totalWrites();
  out = await cycle();
  assert.match(out, /WAITING: qualifier-2 is not complete/);
  assert.equal(totalWrites(), writesBefore);

  // --- Qualifier 2: auto-approval of combined pool, 20 teams on all knockout Battles.
  finish("qualifier-2", [...ids("B", 1, 15), ...ids("A", 11, 15)]);
  out = await cycle();
  assert.match(out, /AUTO-APPROVED: combined qualifier pool of 20/);
  const pool = sorted([...ids("A", 1, 10), ...ids("B", 1, 10)]);
  for (const stageId of stageIds.slice(2)) {
    for (const roster of rosterOf(stageId)) assert.deepEqual(roster, pool, stageId + " must hold the 20-team pool");
  }

  // --- Quarterfinals: 20 -> 15 by combined score (no approval needed).
  const qfOrder = [...ids("A", 1, 10), ...ids("B", 1, 10)];
  finish("quarterfinals", qfOrder);
  out = await cycle();
  assert.match(out, /COMPLETED: quarterfinals advanced 15 teams and eliminated 5/);
  const sfPool = sorted([...ids("A", 1, 10), ...ids("B", 1, 5)]);
  for (const stageId of stageIds.slice(3)) {
    for (const roster of rosterOf(stageId)) assert.deepEqual(roster, sfPool);
  }

  // --- Semifinals: 15 -> 10.
  finish("semifinals", [...ids("A", 1, 10), ...ids("B", 1, 5)]);
  out = await cycle();
  assert.match(out, /COMPLETED: semifinals advanced 10 teams and eliminated 5/);
  for (const stageId of stageIds.slice(4)) {
    for (const roster of rosterOf(stageId)) assert.deepEqual(roster, ids("A", 1, 10));
  }

  // --- Finals: all nine Battles imported, event completed.
  for (const stageId of stageIds.slice(4)) finish(stageId, ids("A", 1, 10));
  out = await cycle();
  assert.equal((await read("results.json")).battles.length, 21);
  assert.equal((await read("config.json")).event.status, "completed");
  state = await read("elimination.json");
  assert.ok(state.auditLog.some(entry => entry.type === "qualifier1-auto-approved"));
  assert.ok(state.auditLog.some(entry => entry.type === "qualifier-pool-auto-approved"));

  // Runs after the championship keep succeeding without further changes.
  out = await cycle();
  assert.match(out, /No newly finished Battle/);
  assert.match(out, /No new completed transition is ready/);
} finally {
  server.close();
  await fs.rm(root, { recursive: true, force: true });
}

console.log("PASS: finished Battles are imported automatically and unfinished ones wait");
console.log("PASS: public status/visibility switch to live and completed automatically");
console.log("PASS: unambiguous qualifier results are auto-approved; ties and disabled gates stop");
console.log("PASS: late registrations in Q1 Part 1 are synchronized to all Battles until shortly before the start");
console.log("PASS: full Q1 -> Q2 -> QF -> SF -> Finals roster flow against a mock Lichess API");
