import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadProject,
  computeQualifierPool,
  computeKnockoutTransition,
  fingerprintStages,
  assertOfficialTeamResultsMatch
} from "./elimination-lib.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APPLY = process.argv.includes("--apply");
const API = (process.env.LICHESS_API_BASE || "https://lichess.org/api").replace(/\/+$/, "");
const TOKEN = process.env.LICHESS_TOKEN || "";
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
  const data = await requestJson(API + "/tournament/" + encodeURIComponent(id) + "/teams");
  if (!Array.isArray(data.teams)) {
    throw new Error("Lichess team standings response is invalid for " + id + ".");
  }
  return data.teams;
}

function teamIdsFromInfo(info) {
  const raw = info?.teamBattle?.teams;
  if (Array.isArray(raw)) return raw.map(String).sort();
  // Lichess tournament detail JSON exposes teamBattle.teams as an object
  // keyed by team ID (each value contains display metadata).
  if (raw && typeof raw === "object") return Object.keys(raw).sort();
  return null;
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
  if (!Number.isFinite(seconds) || seconds <= 60) {
    throw new Error(
      "Target tournament " + part.id +
      " is not safely in the future (secondsToStart=" + String(info.secondsToStart) + ")."
    );
  }

  const configuredLeaders = part.nbLeaders ??
    info?.teamBattle?.nbLeaders ??
    project.tournaments.format?.teamBattleNbLeaders;
  const nbLeaders = Number(configuredLeaders);
  if (!Number.isInteger(nbLeaders) || nbLeaders < 1) {
    throw new Error(
      "Cannot safely preserve nbLeaders for " + part.id +
      ". Set it per tournament in data/tournaments.json or set format.teamBattleNbLeaders."
    );
  }

  if (!info?.teamBattle || !Array.isArray(info.teamBattle.teams)) {
    throw new Error(
      "Tournament " + part.id +
      " is not confirmed as an existing Lichess Team Battle. No replacement tournament will be created."
    );
  }
  const currentIds = teamIdsFromInfo(info);
  if (currentIds === null || currentIds.length === 0) {
    throw new Error(
      "Lichess returned no configured teams for existing Team Battle " + part.id + "."
    );
  }
  if (new Set(currentIds).size !== currentIds.length) {
    throw new Error("Lichess returned duplicate team IDs for target " + part.id + ".");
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
          ". It matches neither the previous official pool nor the new approved pool."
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

  // Recheck the target immediately before each write. A prior full preflight
  // is not enough if a tournament starts or is edited while the batch runs.
  const latestInfo = await tournamentInfo(target.id);
  if (latestInfo.isFinished === true) {
    throw new Error("Target tournament " + target.id + " finished after preflight.");
  }
  const latestSeconds = secondsUntilStart(latestInfo);
  if (!Number.isFinite(latestSeconds) || latestSeconds <= 60) {
    throw new Error(
      "Target tournament " + target.id +
      " is no longer safely in the future (secondsToStart=" +
      String(latestInfo.secondsToStart) + ")."
    );
  }
  let latestIds = teamIdsFromInfo(latestInfo);
  if (latestIds === null) {
    latestIds = (await tournamentTeams(target.id)).map(row => String(row.id || "")).filter(Boolean);
  }
  if (!sameIds(latestIds, target.currentIds)) {
    throw new Error(
      "Target tournament " + target.id +
      " team list changed after preflight. Stop for organizer review."
    );
  }
  const latestLeaders = Number(latestInfo?.teamBattle?.nbLeaders ?? target.nbLeaders);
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
  let verifiedIds = teamIdsFromInfo(verifyInfo);
  if (verifiedIds === null) {
    verifiedIds = (await tournamentTeams(target.id)).map(row => String(row.id || "")).filter(Boolean);
  }
  if (!sameIds(verifiedIds, nextIds)) {
    throw new Error(
      "Post-update verification failed for " + target.id +
      ". The current team list does not match the requested list. Re-run after inspection."
    );
  }
  return { id: target.id, status: "updated" };
}

async function syncTargets(project, targetStages, nextIds, allowedCurrentIds = null) {
  // Complete preflight for every target before the first destructive Lichess update.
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

async function run() {
  const project = await loadProject(ROOT);
  const state = project.elimination;
  if (state.schemaVersion !== 1) throw new Error("Unsupported data/elimination.json schemaVersion.");
  const timestamp = new Date().toISOString();
  let changed = false;

  if (process.argv.includes("--preflight-existing")) {
    await preflightAllExistingBattles(project);
    return;
  }

  if (!state.qualifiers?.approved) {
    console.log("WAITING: qualifier results remain manually controlled. No automatic team changes are allowed until the qualifier approval gate is completed.");
    return;
  }

  const qualifierPool = computeQualifierPool(project);
  if (!String(state.qualifiers.approvedBy || "").trim() ||
      !Array.isArray(state.qualifiers.approvedTeamIds) ||
      state.qualifiers.approvedTeamIds.length !== qualifierPool.teamIds.length ||
      new Set(state.qualifiers.approvedTeamIds.map(String)).size !== state.qualifiers.approvedTeamIds.length ||
      !state.qualifiers.resultsFingerprint) {
    throw new Error("Qualifier approval record is incomplete or contains duplicate team IDs.");
  }
  if (!Number.isFinite(Date.parse(state.qualifiers.approvedAt))) {
    throw new Error("Qualifier approval timestamp is invalid.");
  }
  if (!sameIds(state.qualifiers.approvedTeamIds, qualifierPool.teamIds) ||
      state.qualifiers.resultsFingerprint !== qualifierPool.fingerprint) {
    throw new Error("Qualifier approval does not exactly match the current result-system output. Manual re-approval is required.");
  }
  if (state.qualifierPoolSync.status === "completed" &&
      (state.qualifierPoolSync.resultsFingerprint !== qualifierPool.fingerprint ||
       !sameIds(state.qualifierPoolSync.teamIds || [], qualifierPool.teamIds))) {
    throw new Error("The finalized Qualifier results changed after the initial team-pool synchronization. Stop for organizer review.");
  }

  if (state.qualifierPoolSync.status !== "completed" &&
      !sameIds(state.currentTeamIds || [], qualifierPool.teamIds)) {
    throw new Error("The current team pool differs from the manually approved Qualifier pool.");
  }

  if (state.qualifierPoolSync.status !== "completed") {
    for (const stageId of ["qualifier-1", "qualifier-2"]) {
      const result = await officialStageCheck(project, stageId);
      if (!result.ready) {
        console.log("WAITING: " + result.reason);
        return;
      }
    }
    const targets = targetStagesAfter(project, "qualifier-2");
    const result = await syncTargets(project, targets, qualifierPool.teamIds);
    if (!result.applied) return;
    state.qualifierPoolSync = {
      status: "completed",
      completedAt: timestamp,
      resultsFingerprint: qualifierPool.fingerprint,
      teamIds: qualifierPool.teamIds,
      synchronizedTournamentIds: result.targets.map(target => target.id)
    };
    state.currentTeamIds = qualifierPool.teamIds;
    appendAudit(state, {
      type: "qualifier-pool-initialized",
      at: timestamp,
      teamIds: qualifierPool.teamIds,
      tournamentIds: result.targets.map(target => target.id),
      resultsFingerprint: qualifierPool.fingerprint
    });
    changed = true;
    console.log("COMPLETED: the 20 approved qualifier teams were synchronized to all future Battles.");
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
  if (!changed) {
    console.log("No new completed transition is ready.");
  }
}

run().catch(error => {
  console.error("ELIMINATION SAFETY STOP:", error.message);
  process.exitCode = 1;
});
