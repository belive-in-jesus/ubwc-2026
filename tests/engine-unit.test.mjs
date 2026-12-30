import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";

const schedule = {
  schedule: [{
    id: "qualifier-1",
    name: "Test qualifier",
    advance: 2,
    advancementMetric: "score",
    parts: [{id:"p1"},{id:"p2"},{id:"p3"}]
  },{
    id: "qualifier-2",
    name: "Test second qualifier",
    advance: 2,
    advancementMetric: "score",
    parts: [{id:"q1"},{id:"q2"},{id:"q3"}]
  },{
    id: "quarterfinals",
    name: "Test quarterfinals",
    advance: 2,
    advancementMetric: "score",
    parts: [{id:"qf1"},{id:"qf2"},{id:"qf3"}]
  },{
    id: "semifinals",
    name: "Test semifinals",
    advance: 2,
    advancementMetric: "score",
    parts: [{id:"sf1"},{id:"sf2"},{id:"sf3"}]
  },{
    id: "finals-day-1",
    parts: [{id:"f11"},{id:"f12"},{id:"f13"}]
  },{
    id: "finals-day-2",
    parts: [{id:"f21"},{id:"f22"},{id:"f23"}]
  },{
    id: "finals-day-3",
    parts: [{id:"f31"},{id:"f32"},{id:"f33"}]
  }]
};
const window = {
  UBWC_CONFIG: {},
  UBWC_DATA: {
    teams: [],
    players: [],
    results: { schemaVersion: 3, battles: [] },
    tournaments: schedule,
    elimination: { currentTeamIds: ["finalA", "finalB", "finalC"] }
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
  },
  "./data/elimination.json": { currentTeamIds: ["loaded-final-team"] }
};
vm.runInNewContext(source, {
  window,
  fetch: async url => ({
    ok: true,
    json: async () => reloadedData[url]
  })
});
const engine = window.UBWCEngine;

// The approved final roster appears immediately, even before any Final result
// has been imported. With no scored Battles there is no provisional rank yet.
const unstartedFinalProgress = engine.finalProgress();
assert.equal(unstartedFinalProgress.importedBattles, 0);
assert.equal(unstartedFinalProgress.expectedBattles, 9);
assert.equal(unstartedFinalProgress.completedDays, 0);
assert.equal(unstartedFinalProgress.complete, false);
const unstartedFinalRows = engine.finalTeams();
assert.equal(unstartedFinalRows.length, 3);
assert.equal(Array.from(unstartedFinalRows, row => row.teamId).sort().join(","), "finalA,finalB,finalC");
assert.equal(unstartedFinalRows.every(row => row.score === 0 && row.rank === null), true);
assert.equal(unstartedFinalRows.every(row => row.hasFinalResults === false), true);

const fixtures = [
  {
    id:"p1", stage:"qualifier-1",
    teamResults:[
      {teamId:"a",teamName:"Team A",placement:1,score:100},
      {teamId:"b",teamName:"Team B",placement:2,score:80},
      {teamId:"c",teamName:"Team C",placement:3,score:60},
      {teamId:"d",teamName:"Team D",placement:4,score:300}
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

// Before the third import, totals are provisional because remaining Battles
// may still add points. Any unplayed Battle is always worth zero points.
for (const battle of fixtures.slice(0, 2)) {
  assert.equal(engine.validateBattle(battle).length, 0, `Validation failed for ${battle.id}`);
  assert.equal(engine.saveImportedBattle(battle).ok, true);

  if (battle.id === "p1") {
    const partOneStatus = engine.stageResultStatus("qualifier-1");
    assert.equal(partOneStatus.imported, 1);
    assert.equal(partOneStatus.expected, 3);
    assert.equal(partOneStatus.complete, false);
    const partOneRows = engine.qualification("qualifier-1");
    assert.equal(partOneRows.length, 4);
    assert.equal(partOneRows.every(row => row.stageResultsComplete === false), true);
    assert.equal(partOneRows.find(row => row.teamId === "a").averagePlacement, 1);
    assert.equal(window.UBWC_DATA.results.battles.length, 1);
  }
}
assert.deepEqual(
  window.UBWC_DATA.results.battles.map(battle => battle.id).sort(),
  ["p1", "p2"]
);
const provisional = engine.stageTeams("qualifier-1");
assert.equal(provisional.every(row => row.stageResultsComplete === false), true);
assert.equal(provisional.find(row => row.teamId === "d").averagePlacement, 4);
assert.equal(provisional.find(row => row.teamId === "d").score, 300);
assert.equal(provisional[0].teamId, "d");
assert.equal(engine.qualification("qualifier-1").find(row => row.teamId === "d").qualified, true);

// Once all three result files are imported, teams are ranked by the sum of
// official Lichess team points. A missed Battle adds zero points and no
// placement penalty; placements remain informational only.
const third = fixtures[2];
assert.equal(engine.validateBattle(third).length, 0);
assert.equal(engine.saveImportedBattle(third).ok, true);

const rows = engine.stageTeams("qualifier-1");
assert.equal(rows.every(row => row.stageResultsComplete === true), true);
assert.equal(rows.map(row => row.teamId).join(","), "d,b,a,c");
assert.equal(rows[0].score, 300);
assert.equal(rows.find(row => row.teamId === "b").score, 240);
assert.equal(rows.find(row => row.teamId === "a").score, 200);
assert.equal(rows.find(row => row.teamId === "c").score, 180);
assert.equal(rows.find(row => row.teamId === "a").battles, 2);
assert.equal(rows.find(row => row.teamId === "a").missingBattles, 1);
assert.equal(rows.find(row => row.teamId === "a").battlePlacements.join(","), "1,1,");
assert.equal(rows.find(row => row.teamId === "d").averagePlacement, 4);
assert.equal(rows.find(row => row.teamId === "d").score, 300);
assert.equal(rows.find(row => row.teamId === "d").missingBattles, 2);

const qualified = engine.qualification("qualifier-1");
assert.equal(qualified.filter(row => row.qualified).map(row => row.teamId).join(","), "d,b");
assert.equal(qualified.find(row => row.teamId === "d").qualified, true);
assert.equal(qualified.find(row => row.teamId === "a").qualified, false);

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
assert.equal(secondQualifierRows.map(row => row.teamId).join(","), "a,c");
assert.ok(!secondQualifierRows.some(row => row.teamId === "d" || row.teamId === "b"));

// Quarterfinals are ranked by summed official Lichess team score, not by placements.
for (const id of ["qf1", "qf2", "qf3"]) {
  const battle = {
    id,
    stage: "quarterfinals",
    teamResults: [
      {teamId:"placementLeader",teamName:"Placement Leader",placement:1,score:20},
      {teamId:"scoreLeader",teamName:"Score Leader",placement:2,score:100},
      {teamId:"middle",teamName:"Middle",placement:3,score:50}
    ],
    scores: []
  };
  assert.equal(engine.validateBattle(battle).length, 0);
  assert.equal(engine.saveImportedBattle(battle).ok, true);
}
const quarterfinalRows = engine.qualification("quarterfinals");
assert.equal(quarterfinalRows.map(row => row.teamId).join(","), "scoreLeader,middle,placementLeader");
assert.equal(quarterfinalRows.filter(row => row.qualified).map(row => row.teamId).join(","), "scoreLeader,middle");

// Semifinal ties exactly at the advancement boundary must be held for organizer review.
for (const id of ["sf1", "sf2", "sf3"]) {
  const battle = {
    id,
    stage: "semifinals",
    teamResults: [
      {teamId:"semiA",teamName:"Semi A",placement:4,score:100},
      {teamId:"semiB",teamName:"Semi B",placement:1,score:60},
      {teamId:"semiC",teamName:"Semi C",placement:2,score:60},
      {teamId:"semiD",teamName:"Semi D",placement:3,score:10}
    ],
    scores: []
  };
  assert.equal(engine.validateBattle(battle).length, 0);
  assert.equal(engine.saveImportedBattle(battle).ok, true);
}
const semifinalRows = engine.qualification("semifinals");
assert.equal(semifinalRows[0].teamId, "semiA");
assert.equal(semifinalRows.find(row => row.teamId === "semiA").qualified, true);
for (const id of ["semiB", "semiC"]) {
  const row = semifinalRows.find(item => item.teamId === id);
  assert.equal(row.tieAtCutoff, true);
  assert.equal(row.qualified, false);
}

// The Team Champion is ranked by the sum of all nine final Battle scores.
for (const stage of schedule.schedule.filter(item => /^finals-day-/.test(item.id))) {
  for (const part of stage.parts) {
    const battle = {
      id: part.id,
      stage: stage.id,
      teamResults: [
        {teamId:"finalA",teamName:"Final A",placement:2,score:10},
        {teamId:"finalB",teamName:"Final B",placement:1,score:6},
        {teamId:"finalC",teamName:"Final C",placement:3,score:10}
      ],
      scores: [
        {account:"individualA",name:"Individual A",score:8},
        {account:"individualB",name:"Individual B",score:8}
      ]
    };
    assert.equal(engine.validateBattle(battle).length, 0);
    assert.equal(engine.saveImportedBattle(battle).ok, true);

    const progress = engine.finalProgress();
    if (part.id === "f11") {
      assert.equal(progress.importedBattles, 1);
      assert.equal(progress.completedDays, 0);
      assert.equal(progress.complete, false);
      assert.equal(engine.finalTeams().find(row => row.teamId === "finalA").score, 10);
    }
    if (part.id === "f13") {
      assert.equal(progress.importedBattles, 3);
      assert.equal(progress.completedDays, 1);
      assert.equal(progress.byDay[0].complete, true);
    }
  }
}
const finalProgress = engine.finalProgress();
assert.equal(finalProgress.importedBattles, 9);
assert.equal(finalProgress.expectedBattles, 9);
assert.equal(finalProgress.completedDays, 3);
assert.equal(finalProgress.expectedDays, 3);
assert.equal(finalProgress.complete, true);
const finalRows = engine.finalTeams();
assert.equal(finalRows[0].teamId, "finalA");
assert.equal(finalRows.length, 3);
assert.equal(finalRows.find(row => row.teamId === "finalA").finalResultsComplete, true);
assert.equal(finalRows.find(row => row.teamId === "finalA").finalBattlesImported, 9);
assert.equal(finalRows.find(row => row.teamId === "finalA").finalDaysCompleted, 3);
assert.equal(finalRows.find(row => row.teamId === "finalA").score, 90);
assert.equal(finalRows.find(row => row.teamId === "finalA").battles, 9);
assert.equal(finalRows.find(row => row.teamId === "finalB").score, 54);
assert.equal(finalRows.find(row => row.teamId === "finalA").rank, 1);
assert.equal(finalRows.find(row => row.teamId === "finalC").rank, 1);
assert.equal(finalRows.find(row => row.teamId === "finalA").tieForFirst, true);
assert.equal(finalRows.find(row => row.teamId === "finalC").tieForFirst, true);
assert.equal(finalRows.find(row => row.teamId === "finalB").rank, 3);

const individualA = engine.individualTotals().find(row => row.account === "individuala");
const individualB = engine.individualTotals().find(row => row.account === "individualb");
assert.equal(individualA.score, 72);
assert.equal(individualB.score, 72);
assert.equal(individualA.rank, individualB.rank);
assert.equal(individualA.tieForFirst, false);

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
assert.equal(Array.from(window.UBWCEngine.finalTeams(), row => row.teamId).join(","), "loaded-final-team");
assert.equal(window.UBWCEngine.finalTeams()[0].rank, null);

console.log("PASS: battle validation and scheduled tournament ID checks");
console.log("PASS: provisional standings do not penalize results not imported yet");
console.log("PASS: qualifiers rank only by total team score; missed Battles add zero points");
console.log("PASS: teams with one or two Battles remain eligible but do not get a missing-Battle advantage");
console.log("PASS: first-qualifier teams are excluded from the second qualifier");
console.log("PASS: quarterfinals rank by total official team score, not battle placements");
console.log("PASS: semifinal cutoff ties are flagged for manual review");
console.log("PASS: all approved finalists appear before the first Final result is imported");
console.log("PASS: provisional Final standings track imported Battles and completed days");
console.log("PASS: final team ranking sums all nine final Battles");
console.log("PASS: a tie for the Team Champion title shares first place and is flagged for review");
console.log("PASS: equal individual totals share the same competition rank");
console.log("PASS: tie ordering, player-account aggregation and team switching");
console.log("PASS: duplicate-account and invalid-placement rejection");
console.log("PASS: the standing engine is rebuilt after asynchronously loaded website data");
