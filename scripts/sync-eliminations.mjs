import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadProject,
  computeQualifierPool,
  computeQualifierStageSelection,
  computeStageResultsRoster,
  computeQualifier2EligibleTeamIds,
  computeKnockoutTransition,
  fingerprintStages,
  fingerprintTeamIds,
  assertOfficialTeamResultsMatch,
  reconcileOfficialTeamResults,
  readExistingTeamBattleConfig
} from "./elimination-lib.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APPLY = process.argv.includes("--apply");
const INITIALIZE_MASTER = process.argv.includes("--initialize-master-roster");
const API = (process.env.LICHESS_API_BASE || "https://lichess.org/api").replace(/\/+$/, "");
const TOKEN = process.env.LICHESS_TOKEN || "";
// Every target must still be comfortably in the future before a roster batch starts.
const PREFLIGHT_MIN_SECONDS_TO_START = 10 * 60;
const WRITE_MIN_SECONDS_TO_START = 60;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function requestJson(url, options = {}) {
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const response = await fetch(url, {
        ...options,
        headers: {
          Accept: "application/json",
          "User-Agent": "UBWC-2026 elimination workflow",
          ...(options.headers || {})
        },
        signal: AbortSignal.timeout(20000)
      });
      const body = await response.text();
      let data = {};
      if (body) {
        try { data = JSON.parse(body); }
        catch { throw new Error("Lichess returned a non-JSON response for " + url); }
      }
      if (!response.ok) {
        const message = data?.error || data?.message || ("HTTP " + response.status);
        if ((response.status === 429 || response.status >= 500) && attempt < 4) {
          await sleep(1000 * attempt);
          continue;
        }
        throw new Error(message + " (" + response.status + ") for " + url);
      }
      return data;
    } catch (error) {
      lastError = error;
      if (attempt < 4 && !(error?.message || "").includes("(4")) {
        await sleep(500 * attempt);
        continue;
      }
    }
  }
  throw lastError || new Error("Request failed: " + url);
}

async function tournamentInfo(id) {
  return requestJson(API + "/tournament/" + encodeURIComponent(id));
}

async function tournamentTeams(id) {
  return requestJson(API + "/tournament/" + encodeURIComponent(id) + "/teams");
}

function secondsUntilStart(info) {
  const value = Number(info?.secondsToStart);
  if (Number.isFinite(value)) return value;
  const start = Date.parse(info?.startsAt || "");
  if (Number.isFinite(start)) return (start - Date.now()) / 1000;
  return NaN;
}

function sortedIds(ids) {
  return [...new Set(ids.map(String))].sort();
}

function sameIds(a, b) {
  const left = sortedIds(a);
  const right = sortedIds(b);
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function assertStageResultsWithinPool(project, stageId, allowedTeamIds) {
  const allowed = new Set(allowedTeamIds.map(String));
  const stage = project.tournaments.schedule.find(item => item.id === stageId);
  if (!stage) throw new Error("Unknown stage " + stageId + ".");
  for (const part of stage.parts || []) {
    const battle = project.results.battles.find(item => item.id === part.id);
    if (!battle || !Array.isArray(battle.teamResults)) {
      throw new Error("Missing imported team results for " + part.id + ".");
    }
    const unexpected = battle.teamResults
      .map(row => String(row.teamId || ""))
      .filter(id => !allowed.has(id));
    if (unexpected.length) {
      throw new Error(
        "Ineligible team result(s) in " + part.id + ": " + sortedIds(unexpected).join(", ") +
        ". Check the Lichess roster and re-import before continuing."
      );
    }
  }
}

async function officialStageCheck(project, stageId) {
  const stage = project.tournaments.schedule.find(item => item.id === stageId);
  if (!stage || stage.parts?.length !== 3) {
    throw new Error(stageId + " does not contain exactly three scheduled Battles.");
  }
  const status = project.engine.stageResultStatus(stageId);
  if (!status.complete) {
    return {
      ready: false,
      reason: stageId + " is waiting for complete team results. Missing: " +
        (status.missing.join(", ") || "none") +
        ". Invalid: " + (status.invalid.join(" ") || "none")
    };
  }

  for (const part of stage.parts) {
    const info = await tournamentInfo(part.id);
    if (info.isFinished !== true) {
      return { ready: false, reason: part.id + " has not been confirmed finished by Lichess yet." };
    }
    const officialRows = await tournamentTeams(part.id);
    const imported = project.results.battles.find(item => item.id === part.id);
    assertOfficialTeamResultsMatch(part.id, imported, officialRows);
  }
  return { ready: true };
}


async function refreshOfficialStageTeamResults(project, stageId) {
  const stage = project.tournaments.schedule.find(item => item.id === stageId);
  if (!stage || !Array.isArray(stage.parts) || stage.parts.length !== 3) {
    throw new Error(stageId + " must contain exactly three scheduled Battles.");
  }

  let changedRows = 0;
  const refreshed = [];
  for (const part of stage.parts) {
    const info = await tournamentInfo(part.id);
    if (info.isFinished !== true) {
      throw new Error("Cannot refresh " + part.id + ": Lichess has not confirmed that it is finished.");
    }
    const imported = project.results.battles.find(item =>
      item.id === part.id && item.stage === stageId
    );
    if (!imported) throw new Error("Missing imported result for " + part.id + ".");
    const officialPayload = await tournamentTeams(part.id);
    const reconciliation = reconcileOfficialTeamResults(part.id, imported, officialPayload);
    imported.teamResults = reconciliation.teamResults;
    changedRows += reconciliation.changedRows;
    refreshed.push({
      tournamentId: part.id,
      teamCount: reconciliation.teamResults.length,
      refreshedRows: reconciliation.changedRows
    });
  }

  console.log("Official team standings refreshed from Lichess:");
  for (const item of refreshed) {
    console.log(item.tournamentId + " | official teams: " + item.teamCount +
      " | corrected team rows: " + item.refreshedRows);
  }
  return { changedRows, battles: refreshed };
}

async function preflightAllExistingBattles(project) {
  const stages = project.tournaments.schedule || [];
  const parts = stages.flatMap(stage => (stage.parts || []).map(part => ({ stage, part })));
  const ids = parts.map(({ part }) => String(part.id || ""));
  if (parts.length !== 21 || ids.some(id => !id) || new Set(ids).size !== 21) {
    throw new Error(
      "Expected exactly 21 unique, already-scheduled UBWC tournament IDs. " +
      "The synchronizer will not create or substitute any tournament."
    );
  }
  const inspected = [];
  for (const { stage, part } of parts) {
    inspected.push(await inspectTarget(project, stage, part));
  }
  console.log("READ-ONLY PREFLIGHT PASSED: all 21 configured existing Team Battles were found.");
  console.log("No Lichess write request was sent; no tournament was created or modified.");
  for (const target of inspected) {
    console.log(
      target.id + " | " + target.stageName + " / " + target.partName +
      " | existing teams: " + target.currentIds.length +
      " | nbLeaders: " + target.nbLeaders
    );
  }
}

async function inspectTarget(project, stage, part) {
  const info = await tournamentInfo(part.id);
  if (info.isFinished === true) {
    throw new Error("Target tournament " + part.id + " is already finished.");
  }
  const seconds = secondsUntilStart(info);
  if (!Number.isFinite(seconds) || seconds <= PREFLIGHT_MIN_SECONDS_TO_START) {
    throw new Error(
      "Target tournament " + part.id +
      " is inside the " + Math.round(PREFLIGHT_MIN_SECONDS_TO_START / 60) +
      "-minute pre-start safety window (secondsToStart=" + String(info.secondsToStart) + "). " +
      "No roster batch will start this close to the Battle."
    );
  }

  const teamBattle = readExistingTeamBattleConfig(info);
  if (!teamBattle) {
    throw new Error(
      "Tournament " + part.id +
      " is not confirmed as an existing Team Battle with a readable team list and nbLeaders. " +
      "No replacement tournament will be created."
    );
  }
  const { teamIds: currentIds, nbLeaders } = teamBattle;
  if (part.nbLeaders !== undefined && Number(part.nbLeaders) !== nbLeaders) {
    throw new Error("Configured nbLeaders does not match the existing Lichess value for " + part.id + ".");
  }
  return {
    id: part.id,
    stageId: stage.id,
    stageName: stage.name,
    partName: part.name,
    currentIds: sortedIds(currentIds),
    nbLeaders,
    info
  };
}

function targetStagesAfter(project, sourceStageId) {
  const index = project.tournaments.schedule.findIndex(stage => stage.id === sourceStageId);
  if (index < 0) throw new Error("Unknown source stage " + sourceStageId + ".");
  return project.tournaments.schedule.slice(index + 1);
}

async function preflightTargets(project, targetStages, nextIds, allowedCurrentIds = null) {
  const targets = [];
  for (const stage of targetStages) {
    if (!Array.isArray(stage.parts) || stage.parts.length !== 3) {
      throw new Error("Target stage " + stage.id + " does not have exactly three Battles.");
    }
    for (const part of stage.parts) {
      const target = await inspectTarget(project, stage, part);
      if (allowedCurrentIds &&
          !sameIds(target.currentIds, allowedCurrentIds) &&
          !sameIds(target.currentIds, nextIds)) {
        throw new Error(
          "Unexpected existing team list in " + target.id +
          ". It matches neither the expected previous pool nor the new approved pool."
        );
      }
      targets.push(target);
    }
  }
  if (targets.length === 0) throw new Error("No future tournaments were found to synchronize.");
  return targets;
}

async function updateOneTarget(target, nextIds) {
  if (sameIds(target.currentIds, nextIds)) {
    return { id: target.id, status: "already-correct" };
  }
  if (!TOKEN) throw new Error("LICHESS_TOKEN is missing; API writes are disabled.");

  const latestInfo = await tournamentInfo(target.id);
  if (latestInfo.isFinished === true) {
    throw new Error("Target tournament " + target.id + " finished after preflight.");
  }
  const latestSeconds = secondsUntilStart(latestInfo);
  if (!Number.isFinite(latestSeconds) || latestSeconds <= WRITE_MIN_SECONDS_TO_START) {
    throw new Error(
      "Target tournament " + target.id +
      " is no longer safely in the future (secondsToStart=" +
      String(latestInfo.secondsToStart) + ")."
    );
  }
  const latestTeamBattle = readExistingTeamBattleConfig(latestInfo);
  if (!latestTeamBattle) {
    throw new Error("Target tournament " + target.id + " no longer exposes an existing Team Battle configuration.");
  }
  const latestIds = latestTeamBattle.teamIds;
  if (!sameIds(latestIds, target.currentIds)) {
    throw new Error(
      "Target tournament " + target.id +
      " team list changed after preflight. Stop for organizer review."
    );
  }
  const latestLeaders = latestTeamBattle.nbLeaders;
  if (latestLeaders !== target.nbLeaders) {
    throw new Error(
      "nbLeaders changed after preflight for " + target.id +
      ". Stop rather than overwrite a changed setting."
    );
  }

  const body = new URLSearchParams({
    teams: sortedIds(nextIds).join(","),
    nbLeaders: String(target.nbLeaders)
  });
  await requestJson(API + "/tournament/team-battle/" + encodeURIComponent(target.id), {
    method: "POST",
    headers: {
      Authorization: "Bearer " + TOKEN,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });
  await sleep(350);
  const verifyInfo = await tournamentInfo(target.id);
  const verifiedTeamBattle = readExistingTeamBattleConfig(verifyInfo);
  if (!verifiedTeamBattle || verifiedTeamBattle.nbLeaders !== target.nbLeaders) {
    throw new Error(
      "Post-update verification could not confirm the existing Team Battle settings for " + target.id + "."
    );
  }
  if (!sameIds(verifiedTeamBattle.teamIds, nextIds)) {
    throw new Error(
      "Post-update verification failed for " + target.id +
      ". The current team list does not match the requested list. Re-run after inspection."
    );
  }
  return { id: target.id, status: "updated" };
}

async function syncTargets(project, targetStages, nextIds, allowedCurrentIds = null) {
  const targets = await preflightTargets(project, targetStages, nextIds, allowedCurrentIds);
  console.log("Preflight passed for " + targets.length + " future Battles.");
  console.log("Target team IDs (" + nextIds.length + "): " + sortedIds(nextIds).join(", "));
  if (!APPLY) {
    for (const target of targets) {
      console.log(
        (sameIds(target.currentIds, nextIds) ? "NO CHANGE" : "WOULD UPDATE") +
        " " + target.id + " (" + target.stageName + " / " + target.partName + ")"
      );
    }
    return { applied: false, targets, updatedIds: [] };
  }

  const completed = [];
  for (const target of targets) {
    const result = await updateOneTarget(target, nextIds);
    completed.push(result);
    console.log(result.status.toUpperCase() + " " + target.id);
  }
  return {
    applied: true,
    targets,
    updatedIds: completed.filter(row => row.status !== "already-correct").map(row => row.id)
  };
}

function appendAudit(state, entry) {
  state.auditLog = Array.isArray(state.auditLog) ? state.auditLog : [];
  state.auditLog.push(entry);
  if (state.auditLog.length > 50) state.auditLog = state.auditLog.slice(-50);
}

async function persistStateIfNeeded(state, changed) {
  if (changed && APPLY) {
    await fs.writeFile(
      path.join(ROOT, "data/elimination.json"),
      JSON.stringify(state, null, 2) + "\n",
      "utf8"
    );
    console.log("Saved data/elimination.json. GitHub Actions will commit the audit state.");
  }
}

async function verifyMasterRosterApproval(project) {
  const approval = project.elimination.masterRoster;
  if (!approval || approval.status !== "pending" || approval.approved !== true) {
    throw new Error("Master roster has not been explicitly approved in data/elimination.json.");
  }
  if (String(approval.sourceTournamentId || "") !== "rxkv3IfU") {
    throw new Error("Master roster source must remain 1st Qualifier Part 1 (rxkv3IfU).");
  }
  if (!String(approval.approvedBy || "").trim() ||
      !Number.isFinite(Date.parse(approval.approvedAt))) {
    throw new Error("Master roster approval is missing a valid organizer name or timestamp.");
  }

  const sourceInfo = await tournamentInfo(approval.sourceTournamentId);
  const source = readExistingTeamBattleConfig(sourceInfo);
  if (!source) throw new Error("The master-roster source is not a readable existing Team Battle.");
  const sourceIds = sortedIds(source.teamIds);
  if (sourceIds.length < 20) {
    throw new Error("The source tournament returned an unexpectedly small team list (" + sourceIds.length + ").");
  }

  // Part 1 is the complete source of truth. Placeholder lists on other Battles
  // are overwritten; no team is subtracted from the Part 1 source list.
  if (approval.sourceMode === "full-source-roster") {
    const excludedIds = Array.isArray(approval.excludedTeamIds)
      ? approval.excludedTeamIds.map(String)
      : [];
    if (excludedIds.length) {
      throw new Error("full-source-roster mode must not exclude any teams from Part 1.");
    }
    if (Array.isArray(approval.sourceTeamIds) && approval.sourceTeamIds.length &&
        !sameIds(approval.sourceTeamIds, sourceIds)) {
      throw new Error("Stored source team IDs no longer match live Part 1. Re-review before syncing.");
    }
    if (Array.isArray(approval.teamIds) && approval.teamIds.length &&
        !sameIds(approval.teamIds, sourceIds)) {
      throw new Error("The approved master roster must be the complete Part 1 team list.");
    }
    if (approval.sourceFingerprint &&
        approval.sourceFingerprint !== fingerprintTeamIds(sourceIds)) {
      throw new Error("The Part 1 source fingerprint changed. Re-review before syncing.");
    }
    return { sourceIds, excludedIds: [], teamIds: sourceIds, sourceInfo };
  }

  // Backward-compatible path for older manually prepared approvals.
  if (!Array.isArray(approval.sourceTeamIds) ||
      !sameIds(approval.sourceTeamIds, sourceIds) ||
      approval.sourceFingerprint !== fingerprintTeamIds(sourceIds)) {
    throw new Error("Master-roster source IDs or fingerprint do not match live Lichess data. Re-run the preview.");
  }
  const excludedIds = Array.isArray(approval.excludedTeamIds)
    ? approval.excludedTeamIds.map(String)
    : [];
  if (new Set(excludedIds).size !== excludedIds.length ||
      excludedIds.some(id => !sourceIds.includes(id))) {
    throw new Error("Excluded placeholder team IDs must be unique members of the approved master roster.");
  }
  const expectedPool = sourceIds.filter(id => !new Set(excludedIds).has(id));
  if (!Array.isArray(approval.teamIds) || !sameIds(approval.teamIds, expectedPool)) {
    throw new Error("Approved master team IDs must equal the source list minus the excluded placeholder teams.");
  }
  if (expectedPool.length < 20) throw new Error("The approved master roster is unexpectedly small.");
  return { sourceIds, excludedIds: sortedIds(excludedIds), teamIds: expectedPool, sourceInfo };
}
async function initializeMasterRoster(project, state) {
  if (state.masterRoster?.status === "completed") {
    console.log("Master roster was already initialized; no initial roster write is repeated.");
    return false;
  }
  const approved = await verifyMasterRosterApproval(project);
  const result = await syncTargets(project, project.tournaments.schedule, approved.teamIds);
  if (!result.applied) return false;

  const timestamp = new Date().toISOString();
  state.masterRoster.status = "completed";
  state.masterRoster.sourceTeamIds = approved.sourceIds;
  state.masterRoster.excludedTeamIds = approved.excludedIds;
  state.masterRoster.teamIds = approved.teamIds;
  state.masterRoster.sourceFingerprint = fingerprintTeamIds(approved.sourceIds);
  state.masterRoster.completedAt = timestamp;
  state.masterRoster.synchronizedTournamentIds = result.targets.map(target => target.id);
  state.currentTeamIds = approved.teamIds;
  appendAudit(state, {
    type: "master-roster-initialized",
    at: timestamp,
    sourceTournamentId: state.masterRoster.sourceTournamentId,
    sourceTeamIds: approved.sourceIds,
    excludedPlaceholderTeamIds: approved.excludedIds,
    replacedPlaceholderBattles: result.targets
      .filter(target => !sameIds(target.currentIds, approved.teamIds))
      .map(target => ({ tournamentId: target.id, previousTeamIds: target.currentIds })),
    activeTeamIds: approved.teamIds,
    tournamentIds: result.targets.map(target => target.id)
  });
  console.log(
    "COMPLETED: copied the full " + approved.teamIds.length +
    "-team list from 1st Qualifier Part 1 to all 21 existing Battles. " +
    "Placeholder lists were replaced; no source teams were excluded."
  );
  return true;
}


async function synchronizeActualQualifierRoster(project, state) {
  if (state.rosterExpansionRequest?.status !== "approved" ||
      Number(state.rosterExpansionRequest?.expectedTeamCount) !== 189) {
    throw new Error("The 189-team roster expansion has not been explicitly recorded as approved in data/elimination.json.");
  }
  const stage = project.tournaments.schedule.find(item => item.id === "qualifier-1");
  if (!stage || !Array.isArray(stage.parts) || stage.parts.length !== 3) {
    throw new Error("The first qualifier must contain exactly three scheduled Battles.");
  }

  const refreshSummary = await refreshOfficialStageTeamResults(project, "qualifier-1");
  const official = await officialStageCheck(project, "qualifier-1");
  if (!official.ready) {
    throw new Error("The first qualifier is not ready for roster synchronization: " + official.reason);
  }

  const roster = computeStageResultsRoster(project, "qualifier-1", 189);
  const selection = computeQualifierStageSelection(project, "qualifier-1");
  const qualifier2Ids = computeQualifier2EligibleTeamIds(roster.teamIds, selection.teamIds);
  if (qualifier2Ids.length !== 179) {
    throw new Error("Expected 179 eligible teams for the second qualifier, got " + qualifier2Ids.length + ".");
  }

  const qualifier2 = project.tournaments.schedule.find(item => item.id === "qualifier-2");
  if (!qualifier2) throw new Error("The second qualifier is missing from the published schedule.");
  const futureStages = project.tournaments.schedule.filter(item => item.id !== "qualifier-1");
  const remainingStages = futureStages.filter(item => item.id !== "qualifier-2");
  const futureBattleCount = futureStages.reduce((sum, item) => sum + (item.parts || []).length, 0);
  const remainingBattleCount = remainingStages.reduce((sum, item) => sum + (item.parts || []).length, 0);
  if (futureStages.length !== 6 || futureBattleCount !== 18 ||
      remainingStages.length !== 5 || remainingBattleCount !== 15 ||
      (qualifier2.parts || []).length !== 3) {
    throw new Error("Expected 18 future Battles: three in Qualifier 2 and fifteen later UBWC Battles.");
  }

  // Preflight every future tournament before sending the first roster write.
  const mainTargets = await preflightTargets(project, remainingStages, roster.teamIds);
  const qualifier2Targets = await preflightTargets(project, [qualifier2], qualifier2Ids);
  const allTargets = [...mainTargets, ...qualifier2Targets];
  const targetIds = allTargets.map(target => target.id);
  if (allTargets.length !== 18 || new Set(targetIds).size !== 18) {
    throw new Error("The roster update did not resolve to exactly 18 unique existing future Battles.");
  }

  console.log("ACTUAL QUALIFIER RESULTS ROSTER — VERIFIED AGAINST OFFICIAL LICHESS DATA BEFORE WRITES");
  console.log("Unique teams across all three first-qualifier result lists: " + roster.teamIds.length);
  for (const part of roster.partCounts) {
    console.log(part.tournamentId + " | teams in results: " + part.teamCount);
  }
  console.log("Top 10 by summed official Lichess team score:");
  for (const row of selection.rows) {
    console.log(row.rank + ". " + row.team + " | " + row.score + " points");
  }
  console.log("Future roster plan: 189 teams in 15 later Battles; 179 eligible teams in all 3 second-qualifier Battles.");
  console.log("All 18 existing future Battles passed preflight. The 3 already-finished first-qualifier Battles will not be modified.");

  if (!APPLY) {
    console.log("DRY RUN ONLY: no Lichess team list was modified.");
    return false;
  }
  if (!TOKEN) throw new Error("LICHESS_TOKEN is missing; API writes are disabled.");

  for (const target of mainTargets) {
    const result = await updateOneTarget(target, roster.teamIds);
    console.log(result.status.toUpperCase() + " " + target.id + " (" + roster.teamIds.length + " teams)");
  }
  for (const target of qualifier2Targets) {
    const result = await updateOneTarget(target, qualifier2Ids);
    console.log(result.status.toUpperCase() + " " + target.id + " (" + qualifier2Ids.length + " teams)");
  }

  if (refreshSummary.changedRows > 0) {
    await fs.writeFile(
      path.join(ROOT, "data/results.json"),
      JSON.stringify(project.results, null, 2) + "\n",
      "utf8"
    );
  }

  const timestamp = new Date().toISOString();
  const previousIds = sortedIds(state.masterRoster?.teamIds || []);
  const addedIds = roster.teamIds.filter(id => !previousIds.includes(id));

  state.masterRoster = {
    ...state.masterRoster,
    status: "completed",
    approved: true,
    sourceMode: "qualifier-results-union",
    sourceTournamentId: "qualifier-1-results-union",
    sourceTournamentIds: stage.parts.map(part => part.id),
    sourceTeamIds: roster.teamIds,
    excludedTeamIds: [],
    teamIds: roster.teamIds,
    sourceFingerprint: fingerprintTeamIds(roster.teamIds),
    sourceResultsFingerprint: roster.fingerprint,
    approvedBy: "UBWC organizer (chat approval)",
    approvedAt: timestamp,
    completedAt: timestamp,
    synchronizedTournamentIds: targetIds
  };

  state.qualifier1 = {
    ...state.qualifier1,
    approved: true,
    approvedBy: "UBWC organizer (chat approval)",
    approvedAt: timestamp,
    approvedTeamIds: selection.teamIds,
    resultsFingerprint: selection.fingerprint
  };
  state.qualifier1Sync = {
    ...state.qualifier1Sync,
    status: "completed",
    completedAt: timestamp,
    resultsFingerprint: selection.fingerprint,
    qualifiedTeamIds: selection.teamIds,
    eligibleQualifier2TeamIds: qualifier2Ids,
    synchronizedTournamentIds: qualifier2Targets.map(target => target.id)
  };
  state.currentTeamIds = roster.teamIds;
  state.rosterExpansionRequest = {
    ...state.rosterExpansionRequest,
    status: "completed",
    completedAt: timestamp,
    teamCount: roster.teamIds.length,
    futureBattleCount: allTargets.length,
    qualifier2EligibleTeamCount: qualifier2Ids.length,
    resultsFingerprint: roster.fingerprint
  };

  appendAudit(state, {
    type: "master-roster-expanded-to-qualifier-results-union",
    at: timestamp,
    sourceStage: "qualifier-1",
    sourceTournamentIds: stage.parts.map(part => part.id),
    previousTeamCount: previousIds.length,
    addedTeamCount: addedIds.length,
    teamCount: roster.teamIds.length,
    laterBattleTeamCount: roster.teamIds.length,
    secondQualifierTeamCount: qualifier2Ids.length,
    synchronizedTournamentIds: targetIds,
    resultsFingerprint: roster.fingerprint
  });
  appendAudit(state, {
    type: "first-qualifier-exclusion",
    at: timestamp,
    qualifiedTeamIds: selection.teamIds,
    eligibleQualifier2TeamIds: qualifier2Ids,
    tournamentIds: qualifier2Targets.map(target => target.id),
    resultsFingerprint: selection.fingerprint
  });

  await persistStateIfNeeded(state, true);
  console.log("COMPLETED: expanded the UBWC roster to " + roster.teamIds.length +
    " teams and applied the first-qualifier elimination to all three second-qualifier Battles.");
  return true;
}

async function run() {
  const project = await loadProject(ROOT);
  const state = project.elimination;
  if (state.schemaVersion !== 1) throw new Error("Unsupported data/elimination.json schemaVersion.");
  const timestamp = new Date().toISOString();
  let changed = false;

  if (process.argv.includes("--sync-results-roster")) {
    await synchronizeActualQualifierRoster(project, state);
    return;
  }

  if (process.argv.includes("--preflight-existing")) {
    await preflightAllExistingBattles(project);
    return;
  }

  if (!state.masterRoster || state.masterRoster.status !== "completed") {
    if (!INITIALIZE_MASTER && state.masterRoster?.approved !== true) {
      console.log("WAITING: the full Part 1 master roster has not been approved in data/elimination.json.");
      return;
    }
    if (!APPLY) {
      console.log("WAITING: the approved master roster is ready, but roster changes require an apply run.");
      return;
    }
    console.log("INITIALIZING: applying the complete 1st Qualifier Part 1 team list to all existing Battles.");
    changed = await initializeMasterRoster(project, state);
    await persistStateIfNeeded(state, changed);
    return;
  }

  const masterTeamIds = sortedIds(state.masterRoster.teamIds || []);
  if (!masterTeamIds.length || !sameIds(state.currentTeamIds || [], masterTeamIds) &&
      state.qualifierPoolSync?.status !== "completed") {
    throw new Error("The current team pool is inconsistent with the initialized master roster.");
  }

  // Phase 1: after the first Qualifier, remove its ten approved winners only
  // from the three Battles of the second Qualifier.
  const q1Status = project.engine.stageResultStatus("qualifier-1");
  if (!q1Status.complete) {
    console.log(
      "WAITING: qualifier-1 is not complete yet. Missing: " +
      (q1Status.missing.join(", ") || "none") +
      ". Invalid: " + (q1Status.invalid.join(" ") || "none")
    );
    return;
  }
  const q1Selection = computeQualifierStageSelection(project, "qualifier-1");
  const q1Approval = state.qualifier1;
  if (!q1Approval?.approved) {
    console.log(
      "WAITING: first-qualifier results are complete, but their top " +
      q1Selection.teamIds.length +
      " teams still require manual approval. Run qualifier1-preview."
    );
    return;
  }
  if (!String(q1Approval.approvedBy || "").trim() ||
      !Number.isFinite(Date.parse(q1Approval.approvedAt)) ||
      !Array.isArray(q1Approval.approvedTeamIds) ||
      !sameIds(q1Approval.approvedTeamIds, q1Selection.teamIds) ||
      q1Approval.resultsFingerprint !== q1Selection.fingerprint) {
    throw new Error("First-qualifier approval does not match the current top-10 output. Manual re-approval is required.");
  }

  const q1Sync = state.qualifier1Sync;
  if (q1Sync.status === "completed") {
    if (q1Sync.resultsFingerprint !== q1Selection.fingerprint ||
        !sameIds(q1Sync.qualifiedTeamIds || [], q1Selection.teamIds)) {
      throw new Error("First-qualifier results changed after the second-qualifier roster was synchronized.");
    }
  } else {
    const official = await officialStageCheck(project, "qualifier-1");
    if (!official.ready) {
      console.log("WAITING: " + official.reason);
      return;
    }
    assertStageResultsWithinPool(project, "qualifier-1", masterTeamIds);
    const qualifier2Ids = computeQualifier2EligibleTeamIds(masterTeamIds, q1Selection.teamIds);
    const qualifier2 = project.tournaments.schedule.find(stage => stage.id === "qualifier-2");
    const result = await syncTargets(project, [qualifier2], qualifier2Ids, masterTeamIds);
    if (!result.applied) return;

    state.qualifier1Sync.status = "completed";
    state.qualifier1Sync.completedAt = timestamp;
    state.qualifier1Sync.resultsFingerprint = q1Selection.fingerprint;
    state.qualifier1Sync.qualifiedTeamIds = q1Selection.teamIds;
    state.qualifier1Sync.eligibleQualifier2TeamIds = qualifier2Ids;
    state.qualifier1Sync.synchronizedTournamentIds = result.targets.map(target => target.id);
    appendAudit(state, {
      type: "first-qualifier-exclusion",
      at: timestamp,
      qualifiedTeamIds: q1Selection.teamIds,
      eligibleQualifier2TeamIds: qualifier2Ids,
      tournamentIds: result.targets.map(target => target.id),
      resultsFingerprint: q1Selection.fingerprint
    });
    changed = true;
    console.log(
      "COMPLETED: removed the " + q1Selection.teamIds.length +
      " first-qualifier winners from all three second-qualifier Battles."
    );
  }

  // Phase 2: after both Qualifiers, initialize the combined top-20 pool on
  // Quarterfinals, Semifinals and all nine Final Battles.
  const q2EligibleIds = computeQualifier2EligibleTeamIds(masterTeamIds, q1Selection.teamIds);
  let qualifierPool;
  try {
    qualifierPool = computeQualifierPool(project);
  } catch (error) {
    if (/is not complete|incomplete|Missing:/.test(error.message)) {
      console.log("WAITING: " + error.message);
      await persistStateIfNeeded(state, changed);
      return;
    }
    throw error;
  }

  // Four additional teams were explicitly admitted while the second Qualifier was running.
  // Keep the original 189-team master roster unchanged, but include these approved late
  // admissions when validating the official second-Qualifier result union.
  const lateAdmissions = state.qualifier2LateAdmissions;
  if (!lateAdmissions || lateAdmissions.approved !== true ||
      !Array.isArray(lateAdmissions.teamIds) ||
      !String(lateAdmissions.approvedBy || "").trim() ||
      !Number.isFinite(Date.parse(lateAdmissions.approvedAt))) {
    throw new Error("Late second-Qualifier admissions have not been explicitly approved.");
  }
  const lateAdmissionIds = sortedIds(lateAdmissions.teamIds);
  if (lateAdmissionIds.length !== lateAdmissions.teamIds.length ||
      lateAdmissionIds.some(id => masterTeamIds.includes(id) || q1Selection.teamIds.includes(id))) {
    throw new Error("Late second-Qualifier admission IDs are duplicated or overlap the original master/Q1-qualified teams.");
  }
  const q2ResultTeamIds = sortedIds((project.results.battles || [])
    .filter(battle => battle.stage === "qualifier-2")
    .flatMap(battle => (battle.teamResults || []).map(row => String(row.teamId || ""))));
  if (lateAdmissionIds.some(id => !q2ResultTeamIds.includes(id))) {
    throw new Error("An approved late admission does not appear in the official second-Qualifier results.");
  }
  const approvedQ2PoolIds = sortedIds([...q2EligibleIds, ...lateAdmissionIds]);
  if (!sameIds(q2ResultTeamIds, approvedQ2PoolIds)) {
    throw new Error("The official second-Qualifier result union does not match the original eligible teams plus approved late admissions.");
  }
  assertStageResultsWithinPool(project, "qualifier-2", approvedQ2PoolIds);

  if (!state.qualifiers?.approved) {
    console.log("WAITING: both Qualifiers are complete, but the combined top-20 pool still requires manual approval. Run qualifier-preview.");
    await persistStateIfNeeded(state, changed);
    return;
  }
  if (!String(state.qualifiers.approvedBy || "").trim() ||
      !Array.isArray(state.qualifiers.approvedTeamIds) ||
      state.qualifiers.approvedTeamIds.length !== qualifierPool.teamIds.length ||
      new Set(state.qualifiers.approvedTeamIds.map(String)).size !== state.qualifiers.approvedTeamIds.length ||
      !state.qualifiers.resultsFingerprint) {
    throw new Error("Combined Qualifier approval record is incomplete or contains duplicate team IDs.");
  }
  if (!Number.isFinite(Date.parse(state.qualifiers.approvedAt))) {
    throw new Error("Combined Qualifier approval timestamp is invalid.");
  }
  if (!sameIds(state.qualifiers.approvedTeamIds, qualifierPool.teamIds)) {
    throw new Error("Combined Qualifier approval does not exactly match the current top-20 team list. Manual re-approval is required.");
  }
  if (state.qualifiers.resultsFingerprint === "APPROVED_TOP20_LIST_PENDING_RUNTIME_FINGERPRINT") {
    // The organizer approved the exact 20 team IDs. Anchor that approval to the
    // current official-result fingerprint at runtime before any Lichess roster writes.
    state.qualifiers.resultsFingerprint = qualifierPool.fingerprint;
    state.qualifiers.fingerprintRecordedAt = timestamp;
    changed = true;
    console.log("The approved top-20 team list matches the current official results; its fingerprint is now recorded.");
  } else if (state.qualifiers.resultsFingerprint !== qualifierPool.fingerprint) {
    throw new Error("Combined Qualifier results changed after approval. Manual re-approval is required.");
  }

  if (state.qualifierPoolSync.status === "completed" &&
      (state.qualifierPoolSync.resultsFingerprint !== qualifierPool.fingerprint ||
       !sameIds(state.qualifierPoolSync.teamIds || [], qualifierPool.teamIds))) {
    throw new Error("The finalized Qualifier results changed after the initial team-pool synchronization. Stop for organizer review.");
  }

  if (state.qualifierPoolSync.status !== "completed") {
    for (const stageId of ["qualifier-1", "qualifier-2"]) {
      const result = await officialStageCheck(project, stageId);
      if (!result.ready) {
        console.log("WAITING: " + result.reason);
        await persistStateIfNeeded(state, changed);
        return;
      }
    }
    const targets = targetStagesAfter(project, "qualifier-2");
    const result = await syncTargets(project, targets, qualifierPool.teamIds, masterTeamIds);
    if (!result.applied) return;
    state.qualifierPoolSync.status = "completed";
    state.qualifierPoolSync.completedAt = timestamp;
    state.qualifierPoolSync.resultsFingerprint = qualifierPool.fingerprint;
    state.qualifierPoolSync.teamIds = qualifierPool.teamIds;
    state.qualifierPoolSync.synchronizedTournamentIds = result.targets.map(target => target.id);
    state.currentTeamIds = qualifierPool.teamIds;
    appendAudit(state, {
      type: "qualifier-pool-initialized",
      at: timestamp,
      teamIds: qualifierPool.teamIds,
      tournamentIds: result.targets.map(target => target.id),
      resultsFingerprint: qualifierPool.fingerprint
    });
    changed = true;
    console.log("COMPLETED: the 20 approved qualifier teams were synchronized to Quarterfinals, Semifinals and all Finals.");
  }

  const transitions = [
    { source: "quarterfinals", targetKey: "quarterfinals" },
    { source: "semifinals", targetKey: "semifinals" }
  ];
  for (const item of transitions) {
    const record = state.transitions[item.targetKey];
    if (record.status === "completed") {
      if (!sameIds(state.currentTeamIds, record.qualifiedTeamIds)) {
        throw new Error("Elimination state is inconsistent after " + item.source + ".");
      }
      const currentFingerprint = fingerprintStages(project, [item.source]);
      if (currentFingerprint !== record.resultsFingerprint) {
        throw new Error(
          "Results for " + item.source + " changed after elimination was synchronized. " +
          "No further team lists will be changed; organizer review is required."
        );
      }
      continue;
    }
    const ready = await officialStageCheck(project, item.source);
    if (!ready.ready) {
      console.log("WAITING: " + ready.reason);
      await persistStateIfNeeded(state, changed);
      return;
    }
    const previousIds = sortedIds(state.currentTeamIds || []);
    if (!previousIds.length) throw new Error("No currently active team pool is recorded.");
    const transition = computeKnockoutTransition(project, item.source, previousIds);
    const futureStages = targetStagesAfter(project, item.source);
    if (!futureStages.length) throw new Error("No future target stages remain after " + item.source + ".");
    const sync = await syncTargets(project, futureStages, transition.qualifiedTeamIds, previousIds);
    if (!sync.applied) return;

    record.status = "completed";
    record.qualifiedTeamIds = transition.qualifiedTeamIds;
    record.eliminatedTeamIds = transition.eliminatedTeamIds;
    record.resultsFingerprint = transition.fingerprint;
    record.completedAt = timestamp;
    record.synchronizedTournamentIds = sync.targets.map(target => target.id);
    state.currentTeamIds = transition.qualifiedTeamIds;
    appendAudit(state, {
      type: "knockout-elimination",
      sourceStage: item.source,
      at: timestamp,
      qualifiedTeamIds: transition.qualifiedTeamIds,
      eliminatedTeamIds: transition.eliminatedTeamIds,
      tournamentIds: sync.targets.map(target => target.id),
      resultsFingerprint: transition.fingerprint
    });
    changed = true;
    console.log(
      "COMPLETED: " + item.source + " advanced " +
      transition.qualifiedTeamIds.length + " teams and eliminated " +
      transition.eliminatedTeamIds.length + "."
    );
  }

  await persistStateIfNeeded(state, changed);
  if (!changed) console.log("No new completed transition is ready.");
}

run().catch(error => {
  console.error("ELIMINATION SAFETY STOP:", error.message);
  process.exitCode = 1;
});
