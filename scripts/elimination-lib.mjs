import fs from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { createHash } from "node:crypto";

export async function loadProject(root) {
  const read = async file => JSON.parse(await fs.readFile(path.join(root, file), "utf8"));
  const [config, teams, players, results, tournaments, elimination] = await Promise.all([
    read("data/config.json"),
    read("data/teams.json"),
    read("data/players.json"),
    read("data/results.json"),
    read("data/tournaments.json"),
    read("data/elimination.json")
  ]);
  const window = {
    UBWC_CONFIG: config,
    UBWC_DATA: {
      teams: teams.teams || [],
      players: players.players || [],
      results,
      tournaments,
      tieResolutions: elimination?.tieResolutions || {}
    }
  };
  const engineSource = await fs.readFile(path.join(root, "js/engine.js"), "utf8");
  vm.runInNewContext(engineSource, { window });
  return { root, config, teams, players, results, tournaments, elimination, engine: window.UBWCEngine };
}

function stageById(project, stageId) {
  return project.tournaments.schedule.find(stage => stage.id === stageId) || null;
}

function stableTeamRows(battle) {
  return (battle.teamResults || []).map(row => ({
    teamId: String(row.teamId || ""),
    placement: Number(row.placement),
    score: Number(row.score)
  })).sort((a, b) => a.teamId.localeCompare(b.teamId));
}

export function readExistingTeamBattleConfig(info) {
  const battle = info?.teamBattle;
  const rawTeams = battle?.teams;
  if (!battle || !rawTeams || typeof rawTeams !== "object") return null;

  // Lichess's tournament detail JSON serializes teamBattle.teams as an
  // object keyed by team ID, while some API views may expose an ID array.
  const teamIds = Array.isArray(rawTeams)
    ? rawTeams.map(value => String(value || ""))
    : Object.keys(rawTeams);
  if (!teamIds.length || teamIds.some(id => !id) ||
      new Set(teamIds).size !== teamIds.length) return null;

  const nbLeaders = Number(battle.nbLeaders);
  if (!Number.isInteger(nbLeaders) || nbLeaders < 1) return null;
  return { teamIds: teamIds.sort(), nbLeaders };
}

export function readExistingTeamRoster(info) {
  const config = readExistingTeamBattleConfig(info);
  if (!config) return null;
  const rawTeams = info.teamBattle.teams;
  const names = new Map();

  if (Array.isArray(rawTeams)) {
    for (const item of rawTeams) {
      if (item && typeof item === "object") {
        const id = String(item.id || item.teamId || "");
        const name = String(item.name || item.team?.name || item.teamName || "");
        if (id) names.set(id, name);
      }
    }
  } else {
    for (const [id, value] of Object.entries(rawTeams)) {
      let name = "";
      if (Array.isArray(value)) name = String(value[0] || "");
      else if (value && typeof value === "object") {
        name = String(value.name || value.team?.name || value.teamName || "");
      } else if (typeof value === "string") {
        name = value;
      }
      names.set(id, name);
    }
  }

  return config.teamIds.map(id => ({ id, name: names.get(id) || id }));
}

export function fingerprintTeamIds(teamIds) {
  return createHash("sha256")
    .update(JSON.stringify([...new Set((teamIds || []).map(String))].sort()))
    .digest("hex");
}

export function assertOfficialTeamResultsMatch(tournamentId, importedBattle, officialRows) {
  if (!Array.isArray(officialRows) || !Array.isArray(importedBattle?.teamResults)) {
    throw new Error("Missing team-result arrays for " + tournamentId + ".");
  }
  const officialById = new Map(officialRows.map(row => [String(row.id || ""), row]));
  const importedById = new Map(importedBattle.teamResults.map(row => [String(row.teamId || ""), row]));
  if (officialById.size !== officialRows.length || importedById.size !== importedBattle.teamResults.length) {
    throw new Error("Duplicate or missing team IDs in official/imported results for " + tournamentId + ".");
  }
  if (officialById.size !== importedById.size) {
    throw new Error("Imported team count does not match the official Lichess team standings for " + tournamentId + ".");
  }
  for (const [teamId, official] of officialById) {
    const local = importedById.get(teamId);
    if (!local ||
        Number(local.placement) !== Number(official.rank) ||
        Number(local.score) !== Number(official.score)) {
      throw new Error(
        "Team-result mismatch for " + teamId + " in " + tournamentId +
        ". No team list will be changed. Re-import the official results."
      );
    }
  }
  return true;
}

export function fingerprintStages(project, stageIds) {
  const parts = [];
  for (const stageId of stageIds) {
    const stage = stageById(project, stageId);
    if (!stage) throw new Error("Unknown fingerprint stage: " + stageId);
    for (const part of stage.parts || []) {
      const battle = project.results.battles.find(item => item.id === part.id);
      if (!battle || battle.stage !== stageId) {
        throw new Error("Cannot fingerprint incomplete battle " + part.id + ".");
      }
      parts.push({
        stageId,
        tournamentId: part.id,
        teamResults: stableTeamRows(battle)
      });
    }
  }
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

// Validates an organizer's tie decision for one stage. The engine applies a
// structurally valid decision; here it must additionally be signed off and
// locked to the exact current results of that stage.
export function assertTieResolution(project, stageId, rows) {
  const resolution = project.elimination?.tieResolutions?.[stageId];
  if (rows.some(row => row.tieAtCutoff)) {
    throw new Error(
      "A tie exists at the qualification boundary in " + stageId + ". Manual resolution is required: " +
      "record the decision in data/elimination.json under tieResolutions[\"" + stageId + "\"] " +
      "(qualifiedTeamIds, approvedBy, approvedAt, resultsFingerprint). " +
      "Clearly qualified: " + rows.filter(row => row.qualified).map(row => row.teamId).join(", ") +
      ". Tied for the remaining place(s): " + rows.filter(row => row.tieAtCutoff).map(row => row.teamId).join(", ") +
      ". resultsFingerprint: " + fingerprintStages(project, [stageId]) + "." +
      (resolution ? " The recorded decision is invalid: it must keep every clearly qualified team, " +
        "add only tied teams and contain exactly the number of advancing teams." : "")
    );
  }
  if (!rows.some(row => row.manualTieResolution)) return null;
  const fingerprint = fingerprintStages(project, [stageId]);
  if (!String(resolution?.approvedBy || "").trim() ||
      !Number.isFinite(Date.parse(resolution?.approvedAt))) {
    throw new Error("The tie resolution for " + stageId + " is missing an organizer name or a valid timestamp.");
  }
  if (resolution.resultsFingerprint !== fingerprint) {
    throw new Error(
      "The tie resolution for " + stageId + " does not match the current results fingerprint (" +
      fingerprint + "). Results changed after the decision; manual re-approval is required."
    );
  }
  return { stageId, fingerprint, qualifiedTeamIds: resolution.qualifiedTeamIds.map(String).sort() };
}

export function computeQualifierStageSelection(project, stageId) {
  const stage = stageById(project, stageId);
  if (!stage || !Number.isInteger(Number(stage.advance))) {
    throw new Error("Unknown or invalid qualifier stage: " + stageId);
  }
  const status = project.engine.stageResultStatus(stageId);
  if (!status.complete) {
    throw new Error(
      stageId + " is not complete. Missing: " +
      (status.missing.join(", ") || "none") +
      ". Invalid: " + (status.invalid.join(" ") || "none")
    );
  }
  const rows = Array.from(project.engine.qualification(stageId));
  const tieResolution = assertTieResolution(project, stageId, rows);
  const selectedRows = rows.filter(row => row.qualified);
  const teamIds = selectedRows.map(row => String(row.teamId)).sort();
  if (teamIds.length !== Number(stage.advance) || new Set(teamIds).size !== teamIds.length) {
    throw new Error(
      "Expected exactly " + stage.advance + " qualifying teams from " +
      stageId + ", but the engine returned " + teamIds.length + "."
    );
  }
  return {
    stageId,
    teamIds,
    rows: selectedRows,
    tieResolution,
    fingerprint: fingerprintStages(project, [stageId])
  };
}

export function computeQualifier2EligibleTeamIds(masterTeamIds, qualifier1TeamIds) {
  const master = [...new Set((masterTeamIds || []).map(String))].sort();
  const winners = [...new Set((qualifier1TeamIds || []).map(String))];
  if (!master.length || master.length !== (masterTeamIds || []).length) {
    throw new Error("The approved master roster is empty or contains duplicate team IDs.");
  }
  if (winners.some(id => !master.includes(id))) {
    throw new Error("A first-qualifier winner is not present in the approved master roster.");
  }
  const excluded = new Set(winners);
  return master.filter(id => !excluded.has(id));
}

export function computeQualifierPool(project) {
  const q1 = computeQualifierStageSelection(project, "qualifier-1");
  const q2 = computeQualifierStageSelection(project, "qualifier-2");
  const q1Limit = stageById(project, "qualifier-1").advance;
  const q2Limit = stageById(project, "qualifier-2").advance;

  const q1Set = new Set(q1.teamIds);
  if (q2.teamIds.some(id => q1Set.has(id))) {
    throw new Error("A team qualified in both qualifiers. The second-qualifier exclusion rule failed.");
  }
  const teamIds = [...q1.teamIds, ...q2.teamIds].sort();
  if (new Set(teamIds).size !== q1Limit + q2Limit) {
    throw new Error("The combined qualifier pool does not contain exactly 20 unique teams.");
  }
  return {
    teamIds,
    q1Qualified: q1.teamIds,
    q2Qualified: q2.teamIds,
    q1Fingerprint: q1.fingerprint,
    q2Fingerprint: q2.fingerprint,
    fingerprint: fingerprintStages(project, ["qualifier-1", "qualifier-2"])
  };
}

export function computeKnockoutTransition(project, stageId, activeTeamIds) {
  const stage = stageById(project, stageId);
  if (!stage) throw new Error("Unknown knockout stage: " + stageId);
  if (stage.advancementMetric !== "score") {
    throw new Error(stageId + " must explicitly use advancementMetric=score.");
  }
  const status = project.engine.stageResultStatus(stageId);
  if (!status.complete) {
    throw new Error(
      stageId + " results are incomplete. Missing: " +
      (status.missing.join(", ") || "none") +
      ". Invalid: " + (status.invalid.join(" ") || "none")
    );
  }

  const active = [...new Set(activeTeamIds.map(String))].sort();
  if (!active.length) throw new Error("No active team pool is configured for " + stageId + ".");
  for (const part of stage.parts) {
    const battle = project.results.battles.find(item => item.id === part.id);
    const actual = stableTeamRows(battle).map(row => row.teamId).sort();
    if (actual.length !== active.length ||
        actual.some((id, index) => id !== active[index])) {
      throw new Error(
        "Team roster mismatch in " + part.id +
        ". The imported team-result rows must contain exactly the active team pool."
      );
    }
  }

  const rows = project.engine.stageTeams(stageId);
  const rowIds = rows.map(row => row.teamId).sort();
  if (rowIds.length !== active.length ||
      rowIds.some((id, index) => id !== active[index])) {
    throw new Error("The standings engine did not return exactly the active team pool for " + stageId + ".");
  }

  const qualifiedRows = project.engine.qualification(stageId);
  const tieResolution = assertTieResolution(project, stageId, qualifiedRows);
  const qualifiedTeamIds = qualifiedRows.filter(row => row.qualified)
    .map(row => row.teamId).sort();
  if (qualifiedTeamIds.length !== stage.advance) {
    throw new Error(
      "Expected exactly " + stage.advance + " qualifying teams from " +
      stageId + ", but the engine returned " + qualifiedTeamIds.length + "."
    );
  }
  const qualifiedSet = new Set(qualifiedTeamIds);
  const eliminatedTeamIds = active.filter(id => !qualifiedSet.has(id));
  if (qualifiedTeamIds.length + eliminatedTeamIds.length !== active.length) {
    throw new Error("Qualified and eliminated team totals do not match the active pool.");
  }

  return {
    sourceStage: stageId,
    qualifiedTeamIds,
    eliminatedTeamIds,
    tieResolution,
    fingerprint: fingerprintStages(project, [stageId]),
    rows
  };
}
