import assert from "node:assert/strict";
import fs from "node:fs/promises";

const data = JSON.parse(await fs.readFile("data/tournaments.json", "utf8"));
const stages = data.schedule || [];
const parts = stages.flatMap(stage => (stage.parts || []).map(part => ({ stage, part })));

assert.equal(stages.length, 7, "The event should have seven tournament days.");
assert.ok(stages.every(stage => (stage.parts || []).length === 3),
  "Every stage day should contain exactly three Battles.");
assert.equal(parts.length, 21, "The public schedule should contain 21 Battles.");

assert.equal(data.eventStart, "2026-12-25");
assert.equal(data.eventEnd, "2027-01-02", "The event should now end after the third Final day.");
assert.deepEqual(stages.map(stage => stage.date), [
  "2026-12-25", "2026-12-27", "2026-12-29", "2026-12-30",
  "2026-12-31", "2027-01-01", "2027-01-02"
], "The schedule should leave 28 December free for the Lichess Winter Marathon.");
assert.ok(!stages.some(stage => stage.date === "2026-12-28"),
  "No UBWC stage may be scheduled on the Lichess Winter Marathon date.");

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
  assert.equal(stage.advancementMetric, "score",
    `${id} must use total official Lichess team score as the only ranking criterion.`);
}
assert.equal(stages.find(stage => stage.id === "qualifier-1").excludeQualifiedTeamsFromNextQualifier, true,
  "Teams qualified in the first qualifier must be excluded from qualifier two.");

for (const id of ["qualifier-1", "qualifier-2", "quarterfinals", "semifinals"]) {
  assert.equal(stages.find(stage => stage.id === id).advancementMetric, "score",
    `${id} must advance by combined official team score only.`);
}

assert.equal(data.timezone, "Europe/Berlin",
  "The stored tournament timezone must remain Europe/Berlin for the Lichess start-date updater.");
assert.equal(data.displayTimezone, "UTC",
  "Public website schedule and countdown times must be displayed in UTC.");

const dailySeries = data.format?.dailyBattle;
assert.equal(dailySeries?.name, "Best Ultra League",
  "The separate daily series must use its correct name.");
assert.equal(dailySeries?.displayStartTime, "12:00",
  "Best Ultra League must display its start time in UTC.");
assert.equal(dailySeries?.displayEndTime, "13:30",
  "Best Ultra League must display its end time in UTC.");

const expectedMainTimes = [
  { localStart: "14:40", localEnd: "16:10", utcStart: "13:40", utcEnd: "15:10" },
  { localStart: "16:20", localEnd: "17:50", utcStart: "15:20", utcEnd: "16:50" },
  { localStart: "18:00", localEnd: "19:30", utcStart: "17:00", utcEnd: "18:30" }
];
for (const stage of stages.filter(item => !item.id.startsWith("qualifier"))) {
  stage.parts.forEach((part, index) => {
    const expected = expectedMainTimes[index];
    assert.equal(part.startTime, expected.localStart,
      `Lichess local start time changed unexpectedly in ${stage.id}/${part.name}.`);
    assert.equal(part.endTime, expected.localEnd,
      `Lichess local end time changed unexpectedly in ${stage.id}/${part.name}.`);
    assert.equal(part.displayStartTime, expected.utcStart,
      `UTC display start time is incorrect in ${stage.id}/${part.name}.`);
    assert.equal(part.displayEndTime, expected.utcEnd,
      `UTC display end time is incorrect in ${stage.id}/${part.name}.`);
  });
}


const scheduleJs = await fs.readFile("js/schedule.js", "utf8");
const appJs = await fs.readFile("js/app.js", "utf8");
const indexHtml = await fs.readFile("index.html", "utf8");
assert.ok(appJs.includes('const eventTimeZone = tournamentData.timezone || "Europe/Berlin";'));
assert.ok(appJs.includes('const displayTimeZone = tournamentData.displayTimezone || "UTC";'));
assert.ok(appJs.includes('formatBattleStart(next.startTimestamp, displayTimeZone)'));
assert.ok(appJs.includes('formatEventDate(next.stage.date, displayTimeZone)'));
assert.ok(indexHtml.includes('js/app.js?v=20261219-utc-countdown'));

const scheduleHtml = await fs.readFile("schedule.html", "utf8");
assert.match(scheduleHtml, /Best Ultra League/);
assert.match(scheduleHtml, /12:00–13:30 UTC/);
assert.match(scheduleHtml, /13:40–15:10 UTC/);
assert.match(scheduleHtml, /15:20–16:50 UTC/);
assert.match(scheduleHtml, /17:00–18:30 UTC/);
assert.ok(!scheduleHtml.includes("Daily UltraBullet Battle"));
assert.match(scheduleHtml, /No UBWC stage is scheduled on 28 December, avoiding a direct conflict with another major chess event/);
assert.ok(!scheduleHtml.includes("All times are Europe/Berlin"));
assert.ok(scheduleJs.includes("Daily timetable (UTC)"));
assert.ok(scheduleJs.includes("The original Lichess start times are unchanged"));
assert.ok(scheduleJs.includes("The UBWC Team Champion is decided"));

const dates = stages.map(stage => stage.date);
assert.deepEqual(dates, dates.slice().sort(), "The schedule should be ordered by date.");

console.log("PASS: seven stage days and 21 scheduled Battles");
console.log("PASS: unique tournament IDs and matching Lichess URLs");
console.log("PASS: both qualifiers and knockout stages use total official team score only");
console.log("PASS: first-qualifier teams are excluded from qualifier two");
console.log("PASS: stage dates are ordered");
console.log("PASS: Best Ultra League name and all public schedule times are displayed in UTC");
