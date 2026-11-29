/**
 * UBWC test-only Lichess fixture runner.
 *
 * Fetches real public tournament results into memory, feeds them to the
 * Standing Engine, and prints aggregate checks. It NEVER writes data/results.json
 * and is not imported by any public website page.
 *
 * Run from the repository root:
 *   node tests/lichess-fixtures.test.mjs
 */
import fs from "node:fs/promises";
import vm from "node:vm";

const fixtures = [
  { id: "0WhJt0EZ" },
  { id: "WpHmULYT" },
  { id: "086csWSG" },
  { id: "aGYNkhu8" }
];

async function fetchJson(url) {
  const response = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "UBWC-2026 test runner (https://github.com/belive-in-jesus/ubwc-2026)" } });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.json();
}

async function fetchNdjson(url) {
  const response = await fetch(url, { headers: { Accept: "application/x-ndjson", "User-Agent": "UBWC-2026 test runner (https://github.com/belive-in-jesus/ubwc-2026)" } });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  const body = await response.text();
  return body.split(/\r?\n/).filter(Boolean).map((line, index) => {
    try { return JSON.parse(line); }
    catch { throw new Error(`Invalid NDJSON at line ${index + 1} from ${url}`); }
  });
}

function normalizeTeamId(value, knownIds) {
  const key = String(value || "").trim().toLowerCase();
  return knownIds.get(key) || "";
}

async function importFixture(fixture) {
  const base = `https://lichess.org/api/tournament/${fixture.id}`;
  const teamPayload = await fetchJson(`${base}/teams`);
  const teamRows = Array.isArray(teamPayload.teams) ? teamPayload.teams : [];
  if (!teamRows.length) throw new Error(`No team standings returned for ${fixture.id}`);
  for (const team of teamRows) {
    if (!team.id || !Number.isInteger(Number(team.rank)) || Number(team.rank) < 1 ||
        !Number.isFinite(Number(team.score)) || Number(team.score) < 0) {
      throw new Error(`Unexpected team row schema in ${fixture.id}`);
    }
  }

  const knownIds = new Map(teamRows.map(team => [String(team.id).toLowerCase(), String(team.id)]));
  const playerRows = await fetchNdjson(`${base}/results`);
  if (!playerRows.length) throw new Error(`No player results returned for ${fixture.id}`);

  return {
    id: fixture.id,
    stage: "qualifier-1",
    source: "test-only",
    teamResults: teamRows.map(team => ({
      teamId: String(team.id),
      teamName: String(team.id),
      placement: Number(team.rank),
      score: Number(team.score)
    })),
    scores: playerRows.map(player => ({
      account: String(player.username || ""),
      name: String(player.username || ""),
      teamId: normalizeTeamId(player.team, knownIds),
      score: Number(player.score)
    })).filter(player => player.account)
  };
}

async function main() {
  const tournaments = JSON.parse(await fs.readFile("data/tournaments.json", "utf8"));
  const engineSource = await fs.readFile("js/engine.js", "utf8");
  const testSchedule = structuredClone(tournaments);
  const qualifier = testSchedule.schedule.find(stage => stage.id === "qualifier-1");
  if (!qualifier) throw new Error("Schedule has no qualifier-1 stage.");

  // Four fixture events are treated as four in-memory test parts only.
  qualifier.parts = fixtures.map((fixture, index) => ({
    id: fixture.id,
    name: `TEST ${index + 1}`
  }));

  const window = {
    UBWC_CONFIG: {},
    UBWC_DATA: {
      teams: [],
      players: [],
      results: { schemaVersion: 3, battles: [] },
      tournaments: testSchedule
    }
  };
  vm.runInNewContext(engineSource, { window });
  const engine = window.UBWCEngine;

  const imported = [];
  for (const fixture of fixtures) {
    const battle = await importFixture(fixture);
    const errors = engine.validateBattle(battle);
    if (errors.length) throw new Error(`${fixture.id}: ${errors.join(" ")}`);
    const result = engine.saveImportedBattle(battle);
    if (!result.ok) throw new Error(`${fixture.id}: ${result.errors.join(" ")}`);
    imported.push({
      id: fixture.id,
      teams: battle.teamResults.length,
      players: battle.scores.length
    });
  }

  const teamStandings = engine.stageTeams("qualifier-1");
  const individualStandings = engine.individualTotals();
  const switchingAccounts = individualStandings.filter(row => row.teamIds.length > 1).length;

  console.log("UBWC TEST FIXTURES — NOT PRODUCTION DATA");
  for (const item of imported) {
    console.log(`✓ ${item.id} | ${item.teams} teams | ${item.players} player results`);
  }
  console.log(`Aggregated teams: ${teamStandings.length}`);
  console.log(`Unique player accounts: ${individualStandings.length}`);
  console.log(`Accounts seen with multiple teams: ${switchingAccounts}`);
  console.log(`In-memory battles: ${window.UBWC_DATA.results.battles.length}`);
  console.log("Production data/results.json was not read or modified.");
}

main().catch(error => {
  console.error("Fixture test failed:", error.message);
  process.exitCode = 1;
});
