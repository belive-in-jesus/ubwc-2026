import assert from "node:assert/strict";
import { loadProject, computeQualifierPool, computeKnockoutTransition, fingerprintStages, assertOfficialTeamResultsMatch } from "../scripts/elimination-lib.mjs";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";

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

const schedule = {
  schedule: [
    { id:"qualifier-1", advance:2, advancementMetric:"adjustedAveragePlacement", parts:[{id:"q1a"},{id:"q1b"},{id:"q1c"}] },
    { id:"qualifier-2", advance:2, advancementMetric:"adjustedAveragePlacement", parts:[{id:"q2a"},{id:"q2b"},{id:"q2c"}] },
    { id:"quarterfinals", advance:2, advancementMetric:"score", parts:[{id:"f1"},{id:"f2"},{id:"f3"}] },
    { id:"semifinals", advance:1, advancementMetric:"score", parts:[{id:"s1"},{id:"s2"},{id:"s3"}] },
    { id:"finals-day-1", parts:[{id:"x1"},{id:"x2"},{id:"x3"}] }
  ]
};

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
const results = { schemaVersion:3, battles:[] };
for (const [id, stage, rows] of [
  ["q1a","qualifier-1",[["A",1,100],["B",2,80],["C",3,60]]],
  ["q1b","qualifier-1",[["A",1,100],["B",2,80],["C",3,60]]],
  ["q1c","qualifier-1",[["A",1,100],["B",2,80],["C",3,60]]],
  ["q2a","qualifier-2",[["D",1,100],["E",2,80],["F",3,60]]],
  ["q2b","qualifier-2",[["D",1,100],["E",2,80],["F",3,60]]],
  ["q2c","qualifier-2",[["D",1,100],["E",2,80],["F",3,60]]],
  ["f1","quarterfinals",[["A",1,100],["B",2,80],["D",3,60],["E",4,40]]],
  ["f2","quarterfinals",[["A",1,100],["B",2,80],["D",3,60],["E",4,40]]],
  ["f3","quarterfinals",[["A",1,100],["B",2,80],["D",3,60],["E",4,40]]]
]) results.battles.push(makeBattle(id,stage,rows));

await fs.writeFile(path.join(root,"data/config.json"),"{}");
await fs.writeFile(path.join(root,"data/teams.json"),JSON.stringify({teams:[]}));
await fs.writeFile(path.join(root,"data/players.json"),JSON.stringify({players:[]}));
await fs.writeFile(path.join(root,"data/results.json"),JSON.stringify(results));
await fs.writeFile(path.join(root,"data/tournaments.json"),JSON.stringify(schedule));
await fs.writeFile(path.join(root,"data/elimination.json"),JSON.stringify({schemaVersion:1}));
const engineSource = await fs.readFile(new URL("../js/engine.js", import.meta.url), "utf8");
await fs.writeFile(path.join(root,"js/engine.js"),engineSource);

const project = await loadProject(root);
const pool = computeQualifierPool(project);
assert.deepEqual([...pool.teamIds],["A","B","D","E"]);
assert.equal(pool.q1Qualified.length,2);
assert.equal(pool.q2Qualified.length,2);

// Team advancement is based on the sum of official Lichess team scores.
const transition = computeKnockoutTransition(project,"quarterfinals",pool.teamIds);
assert.deepEqual([...transition.qualifiedTeamIds],["A","B"]);
assert.deepEqual([...transition.eliminatedTeamIds],["D","E"]);
assert.equal(transition.rows[0].teamId,"A");
assert.equal(transition.rows[0].score,300);

// Stable fingerprint: order of rows inside a Battle must not affect the lock.
const originalFingerprint = fingerprintStages(project,["quarterfinals"]);
project.results.battles.find(b=>b.id==="f1").teamResults.reverse();
assert.equal(fingerprintStages(project,["quarterfinals"]),originalFingerprint);

// Missing one of the three results blocks any transition.
project.results.battles = project.results.battles.filter(b=>b.id!=="f3");
assert.throws(
  ()=>computeKnockoutTransition(project,"quarterfinals",pool.teamIds),
  /incomplete/
);

// Restore the last result and create an actual tie in the combined score
// at the second-place cutoff (B=240, D=240 across all three Battles).
project.results.battles.push(makeBattle("f3","quarterfinals",[
  ["A",1,100],["B",2,80],["D",3,60],["E",4,40]
]));
for (const id of ["f1","f2","f3"]) {
  const battle = project.results.battles.find(item => item.id === id);
  battle.teamResults.find(row => row.teamId === "D").score = 80;
}
assert.throws(
  ()=>computeKnockoutTransition(project,"quarterfinals",pool.teamIds),
  /tie exists at the/
);

// Restore an unambiguous score order, then check a roster mismatch.
for (const id of ["f1","f2","f3"]) {
  const battle = project.results.battles.find(item => item.id === id);
  battle.teamResults.find(row => row.teamId === "D").score = 60;
}
project.results.battles.find(b=>b.id==="f2").teamResults =
  project.results.battles.find(b=>b.id==="f2").teamResults.filter(row=>row.teamId!=="E");
assert.throws(
  ()=>computeKnockoutTransition(project,"quarterfinals",pool.teamIds),
  /roster mismatch/
);

await fs.rm(root,{recursive:true,force:true});
console.log("PASS: manual qualifier pool contains exactly 20 unique approved places (fixture uses 4)");
console.log("PASS: knockout advancement uses combined team score, not average placement");
console.log("PASS: incomplete results, cutoff ties and per-Battle roster mismatches stop elimination");
console.log("PASS: team-result fingerprint is independent of row ordering");
