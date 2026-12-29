import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const USER_AGENT = "UBWC-2026 automatic results importer (https://github.com/belive-in-jesus/ubwc-2026)";
const POLL_DELAY_MS = 1000;

const readJson = async path => JSON.parse(await fs.readFile(path, "utf8"));
const normalizeAccount = value => String(value || "").trim().replace(/^@/, "").toLowerCase();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function listUnimportedBattles(tournaments, results) {
  const importedIds = new Set((results?.battles || []).map(battle => String(battle.id)));
  return (tournaments?.schedule || []).flatMap(stage =>
    (stage.parts || [])
      .filter(part => part.id && !importedIds.has(String(part.id)))
      .map(part => ({ stage, part }))
  );
}

export function isTournamentFinished(info, scheduledId) {
  return !!info &&
    String(info.id || "") === String(scheduledId) &&
    info.isFinished === true;
}

export function assertValidBattle(battle, scheduledPart) {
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

export function buildBattle(stage, part, teams, playerRows) {
  if (!Array.isArray(teams) || !teams.length) {
    throw new Error("Lichess returned no team standings.");
  }
  if (!Array.isArray(playerRows) || !playerRows.length) {
    throw new Error("Lichess returned no player results.");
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
  return battle;
}

async function fetchResponse(url, accept, timeoutMs) {
  const response = await fetch(url, {
    headers: {
      Accept: accept,
      "User-Agent": USER_AGENT
    },
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!response.ok) {
    const error = new Error("Lichess returned HTTP " + response.status + " for " + url);
    error.status = response.status;
    error.retryAfter = response.headers.get("retry-after");
    throw error;
  }
  return response;
}

async function fetchJson(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetchResponse(url, "application/json", 30000);
      return await response.json();
    } catch (error) {
      const retryable = error.status === 429 || (error.status >= 500 && error.status < 600);
      if (!retryable || attempt === 3) throw error;
      const retryAfterSeconds = Number(error.retryAfter);
      const delay = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
        ? Math.min(retryAfterSeconds * 1000, 60000)
        : attempt * 5000;
      console.warn("Temporary Lichess API issue. Retrying in " + delay + " ms.");
      await sleep(delay);
    }
  }
}

async function fetchNdjson(url) {
  const response = await fetchResponse(url, "application/x-ndjson", 60000);
  const body = await response.text();
  return body.split(/\r?\n/).filter(Boolean).map((line, index) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new Error("Invalid Lichess player-results data at line " + (index + 1));
    }
  });
}

async function importFinishedBattle(stage, part) {
  const base = "https://lichess.org/api/tournament/" + part.id;
  const metadata = await fetchJson(base);

  if (!isTournamentFinished(metadata, part.id)) {
    return { imported: false, reason: "Lichess has not marked the tournament as finished." };
  }

  const teamPayload = await fetchJson(base + "/teams");
  const teams = Array.isArray(teamPayload.teams) ? teamPayload.teams : [];
  const playerRows = await fetchNdjson(base + "/results");
  const battle = buildBattle(stage, part, teams, playerRows);

  return { imported: true, battle };
}

async function main() {
  const tournaments = await readJson("data/tournaments.json");
  const current = await readJson("data/results.json");
  const pending = listUnimportedBattles(tournaments, current);

  console.log("UBWC automatic results check (scheduled Battle refresh)");
  console.log("Checked at UTC: " + new Date().toISOString());
  console.log("Scheduled Battles: " + (tournaments.schedule || []).reduce(
    (sum, stage) => sum + (stage.parts || []).length, 0
  ));
  console.log("Battles still awaiting import: " + pending.length);

  if (!pending.length) {
    console.log("All scheduled Battles already have saved results.");
    return;
  }

  const battles = Array.isArray(current.battles) ? [...current.battles] : [];
  const importedIds = new Set(battles.map(battle => String(battle.id)));
  const failures = [];

  for (const { stage, part } of pending) {
    if (importedIds.has(String(part.id))) continue;

    try {
      const result = await importFinishedBattle(stage, part);
      if (!result.imported) {
        console.log("WAITING " + part.id + " (" + stage.name + " / " + part.name + "): " + result.reason);
      } else {
        battles.push(result.battle);
        importedIds.add(String(part.id));
        const mappedPlayers = result.battle.scores.filter(player => player.teamId).length;
        console.log(
          "IMPORTED " + part.id + " (" + stage.name + " / " + part.name + ")" +
          " | teams: " + result.battle.teamResults.length +
          " | players: " + result.battle.scores.length +
          " | team matches: " + mappedPlayers + "/" + result.battle.scores.length
        );
      }
    } catch (error) {
      failures.push({ id: part.id, message: error.message });
      console.warn("RETRY LATER " + part.id + " (" + stage.name + " / " + part.name + "): " + error.message);
    }

    // Keep requests comfortably spaced; the next scheduled poll will retry unfinished or failed events.
    await sleep(POLL_DELAY_MS);
  }

  const newlyImported = battles.length - (current.battles || []).length;
  if (newlyImported > 0) {
    const output = {
      ...current,
      schemaVersion: 3,
      battles
    };
    await fs.writeFile("data/results.json", JSON.stringify(output, null, 2) + "\n", "utf8");
    console.log("Saved " + newlyImported + " new Battle(s). Total saved: " + battles.length + ".");
  } else {
    console.log("No finished Battles were ready for import.");
  }

  if (failures.length) {
    console.warn(failures.length + " event(s) could not be checked and will be retried on the next poll.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error("UBWC automatic results check failed:", error.message);
    process.exitCode = 1;
  });
}
