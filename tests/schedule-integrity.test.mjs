import assert from "node:assert/strict";
import fs from "node:fs/promises";

const data = JSON.parse(await fs.readFile("data/tournaments.json", "utf8"));
const stages = data.schedule || [];
const parts = stages.flatMap(stage => (stage.parts || []).map(part => ({ stage, part })));

assert.equal(stages.length, 7, "The event should have seven tournament days.");
assert.ok(stages.every(stage => (stage.parts || []).length === 3),
  "Every stage day should contain exactly three Battles.");
assert.equal(parts.length, 21, "The public schedule should contain 21 Battles.");

const ids = parts.map(({part}) => part.id);
assert.equal(new Set(ids).size, ids.length, "Every scheduled Lichess tournament ID must be unique.");

for (const {stage,part} of parts) {
  assert.ok(part.id && /^[A-Za-z0-9]+$/.test(part.id),
    `Invalid tournament ID in ${stage.id}/${part.name}.`);
  assert.equal(part.url, `https://lichess.org/tournament/${part.id}`,
    `Tournament URL does not match the stored ID in ${stage.id}/${part.name}.`);
}

for (const id of ["qualifier-1","qualifier-2"]) {
  const stage = stages.find(item => item.id === id);
  assert.ok(stage, `Missing ${id}.`);
  assert.equal(stage.advance, 10, `${id} should advance ten teams.`);
  assert.equal(stage.missingBattlePolicy, "zero-score-last-place-plus-one",
    `${id} must use the agreed missing-Battle policy.`);
}
assert.equal(stages.find(stage => stage.id === "qualifier-1").excludeQualifiedTeamsFromNextQualifier, true,
  "Teams qualified in the first qualifier must be excluded from qualifier two.");

for (const id of ["qualifier-1", "qualifier-2"]) {
  assert.equal(stages.find(stage => stage.id === id).advancementMetric, "adjustedAveragePlacement",
    `${id} must use the official adjusted-average placement metric.`);
}
for (const id of ["quarterfinals", "semifinals"]) {
  assert.equal(stages.find(stage => stage.id === id).advancementMetric, "score",
    `${id} must advance by combined official team score.`);
}


const dates = stages.map(stage => stage.date);
assert.deepEqual(dates, dates.slice().sort(), "The schedule should be ordered by date.");

console.log("PASS: seven stage days and 21 scheduled Battles");
console.log("PASS: unique tournament IDs and matching Lichess URLs");
console.log("PASS: both qualifiers use the configured missing-Battle rule");
console.log("PASS: first-qualifier teams are excluded from qualifier two");
console.log("PASS: stage dates are ordered");
