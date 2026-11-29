import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";

const schedule = {
  schedule: [{
    id: "qualifier-1",
    name: "Test qualifier",
    advance: 2,
    parts: [{id:"p1"},{id:"p2"},{id:"p3"}]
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
vm.runInNewContext(source, { window });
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

for (const battle of fixtures) {
  assert.equal(engine.validateBattle(battle).length, 0, `Validation failed for ${battle.id}`);
  assert.equal(engine.saveImportedBattle(battle).ok, true);
}

const rows = engine.stageTeams("qualifier-1");
assert.equal(rows.map(row => row.teamId).join(","), "a,d,b,c");
assert.equal(rows[0].averagePlacement, 1);
assert.equal(rows[0].score, 200);
assert.equal(rows.find(row => row.teamId === "a").battles, 2);
assert.equal(rows.find(row => row.teamId === "a").complete, false);
assert.equal(rows.find(row => row.teamId === "d").battles, 1);
assert.equal(rows.find(row => row.teamId === "d").complete, false);

const qualified = engine.qualification("qualifier-1");
assert.equal(qualified.filter(row => row.qualified).map(row => row.teamId).join(","), "a,d");
assert.equal(qualified.find(row => row.teamId === "d").qualified, true);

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

console.log("PASS: battle validation");
console.log("PASS: team standings sorted by average placement, then team score");
console.log("PASS: qualification cutoff with teams participating in only one or two Battles");
console.log("PASS: case-insensitive account aggregation and team switching");
console.log("PASS: duplicate-account and invalid-placement rejection");
