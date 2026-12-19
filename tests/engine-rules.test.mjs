// Rule checks for teams without players and for manual tie resolutions.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";

const source = await fs.readFile(new URL("../js/engine.js", import.meta.url), "utf8");
const schedule = {
  schedule: [{
    id: "qualifier-1", advance: 2, advancementMetric: "adjustedAveragePlacement",
    missingBattlePolicy: "zero-score-last-place-plus-one",
    parts: [{ id: "p1" }, { id: "p2" }, { id: "p3" }]
  }, {
    id: "qualifier-2", advance: 2, advancementMetric: "adjustedAveragePlacement",
    missingBattlePolicy: "zero-score-last-place-plus-one",
    parts: [{ id: "q1" }, { id: "q2" }, { id: "q3" }]
  }, {
    id: "quarterfinals", advance: 2, advancementMetric: "score",
    parts: [{ id: "k1" }, { id: "k2" }, { id: "k3" }]
  }]
};
function createEngine(battles, tieResolutions = {}) {
  const window = {
    UBWC_CONFIG: {},
    UBWC_DATA: { teams: [], players: [], results: { battles }, tournaments: schedule, tieResolutions }
  };
  vm.runInNewContext(source, { window });
  // Convert results from the vm context into plain objects of this realm,
  // so deepStrictEqual compares values rather than array prototypes.
  const plain = value => value === undefined ? value : JSON.parse(JSON.stringify(value));
  return Object.fromEntries(Object.entries(window.UBWCEngine)
    .map(([name, fn]) => [name, (...args) => plain(fn(...args))]));
}
const battle = (id, stage, rows) => ({
  id, stage, scores: [],
  teamResults: rows.map(([teamId, placement, score, participated]) => ({
    teamId, placement, score, ...(participated === false ? { participated: false } : {})
  }))
});

// --- A team that Lichess lists with score 0 but no player missed the Battle.
{
  const rows = [["a", 1, 300], ["b", 2, 200], ["c", 3, 100], ["x", 4, 0, false], ["y", 5, 0, false]];
  const engine = createEngine([
    battle("p1", "qualifier-1", rows),
    battle("p2", "qualifier-1", rows),
    battle("p3", "qualifier-1", [["a", 1, 300], ["b", 2, 200], ["x", 3, 50], ["c", 4, 0, false], ["y", 5, 0, false]])
  ]);
  const standings = engine.stageTeams("qualifier-1");
  assert.equal(standings.some(row => row.teamId === "y"), false, "a team that never played is not ranked");
  const c = standings.find(row => row.teamId === "c");
  const x = standings.find(row => row.teamId === "x");
  // c missed Part 3: last participating placement there is 3, so c gets 4.
  assert.deepEqual(c.battlePlacements, [3, 3, null]);
  assert.equal(c.adjustedAveragePlacement, (3 + 3 + 4) / 3);
  assert.equal(c.missingBattles, 1);
  // x missed Parts 1 and 2: last participating placement there is 3, so x gets 4 twice.
  assert.equal(x.adjustedAveragePlacement, (4 + 4 + 3) / 3);
  assert.equal(x.battles, 1);

  // Knockout stages keep such rows: a missed Battle contributes zero score.
  const ko = createEngine([
    battle("k1", "quarterfinals", [["a", 1, 300], ["b", 2, 0, false]]),
    battle("k2", "quarterfinals", [["a", 1, 300], ["b", 2, 100]]),
    battle("k3", "quarterfinals", [["a", 1, 300], ["b", 2, 100]])
  ]);
  const b = ko.stageTeams("quarterfinals").find(row => row.teamId === "b");
  assert.equal(b.score, 200);
  assert.equal(b.battles, 3);

  assert.deepEqual(
    engine.validateBattle(battle("p1", "qualifier-1", [["a", 1, 10, false]])),
    ["Team a is marked as not participating but has a non-zero score."]
  );
}

// --- Manual tie resolution at the qualification boundary.
{
  const rows = [["a", 1, 300], ["b", 2, 200], ["c", 2, 200], ["d", 4, 100]];
  const tied = [
    battle("k1", "quarterfinals", rows),
    battle("k2", "quarterfinals", rows),
    battle("k3", "quarterfinals", rows)
  ];
  let q = createEngine(tied).qualification("quarterfinals");
  assert.deepEqual(q.filter(r => r.tieAtCutoff).map(r => r.teamId), ["b", "c"]);
  assert.deepEqual(q.filter(r => r.qualified).map(r => r.teamId), ["a"]);

  q = createEngine(tied, { quarterfinals: { qualifiedTeamIds: ["a", "c"] } }).qualification("quarterfinals");
  assert.deepEqual(q.filter(r => r.qualified).map(r => r.teamId).sort(), ["a", "c"]);
  assert.equal(q.some(r => r.tieAtCutoff), false);
  assert.deepEqual(q.filter(r => r.manualTieResolution).map(r => r.teamId), ["b", "c"]);

  // Invalid decisions are ignored: dropping a clear qualifier, adding a
  // non-tied team, or choosing the wrong number of teams.
  for (const bad of [["b", "c"], ["a", "d"], ["a", "b", "c"], ["a"]]) {
    q = createEngine(tied, { quarterfinals: { qualifiedTeamIds: bad } }).qualification("quarterfinals");
    assert.deepEqual(q.filter(r => r.tieAtCutoff).map(r => r.teamId), ["b", "c"], "rejected: " + bad);
  }

  // A resolved first-qualifier tie also drives the exclusion from qualifier 2.
  const q1rows = [["a", 1, 300], ["b", 2, 200], ["c", 2, 200]];
  const engine = createEngine([
    battle("p1", "qualifier-1", q1rows), battle("p2", "qualifier-1", q1rows), battle("p3", "qualifier-1", q1rows),
    ...["q1", "q2", "q3"].map(id => battle(id, "qualifier-2", [["b", 1, 100], ["c", 2, 90], ["e", 3, 80]]))
  ], { "qualifier-1": { qualifiedTeamIds: ["a", "b"] } });
  assert.deepEqual(engine.stageTeams("qualifier-2").map(r => r.teamId), ["c", "e"]);
}

console.log("PASS: teams listed without players count as having missed a Qualifier Battle");
console.log("PASS: knockout stages keep non-participating rows with zero score");
console.log("PASS: a valid organizer tie decision resolves the cutoff; invalid decisions are ignored");
console.log("PASS: a resolved first-qualifier tie drives the second-qualifier exclusion");
