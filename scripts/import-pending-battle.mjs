import fs from "node:fs/promises";

const readJson = async path => JSON.parse(await fs.readFile(path, "utf8"));
const normalizeAccount = value => String(value || "").trim().replace(/^@/, "").toLowerCase();

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) {
    throw new Error("Lichess returned HTTP " + response.status + " for " + url);
  }
  return response.json();
}

async function fetchNdjson(url) {
  const response = await fetch(url, {
    headers: { Accept: "application/x-ndjson" },
    signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) {
    throw new Error("Lichess returned HTTP " + response.status + " for " + url);
  }
  const body = await response.text();
  return body.split(/\r?\n/).filter(Boolean).map((line, index) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new Error("Invalid Lichess player-results data at line " + (index + 1));
    }
  });
}

function assertValidBattle(battle, scheduledPart) {
  if (!battle.id || battle.id !== scheduledPart.id) {
    throw new Error("Imported tournament ID does not match the official schedule.");
  }
  if (!Array.isArray(battle.teamResults) || battle.teamResults.length === 0) {
    throw new Error("Lichess returned no team standings.");
  }
  if (!Array.isArray(battle.scores) || battle.scores.length === 0) {
    throw new Error("Lichess returned no player results.");
  }

  const teamIds = new Set();
  for (const row of battle.teamResults) {
    if (!row.teamId || teamIds.has(row.teamId)) {
      throw new Error("Missing or duplicate team ID in Lichess standings.");
    }
    teamIds.add(row.teamId);
    if (!Number.isInteger(row.placement) || row.placement < 1) {
      throw new Error("Invalid team placement for " + row.teamId + ".");
    }
    if (!Number.isFinite(row.score) || row.score < 0) {
      throw new Error("Invalid team score for " + row.teamId + ".");
    }
  }

  const accounts = new Set();
  for (const row of battle.scores) {
    const account = normalizeAccount(row.account);
    if (!account || accounts.has(account)) {
      throw new Error("Missing or duplicate player account in Lichess results.");
    }
    accounts.add(account);
    if (!Number.isFinite(row.score) || row.score < 0) {
      throw new Error("Invalid player score for account " + account + ".");
    }
  }
}

async function main() {
  const pending = await readJson("data/pending-import.json");
  const tournaments = await readJson("data/tournaments.json");
  const current = await readJson("data/results.json");

  const stage = (tournaments.schedule || []).find(item => item.id === pending.stageId);
  if (!stage) {
    throw new Error("Unknown stage in data/pending-import.json: " + pending.stageId);
  }
  const part = (stage.parts || []).find(item => item.id === pending.tournamentId);
  if (!part) {
    throw new Error("Tournament ID is not scheduled in the selected stage.");
  }
  if (pending.tournamentId !== "rxkv3IfU" || pending.stageId !== "qualifier-1") {
    throw new Error("This one-time automated importer is currently restricted to the approved 1st Qualifier Part 1.");
  }

  const base = "https://lichess.org/api/tournament/" + part.id;
  const teamPayload = await fetchJson(base + "/teams");
  const teams = Array.isArray(teamPayload.teams) ? teamPayload.teams : [];
  if (!teams.length) {
    throw new Error("No team standings returned. The tournament may not have finished.");
  }

  const aliases = new Map();
  const teamMembers = new Map();
  for (const team of teams) {
    const id = String(team.id || "");
    const placement = Number(team.rank);
    const score = Number(team.score);
    if (!id || !Number.isInteger(placement) || placement < 1 ||
        !Number.isFinite(score) || score < 0) {
      throw new Error("Unexpected team standings data from Lichess.");
    }
    aliases.set(id.trim().toLowerCase(), id);
    if (team.name) aliases.set(String(team.name).trim().toLowerCase(), id);

    for (const member of (Array.isArray(team.players) ? team.players : [])) {
      const user = member?.user || {};
      const account = normalizeAccount(user.id || user.name);
      if (!account) continue;
      if (!teamMembers.has(account)) teamMembers.set(account, id);
      else if (teamMembers.get(account) !== id) teamMembers.set(account, null);
    }
  }

  const playerRows = await fetchNdjson(base + "/results");
  const battle = {
    id: part.id,
    stage: stage.id,
    teamResults: teams.map(team => ({
      teamId: String(team.id),
      teamName: String(team.name || team.id),
      placement: Number(team.rank),
      score: Number(team.score)
    })),
    scores: playerRows.map(player => {
      const account = String(player.username || "");
      const resultTeamId = aliases.get(String(player.team || "").trim().toLowerCase()) || "";
      const rosterTeamId = teamMembers.get(normalizeAccount(account)) || "";
      const teamId = resultTeamId && rosterTeamId && resultTeamId !== rosterTeamId
        ? ""
        : (rosterTeamId || resultTeamId);
      return {
        account,
        name: account,
        teamId,
        score: Number(player.score)
      };
    })
  };

  assertValidBattle(battle, part);

  const battles = Array.isArray(current.battles) ? current.battles : [];
  const existingIndex = battles.findIndex(item => item.id === battle.id);
  if (existingIndex >= 0) battles[existingIndex] = battle;
  else battles.push(battle);

  const output = {
    ...current,
    schemaVersion: 3,
    battles
  };
  await fs.writeFile("data/results.json", JSON.stringify(output, null, 2) + "\n", "utf8");

  const mappedPlayers = battle.scores.filter(player => player.teamId).length;
  console.log("Validated and imported " + battle.id + " (" + stage.name + ").");
  console.log("Team results: " + battle.teamResults.length);
  console.log("Player results: " + battle.scores.length);
  console.log("Player team matches: " + mappedPlayers + "/" + battle.scores.length);
  console.log("Total saved Battles: " + battles.length);
}

main().catch(error => {
  console.error("UBWC Lichess import failed:", error.message);
  process.exitCode = 1;
});
