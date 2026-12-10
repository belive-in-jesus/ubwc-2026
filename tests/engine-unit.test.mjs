import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";

const schedule = {
  schedule: [{
    id: "qualifier-1",
    name: "Test qualifier",
    advance: 2,
    missingBattlePolicy: "zero-score-last-place-plus-one",
    parts: [{id:"p1"},{id:"p2"},{id:"p3"}]
  },{
    id: "qualifier-2",
    name: "Test second qualifier",
    advance: 2,
    missingBattlePolicy: "zero-score-last-place-plus-one",
    parts: [{id:"q1"},{id:"q2"},{id:"q3"}]
  }]
};
const window = {
  UBWC_CONFIG: {},
  UBWC_DATA: {
    teams: [],
    players: [],
    results: { schemaVersion: 3, battles: [] },
    tournaments: schedule
  }
};
const source = await fs.readFile("js/engine.js", "utf8");
const reloadedData = {
  "./data/config.json": {},
  "./data/teams.json": { teams: [] },
  "./data/players.json": { players: [] },
  "./data/results.json": { schemaVersion: 3, battles: [] },
  "./data/tournaments.json": {
    schedule: [{
      id: "test-qualifier",
      name: "Loaded test qualifier",
      parts: [{id:"test-battle-1"},{id:"test-battle-2"},{id:"test-battle-3"}]
    }]
  }
};
vm.runInNewContext(source, {
  window,
  fetch: async url => ({
    ok: true,
    json: async () => reloadedData[url]
  })
});
const engine = window.UBWCEngine;

const fixtures = [
  {
    id:"p1", stage:"qualifier-1",
    teamResults:[
      {teamId:"a",teamName:"Team A",placement:1,score:100},
      {teamId:"b",teamName:"Team B",placement:2,score:80},
      {teamId:"c",teamName:"Team C",placement:3,score:60},
      {teamId:"d",teamName:"Team D",placement:1,score:110}
    ],
    scores:[
      {account:"Alice",name:"Alice",teamId:"a",score:60},
      {account:"Bob",name:"Bob",teamId:"b",score:40}
    ]
  },
  {
    id:"p2", stage:"qualifier-1",
    teamResults:[
      {teamId:"a",teamName:"Team A",placement:1,score:100},
      {teamId:"b",teamName:"Team B",placement:2,score:80},
      {teamId:"c",teamName:"Team C",placement:3,score:60}
    ],
    scores:[
      {account:"alice",name:"Alice",teamId:"b",score:50},
      {account:"Bob",name:"Bob",teamId:"b",score:40}
    ]
  },
  {
    id:"p3", stage:"qualifier-1",
    teamResults:[
      {teamId:"b",teamName:"Team B",placement:1,score:80},
      {teamId:"c",teamName:"Team C",placement:3,score:60}
    ],
    scores:[
      {account:"ALICE",name:"Alice",teamId:"a",score:25},
      {account:"Bob",name:"Bob",teamId:"b",score:30}
    ]
  }
];

// Before the third import, missing Battles are not yet treated as absences.
for (const battle of fixtures.slice(0, 2)) {
  assert.equal(engine.validateBattle(battle).length, 0, `Validation failed for ${battle.id}`);
  assert.equal(engine.saveImportedBattle(battle).ok, true);
}
const provisional = engine.stageTeams("qualifier-1");
assert.equal(provisional.every(row => row.stageResultsComplete === false), true);
assert.equal(provisional.find(row => row.teamId === "d").averagePlacement, 1);
assert.equal(provisional.find(row => row.teamId === "d").adjustedAveragePlacement, 1);
assert.equal(engine.qualification("qualifier-1").find(row => row.teamId === "d").qualified, true);

// Once all three results are imported, unplayed Battles count as zero team
// score and one place below the last ranked team in that Battle.
const third = fixtures[2];
assert.equal(engine.validateBattle(third).length, 0);
assert.equal(engine.saveImportedBattle(third).ok, true);

const rows = engine.stageTeams("qualifier-1");
assert.equal(rows.every(row => row.stageResultsComplete === true), true);
assert.equal(rows.map(row => row.teamId).join(","), "b,a,c,d");
assert.ok(Math.abs(rows[0].adjustedAveragePlacement - (5 / 3)) < 1e-10);
assert.equal(rows[1].averagePlacement, 1);
assert.equal(rows[1].adjustedAveragePlacement, 2);
assert.equal(rows.find(row => row.teamId === "a").score, 200);
assert.equal(rows.find(row => row.teamId === "a").battles, 2);
assert.equal(rows.find(row => row.teamId === "a").missingBattles, 1);
assert.equal(rows.find(row => row.teamId === "a").battlePlacements.join(","), "1,1,");
assert.equal(rows.find(row => row.teamId === "d").averagePlacement, 1);
assert.equal(rows.find(row => row.teamId === "d").adjustedAveragePlacement, 3);
assert.equal(rows.find(row => row.teamId === "d").score, 110);
assert.equal(rows.find(row => row.teamId === "d").missingBattles, 2);

const qualified = engine.qualification("qualifier-1");
assert.equal(qualified.filter(row => row.qualified).map(row => row.teamId).join(","), "b,a");
assert.equal(qualified.find(row => row.teamId === "d").qualified, false);
assert.equal(qualified.find(row => row.teamId === "a").qualified, true);

// Teams that qualified in the first qualifier must not appear in the second.
for (const id of ["q1","q2","q3"]) {
  const battle = {
    id,
    stage:"qualifier-2",
    teamResults:[
      {teamId:"a",teamName:"Team A",placement:1,score:100},
      {teamId:"b",teamName:"Team B",placement:2,score:80},
      {teamId:"c",teamName:"Team C",placement:3,score:60},
      {teamId:"d",teamName:"Team D",placement:4,score:40}
    ],
    scores:[]
  };
  assert.equal(engine.validateBattle(battle).length, 0);
  assert.equal(engine.saveImportedBattle(battle).ok, true);
}
const secondQualifierRows = engine.stageTeams("qualifier-2");
assert.equal(secondQualifierRows.map(row => row.teamId).join(","), "c,d");
assert.ok(!secondQualifierRows.some(row => row.teamId === "a" || row.teamId === "b"));

const alice = engine.individualTotals().find(row => row.account === "alice");
assert.ok(alice);
assert.equal(alice.score, 135);
assert.equal(alice.battles, 3);
assert.deepEqual([...alice.teamIds].sort(), ["a","b"]);

const duplicateAccount = {
  id:"bad", stage:"qualifier-1", teamResults:[],
  scores:[
    {account:"Alice",score:1},
    {account:"alice",score:2}
  ]
};
assert.ok(engine.validateBattle(duplicateAccount).some(error => error.includes("Duplicate player account")));

const invalidPlacement = {
  id:"bad-placement", stage:"qualifier-1",
  teamResults:[{teamId:"x",placement:0,score:1}],
  scores:[]
};
assert.ok(engine.validateBattle(invalidPlacement).some(error => error.includes("Invalid placement")));

const invalidScheduledBattle = {
  id:"not-scheduled", stage:"qualifier-1", teamResults:[], scores:[]
};
assert.ok(engine.validateBattle(invalidScheduledBattle).some(error => error.includes("not scheduled")));

// Loading the website data must rebuild the engine so it uses the newly loaded schedule/results.
const engineBeforeDataLoad = window.UBWCEngine;
await window.loadUBWCData();
assert.notEqual(window.UBWCEngine, engineBeforeDataLoad);
const loadedFixtureBattle = {
  id: "test-battle-1",
  stage: "test-qualifier",
  teamResults: [{teamId:"loaded-team",teamName:"Loaded team",placement:1,score:42}],
  scores: [{account:"loaded-player",name:"Loaded player",teamId:"loaded-team",score:42}]
};
assert.equal(window.UBWCEngine.validateBattle(loadedFixtureBattle).length, 0);
assert.equal(window.UBWCEngine.saveImportedBattle(loadedFixtureBattle).ok, true);
assert.equal(window.UBWCEngine.stageResultStatus("test-qualifier").imported, 1);

console.log("PASS: battle validation and scheduled tournament ID checks");
console.log("PASS: provisional standings do not penalize results not imported yet");
console.log("PASS: completed qualifier uses last-place-plus-one penalty for missed Battles");
console.log("PASS: teams with one or two Battles remain eligible but do not get a missing-Battle advantage");
console.log("PASS: first-qualifier teams are excluded from the second qualifier");
console.log("PASS: tie ordering, player-account aggregation and team switching");
console.log("PASS: duplicate-account and invalid-placement rejection");
console.log("PASS: the standing engine is rebuilt after asynchronously loaded website data");
