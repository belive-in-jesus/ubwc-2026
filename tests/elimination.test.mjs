import assert from "node:assert/strict";
import { loadProject, computeQualifierPool, computeQualifierStageSelection, computeQualifier2EligibleTeamIds, computeKnockoutTransition, fingerprintStages, assertOfficialTeamResultsMatch, readExistingTeamBattleConfig, readExistingTeamRoster } from "../scripts/elimination-lib.mjs";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { readFile } from "node:fs/promises";

// Lichess's tournament detail JSON exposes teams as an object keyed by IDs.
assert.deepEqual(
  readExistingTeamBattleConfig({
    teamBattle: { teams: { alpha:["Alpha","flair"], beta:["Beta","flair"] }, nbLeaders:5 }
  }),
  { teamIds:["alpha","beta"], nbLeaders:5 }
);
// Also accept a plain ID array if an API representation returns one.
assert.deepEqual(
  readExistingTeamBattleConfig({
    teamBattle: { teams: ["beta","alpha"], nbLeaders:4 }
  }),
  { teamIds:["alpha","beta"], nbLeaders:4 }
);
assert.equal(readExistingTeamBattleConfig({isFinished:false}), null);
assert.equal(readExistingTeamBattleConfig({
  teamBattle: { teams: {}, nbLeaders:5 }
}), null);
assert.equal(readExistingTeamBattleConfig({
  teamBattle: { teams: { alpha:["Alpha"] }, nbLeaders:0 }
}), null);

assert.deepEqual(
  readExistingTeamRoster({
    teamBattle: { teams: { alpha:["Alpha","flair"], beta:["Beta","flair"] }, nbLeaders:5 }
  }),
  [{id:"alpha",name:"Alpha"},{id:"beta",name:"Beta"}]
);

function makeBattle(id, stage, rows) {
  return {
    id, stage,
    teamResults: rows.map(([teamId, placement, score]) => ({
      teamId, teamName:teamId, placement, score
    })),
    // Elimination deliberately uses only team-result data.
    scores:[]
  };
}
function ids(prefix, start, end) {
  return Array.from({length:end-start+1},(_,i)=>prefix+String(start+i).padStart(2,"0"));
}
function rankedRows(teamIds, startScore) {
  return teamIds.map((teamId,index)=>[teamId,index+1,startScore-index*10]);
}

const qualifier1Teams = ids("A",1,15);
const qualifier2Teams = ids("B",1,15);
const qfPool = [...ids("A",1,10), ...ids("B",1,10)];
const qfRankOrder = [...ids("A",1,10), ...ids("B",1,10)];
const semiPool = [...ids("A",1,10), ...ids("B",1,5)];
const semiRankOrder = [...ids("A",1,10), ...ids("B",1,5)];

// Guard against ever adding a tournament-creation call to the synchronizer.
// All writes must target the existing teamBattle endpoint for scheduled IDs only.
const synchronizerSource = await readFile(new URL("../scripts/sync-eliminations.mjs", import.meta.url), "utf8");
assert.match(synchronizerSource, /\/tournament\/team-battle\//);
assert.match(synchronizerSource, /preflightAllExistingBattles/);
assert.match(synchronizerSource, /Expected exactly 21 unique, already-scheduled UBWC tournament IDs/);
assert.doesNotMatch(
  synchronizerSource,
  /requestJson\(API \+ "\/tournament\/" \+ encodeURIComponent\(target\.id\), \{\s*method:\s*"POST"/s,
  "The synchronizer must never use the tournament-creation endpoint."
);

assert.match(synchronizerSource, /--initialize-master-roster/);
assert.match(synchronizerSource, /sourceMode === "full-source-roster"/);
assert.match(synchronizerSource, /teamIds: sourceIds/);
assert.match(synchronizerSource, /PREFLIGHT_MIN_SECONDS_TO_START/);
assert.match(synchronizerSource, /INITIALIZING: applying the complete 1st Qualifier Part 1 team list/);
assert.match(synchronizerSource, /first-qualifier-exclusion/);
assert.match(synchronizerSource, /computeQualifier2EligibleTeamIds/);
const inspectorSource = await readFile(new URL("../scripts/inspect-master-roster.mjs", import.meta.url), "utf8");
assert.match(inspectorSource, /const suggestedExcludedTeamIds = \[\]/);
assert.match(inspectorSource, /masterTeamIds = source\.teamIds\.slice\(\)\.sort\(\)/);

const schedule = {
  schedule: [
    { id:"qualifier-1", advance:10, advancementMetric:"adjustedAveragePlacement",
      missingBattlePolicy:"zero-score-last-place-plus-one", parts:[{id:"q1a"},{id:"q1b"},{id:"q1c"}] },
    { id:"qualifier-2", advance:10, advancementMetric:"adjustedAveragePlacement",
      missingBattlePolicy:"zero-score-last-place-plus-one", parts:[{id:"q2a"},{id:"q2b"},{id:"q2c"}] },
    { id:"quarterfinals", advance:15, advancementMetric:"score",
      parts:[{id:"f1"},{id:"f2"},{id:"f3"}] },
    { id:"semifinals", advance:10, advancementMetric:"score",
      parts:[{id:"s1"},{id:"s2"},{id:"s3"}] },
    { id:"finals-day-1", parts:[{id:"x1"},{id:"x2"},{id:"x3"}] }
  ]
};

const results = { schemaVersion:3, battles:[] };
for (const id of ["q1a","q1b","q1c"]) {
  results.battles.push(makeBattle(id,"qualifier-1",rankedRows(qualifier1Teams,1000)));
}
for (const id of ["q2a","q2b","q2c"]) {
  results.battles.push(makeBattle(id,"qualifier-2",rankedRows(qualifier2Teams,1000)));
}
for (const id of ["f1","f2","f3"]) {
  results.battles.push(makeBattle(id,"quarterfinals",rankedRows(qfRankOrder,500)));
}
for (const id of ["s1","s2","s3"]) {
  results.battles.push(makeBattle(id,"semifinals",rankedRows(semiRankOrder,700)));
}

// Test the independent comparison against actual Lichess team standings.
const sampleBattle = makeBattle("live-check", "quarterfinals", [["team-a",1,100],["team-b",2,80]]);
assert.equal(assertOfficialTeamResultsMatch("live-check", sampleBattle, [
  {id:"team-a",rank:1,score:100},
  {id:"team-b",rank:2,score:80}
]), true);
assert.throws(
  ()=>assertOfficialTeamResultsMatch("live-check", sampleBattle, [
    {id:"team-a",rank:1,score:99},
    {id:"team-b",rank:2,score:80}
  ]),
  /Team-result mismatch/
);
assert.throws(
  ()=>assertOfficialTeamResultsMatch("live-check", sampleBattle, [
    {id:"team-a",rank:1,score:100}
  ]),
  /team count does not match/
);
assert.throws(
  ()=>assertOfficialTeamResultsMatch("live-check", sampleBattle, [
    {id:"team-a",rank:1,score:100},
    {id:"team-a",rank:2,score:80}
  ]),
  /Duplicate or missing team IDs/
);

const root = await fs.mkdtemp(path.join(os.tmpdir(), "ubwc-elimination-"));
await fs.mkdir(path.join(root, "data"), { recursive: true });
await fs.mkdir(path.join(root, "js"), { recursive: true });
await fs.writeFile(path.join(root,"data/config.json"),"{}");
await fs.writeFile(path.join(root,"data/teams.json"),JSON.stringify({teams:[]}));
await fs.writeFile(path.join(root,"data/players.json"),JSON.stringify({players:[]}));
await fs.writeFile(path.join(root,"data/results.json"),JSON.stringify(results));
await fs.writeFile(path.join(root,"data/tournaments.json"),JSON.stringify(schedule));
await fs.writeFile(path.join(root,"data/elimination.json"),JSON.stringify({schemaVersion:1}));
const engineSource = await fs.readFile(new URL("../js/engine.js", import.meta.url), "utf8");
await fs.writeFile(path.join(root,"js/engine.js"),engineSource);

const project = await loadProject(root);
const masterPool = [...qualifier1Teams, ...qualifier2Teams].sort();
const firstQualifierSelection = computeQualifierStageSelection(project,"qualifier-1");
assert.equal(firstQualifierSelection.teamIds.length,10);
assert.deepEqual([...firstQualifierSelection.teamIds],ids("A",1,10));
const qualifier2Eligible = computeQualifier2EligibleTeamIds(masterPool,firstQualifierSelection.teamIds);
assert.equal(qualifier2Eligible.length,20);
assert.equal(qualifier2Eligible.some(id => ids("A",1,10).includes(id)),false);
assert.equal(qualifier2Eligible.includes("A11"),true);
assert.equal(qualifier2Eligible.includes("B01"),true);
assert.throws(
  ()=>computeQualifier2EligibleTeamIds(masterPool,["NOT-IN-MASTER"]),
  /not present in the approved master roster/
);

const pool = computeQualifierPool(project);
assert.equal(pool.teamIds.length,20);
assert.equal(pool.q1Qualified.length,10);
assert.equal(pool.q2Qualified.length,10);
assert.deepEqual([...pool.teamIds],[...qfPool].sort());

// Quarterfinals: exact 20-team roster, combined score advances 15 and removes 5.
const quarterfinals = computeKnockoutTransition(project,"quarterfinals",pool.teamIds);
assert.equal(quarterfinals.qualifiedTeamIds.length,15);
assert.equal(quarterfinals.eliminatedTeamIds.length,5);
assert.deepEqual([...quarterfinals.qualifiedTeamIds],semiPool.slice().sort());
assert.deepEqual([...quarterfinals.eliminatedTeamIds],ids("B",6,10).sort());

// Semifinals: exact 15-team roster, combined score advances 10 and removes 5.
const semifinals = computeKnockoutTransition(project,"semifinals",quarterfinals.qualifiedTeamIds);
assert.equal(semifinals.qualifiedTeamIds.length,10);
assert.equal(semifinals.eliminatedTeamIds.length,5);
assert.deepEqual([...semifinals.qualifiedTeamIds],ids("A",1,10).sort());

// Stable fingerprint: order of rows inside a Battle must not affect the lock.
const originalFingerprint = fingerprintStages(project,["quarterfinals"]);
project.results.battles.find(b=>b.id==="f1").teamResults.reverse();
assert.equal(fingerprintStages(project,["quarterfinals"]),originalFingerprint);

// Missing one of the three results blocks any transition.
const lastQuarterfinal = project.results.battles.find(b=>b.id==="f3");
project.results.battles = project.results.battles.filter(b=>b.id!=="f3");
assert.throws(
  ()=>computeKnockoutTransition(project,"quarterfinals",pool.teamIds),
  /incomplete/
);
project.results.battles.push(lastQuarterfinal);

// Create a genuine tie at the 15-team cutoff: B05 and B06 have equal combined scores.
for (const id of ["f1","f2","f3"]) {
  const battle = project.results.battles.find(item => item.id === id);
  battle.teamResults.find(row => row.teamId === "B06").score = 360;
}
assert.throws(
  ()=>computeKnockoutTransition(project,"quarterfinals",pool.teamIds),
  /tie exists at the/
);

// An organizer decision resolves the tie, but only when it is signed and
// locked to the current results fingerprint.
const tiedFingerprint = fingerprintStages(project, ["quarterfinals"]);
const tiedQualified = [...ids("A",1,10), ...ids("B",1,4), "B06"].sort();
async function projectWithTieResolution(resolution) {
  await fs.writeFile(path.join(root,"data/results.json"),JSON.stringify(project.results));
  await fs.writeFile(path.join(root,"data/elimination.json"),JSON.stringify({
    schemaVersion:1, tieResolutions:{ quarterfinals: resolution }
  }));
  return loadProject(root);
}
let resolvedProject = await projectWithTieResolution({
  qualifiedTeamIds: tiedQualified, approvedBy:"organizer",
  approvedAt:"2026-12-28T19:00:00Z", resultsFingerprint: tiedFingerprint
});
const resolved = computeKnockoutTransition(resolvedProject,"quarterfinals",pool.teamIds);
assert.deepEqual([...resolved.qualifiedTeamIds], tiedQualified);
assert.deepEqual([...resolved.eliminatedTeamIds], ["B05","B07","B08","B09","B10"]);
assert.equal(resolved.tieResolution.fingerprint, tiedFingerprint);
resolvedProject = await projectWithTieResolution({
  qualifiedTeamIds: tiedQualified, approvedBy:"organizer",
  approvedAt:"2026-12-28T19:00:00Z", resultsFingerprint: "stale"
});
assert.throws(
  ()=>computeKnockoutTransition(resolvedProject,"quarterfinals",pool.teamIds),
  /does not match the current results fingerprint/
);
resolvedProject = await projectWithTieResolution({
  qualifiedTeamIds: tiedQualified, approvedBy:"", approvedAt:"", resultsFingerprint: tiedFingerprint
});
assert.throws(
  ()=>computeKnockoutTransition(resolvedProject,"quarterfinals",pool.teamIds),
  /missing an organizer name/
);
resolvedProject = await projectWithTieResolution({
  qualifiedTeamIds: [...ids("A",1,10), ...ids("B",1,3), "B07", "B08"], approvedBy:"organizer",
  approvedAt:"2026-12-28T19:00:00Z", resultsFingerprint: tiedFingerprint
});
assert.throws(
  ()=>computeKnockoutTransition(resolvedProject,"quarterfinals",pool.teamIds),
  /recorded decision is invalid/
);

// Restore the unambiguous scores, then remove a team from one part's result list.
for (const id of ["f1","f2","f3"]) {
  const battle = project.results.battles.find(item => item.id === id);
  battle.teamResults.find(row => row.teamId === "B06").score = 350;
}
project.results.battles.find(b=>b.id==="f2").teamResults =
  project.results.battles.find(b=>b.id==="f2").teamResults.filter(row => row.teamId !== "B10");
assert.throws(
  ()=>computeKnockoutTransition(project,"quarterfinals",pool.teamIds),
  /roster mismatch/
);

await fs.rm(root,{recursive:true,force:true});
console.log("PASS: qualifier approval derives exactly 20 unique teams from both top-10 qualifiers");
console.log("PASS: quarterfinals advance 20 to 15 and semifinals advance 15 to 10 by combined team score");
console.log("PASS: official Lichess standings must exactly match imported team IDs, ranks and scores");
console.log("PASS: incomplete results, cutoff ties and per-Battle roster mismatches stop elimination");
console.log("PASS: result fingerprints are independent of team-row ordering");
console.log("PASS: a cutoff tie is resolved only by a signed organizer decision locked to the results fingerprint");
