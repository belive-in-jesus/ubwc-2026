import assert from "node:assert/strict";
import {
  buildBattle,
  isTournamentFinished,
  listUnimportedBattles
} from "../scripts/auto-import-finished-battles.mjs";

const tournaments = {
  schedule: [
    {
      id: "qualifier-1",
      name: "First Qualifier",
      parts: [
        { id: "part1", name: "Part 1" },
        { id: "part2", name: "Part 2" },
        { id: "part3", name: "Part 3" }
      ]
    },
    {
      id: "quarterfinals",
      name: "Quarterfinals",
      parts: [{ id: "qf1", name: "Part 1" }]
    }
  ]
};
const results = {
  battles: [{ id: "part1", stage: "qualifier-1", teamResults: [], scores: [] }]
};

const pending = listUnimportedBattles(tournaments, results);
assert.deepEqual(
  pending.map(({stage, part}) => stage.id + "/" + part.id),
  ["qualifier-1/part2", "qualifier-1/part3", "quarterfinals/qf1"]
);

assert.equal(isTournamentFinished({ id: "part2", isFinished: true }, "part2"), true);
assert.equal(isTournamentFinished({ id: "part2", isFinished: false }, "part2"), false);
assert.equal(isTournamentFinished({ id: "part2" }, "part2"), false);
assert.equal(isTournamentFinished({ id: "wrong-id", isFinished: true }, "part2"), false);
assert.equal(isTournamentFinished(null, "part2"), false);

const stage = { id: "qualifier-1", name: "First Qualifier" };
const part = { id: "part2", name: "Part 2" };
const battle = buildBattle(stage, part, [
  {
    id: "team-a",
    name: "Team A",
    rank: 1,
    score: 100,
    players: [{ user: { id: "Alice", name: "Alice" } }]
  },
  {
    id: "team-b",
    name: "Team B",
    rank: 2,
    score: 80,
    players: [{ user: { id: "Bob", name: "Bob" } }]
  }
], [
  { username: "Alice", team: "Team A", score: 60 },
  { username: "Bob", team: "team-b", score: 40 }
]);

assert.equal(battle.id, "part2");
assert.equal(battle.stage, "qualifier-1");
assert.equal(battle.teamResults.length, 2);
assert.equal(battle.scores.length, 2);
assert.equal(battle.scores.every(player => player.teamId), true);
assert.equal(battle.scores.find(player => player.account === "Alice").teamId, "team-a");
assert.equal(battle.scores.find(player => player.account === "Bob").teamId, "team-b");

assert.throws(
  () => buildBattle(stage, part, [
    { id: "team-a", rank: 1, score: 100 },
    { id: "team-a", rank: 2, score: 80 }
  ], [{ username: "Alice", score: 10 }]),
  /duplicate team ID/i
);

assert.throws(
  () => buildBattle(stage, part, [
    { id: "team-a", rank: 1, score: 100 }
  ], [
    { username: "Alice", score: 10 },
    { username: "alice", score: 8 }
  ]),
  /duplicate player account/i
);

console.log("PASS: already imported Battles are skipped and all other schedule entries are monitored");
console.log("PASS: import requires the exact scheduled ID and Lichess isFinished=true");
console.log("PASS: finished Battle rows are mapped and validated");
console.log("PASS: duplicate teams and player accounts are rejected");
