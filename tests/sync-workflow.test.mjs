// End-to-end check of scripts/sync-eliminations.mjs against a local mock of
// the Lichess API. It runs the real script in a temporary copy of the project
// through every stage transition. No request is sent to lichess.org and the
// repository's own data files are never modified.
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadProject, computeQualifierStageSelection, computeQualifierPool } from "../scripts/elimination-lib.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = await fs.mkdtemp(path.join(os.tmpdir(), "ubwc-sync-e2e-"));
for (const dir of ["data", "js", "scripts"]) await fs.mkdir(path.join(root, dir), { recursive: true });
for (const file of ["data/config.json", "data/teams.json", "data/players.json", "data/tournaments.json",
  "js/engine.js", "scripts/elimination-lib.mjs", "scripts/sync-eliminations.mjs"]) {
  await fs.copyFile(path.join(REPO, file), path.join(root, file));
}

const tournaments = JSON.parse(await fs.readFile(path.join(root, "data/tournaments.json"), "utf8"));
const stage = id => tournaments.schedule.find(item => item.id === id);
const ids = (prefix, count) => Array.from({ length: count }, (_, i) => prefix + String(i + 1).padStart(2, "0"));

// 30 master teams: A01..A15 play Qualifier 1, B01..B15 play Qualifier 2.
const master = [...ids("A", 15), ...ids("B", 15)].sort();
const results = { schemaVersion: 3, battles: [] };
const elimination = JSON.parse(await fs.readFile(path.join(REPO, "data/elimination.json"), "utf8"));
elimination.masterRoster.teamIds = master;
elimination.masterRoster.sourceTeamIds = master;
elimination.currentTeamIds = master;
elimination.auditLog = [];

// Mock Lichess state: current team list of each scheduled Battle.
const rosters = new Map();
for (const s of tournaments.schedule) for (const part of s.parts) rosters.set(part.id, master.slice());
const finished = new Set();
const missing = new Set();
const requestCount = new Map();
const officialStandings = new Map();
let writes = 0;

const server = http.createServer(async (req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const url = new URL(req.url, "http://localhost");
  const write = url.pathname.match(/^\/api\/tournament\/team-battle\/([^/]+)$/);
  if (write && req.method === "POST") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const form = new URLSearchParams(raw);
    assert.equal(form.get("nbLeaders"), "15", "nbLeaders must be preserved");
    rosters.set(write[1], form.get("teams").split(","));
    writes++;
    return send(200, { id: write[1] });
  }
  const read = url.pathname.match(/^\/api\/tournament\/([^/]+)(\/teams)?$/);
  if (read) requestCount.set(read[1], (requestCount.get(read[1]) || 0) + 1);
  if (!read || !rosters.has(read[1]) || missing.has(read[1])) return send(404, { error: "Not found" });
  const id = read[1];
  if (read[2]) {
    // Real Lichess shape: an object with a `teams` array, not a bare array.
    return send(200, { id, teams: officialStandings.get(id) || [] });
  }
  return send(200, finished.has(id)
    ? { id, isFinished: true }
    : {
        id, isFinished: false, secondsToStart: 86400,
        teamBattle: { teams: Object.fromEntries(rosters.get(id).map(t => [t, [t, null]])), nbLeaders: 15 }
      });
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const API = "http://127.0.0.1:" + server.address().port + "/api";

async function saveData() {
  await fs.writeFile(path.join(root, "data/results.json"), JSON.stringify(results, null, 2));
  await fs.writeFile(path.join(root, "data/elimination.json"), JSON.stringify(elimination, null, 2));
}
async function reloadElimination() {
  Object.assign(elimination, JSON.parse(await fs.readFile(path.join(root, "data/elimination.json"), "utf8")));
}
function runSync(flag = "--apply") {
  return new Promise(resolve => {
    execFile(process.execPath, [path.join(root, "scripts/sync-eliminations.mjs"), flag], {
      env: { ...process.env, LICHESS_API_BASE: API, LICHESS_TOKEN: "test-token" }
    }, (error, stdout, stderr) => resolve({ code: error ? error.code || 1 : 0, out: stdout + stderr }));
  });
}
// Imports a finished stage: teams ranked in the given order in all three Battles.
function finishStage(stageId, order, base) {
  for (const [k, part] of stage(stageId).parts.entries()) {
    const rows = order.map((teamId, i) => ({ teamId, teamName: teamId, placement: i + 1, score: base - i * 10 - k }));
    results.battles.push({ id: part.id, stage: stageId, teamResults: rows, scores: [] });
    officialStandings.set(part.id, rows.map(r => ({ rank: r.placement, id: r.teamId, score: r.score, players: [] })));
    finished.add(part.id);
  }
}

try {
  // --- A 404 from Lichess is final: it must not be retried.
  const lostId = stage("finals-day-3").parts[2].id;
  missing.add(lostId);
  await saveData();
  let check = await runSync("--preflight-existing");
  assert.notEqual(check.code, 0);
  assert.match(check.out, /Not found \(404\)/);
  assert.equal(requestCount.get(lostId), 1, "a 404 response is not retried");
  missing.clear();
  check = await runSync("--preflight-existing");
  assert.equal(check.code, 0, check.out);
  assert.match(check.out, /READ-ONLY PREFLIGHT PASSED/);
  assert.doesNotMatch(check.out, /WARNING: rules\.html states 15/);

  // --- Qualifier 1 finished and approved -> its winners leave Qualifier 2.
  finishStage("qualifier-1", ids("A", 15), 2000);
  await saveData();
  let project = await loadProject(root);
  const q1 = computeQualifierStageSelection(project, "qualifier-1");
  elimination.qualifier1 = {
    approved: true, approvedBy: "test", approvedAt: "2026-12-25T20:00:00Z",
    approvedTeamIds: q1.teamIds, resultsFingerprint: q1.fingerprint
  };
  await saveData();
  let run = await runSync();
  assert.equal(run.code, 0, run.out);
  assert.match(run.out, /COMPLETED: removed the 10 first-qualifier winners/);
  const q2Eligible = master.filter(id => !ids("A", 10).includes(id));
  for (const part of stage("qualifier-2").parts) assert.deepEqual(rosters.get(part.id).slice().sort(), q2Eligible);
  assert.deepEqual(rosters.get(stage("quarterfinals").parts[0].id).slice().sort(), master, "later Battles keep the master list");

  // --- Qualifier 2 finished and approved -> 20 teams on all knockout Battles.
  await reloadElimination();
  finishStage("qualifier-2", [...ids("B", 15), ...ids("A", 15).slice(10)], 2000);
  await saveData();
  project = await loadProject(root);
  const pool = computeQualifierPool(project);
  elimination.qualifiers = {
    approved: true, approvedBy: "test", approvedAt: "2026-12-27T20:00:00Z",
    approvedTeamIds: pool.teamIds, resultsFingerprint: pool.fingerprint
  };
  await saveData();
  run = await runSync();
  assert.equal(run.code, 0, run.out);
  assert.match(run.out, /COMPLETED: the 20 approved qualifier teams/);
  const qfPool = [...ids("A", 10), ...ids("B", 10)].sort();
  for (const s of ["quarterfinals", "semifinals", "finals-day-1", "finals-day-3"]) {
    assert.deepEqual(rosters.get(stage(s).parts[2].id).slice().sort(), qfPool);
  }

  // --- Quarterfinals: 20 -> 15.
  await reloadElimination();
  finishStage("quarterfinals", [...ids("A", 10), ...ids("B", 10)], 1000);
  await saveData();
  run = await runSync();
  assert.equal(run.code, 0, run.out);
  assert.match(run.out, /quarterfinals advanced 15 teams and eliminated 5/);
  const sfPool = [...ids("A", 10), ...ids("B", 5)].sort();
  assert.deepEqual(rosters.get(stage("finals-day-2").parts[0].id).slice().sort(), sfPool);

  // --- Semifinals: 15 -> 10.
  await reloadElimination();
  finishStage("semifinals", [...ids("B", 5), ...ids("A", 10)], 1000);
  await saveData();
  run = await runSync();
  assert.equal(run.code, 0, run.out);
  assert.match(run.out, /semifinals advanced 10 teams and eliminated 5/);
  const finalists = [...ids("B", 5), ...ids("A", 5)].sort();
  for (const s of ["finals-day-1", "finals-day-2", "finals-day-3"]) {
    for (const part of stage(s).parts) assert.deepEqual(rosters.get(part.id).slice().sort(), finalists);
  }

  // --- A later scheduled run must succeed quietly instead of reporting an
  // inconsistent state for the earlier quarterfinal transition.
  const writesBefore = writes;
  run = await runSync();
  assert.equal(run.code, 0, run.out);
  assert.match(run.out, /No new completed transition is ready/);
  assert.equal(writes, writesBefore, "no further Lichess writes");

  console.log("PASS: Lichess 404 responses are not retried; the read-only preflight reports nbLeaders");
  console.log("PASS: the real synchronizer reads the Lichess { teams: [...] } standings payload");
  console.log("PASS: full run Q1 -> Q2 -> 20 -> 15 -> 10 updates the mocked Lichess rosters correctly");
  console.log("PASS: scheduled runs after the semifinal transition complete without a safety stop");
} finally {
  server.close();
  await fs.rm(root, { recursive: true, force: true });
}
