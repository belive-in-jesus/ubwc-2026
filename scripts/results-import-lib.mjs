// Pure conversion helpers for turning official Lichess Team Battle payloads
// into the canonical data/results.json battle format. No network access here,
// so the logic can be tested deterministically.

export function normalizeAccount(value) {
  return String(value || "").trim().replace(/^@/, "").toLowerCase();
}

// Lichess /api/tournament/{id}/teams returns { id, teams: [...] }.
// Older code paths and tests may pass the array directly.
export function teamStandingRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.teams)) return payload.teams;
  return null;
}

export function buildBattleFromLichess({ tournamentId, stageId, teamPayload, playerRows }) {
  const teamRows = teamStandingRows(teamPayload);
  if (!teamRows || !teamRows.length) {
    throw new Error(tournamentId + ": Lichess returned no team standings.");
  }
  if (!Array.isArray(playerRows) || !playerRows.length) {
    throw new Error(tournamentId + ": Lichess returned no player results.");
  }

  const aliases = new Map();
  const teamMembers = new Map();
  for (const team of teamRows) {
    if (!team?.id || !Number.isInteger(Number(team.rank)) || Number(team.rank) < 1 ||
        team.score == null || !Number.isFinite(Number(team.score)) || Number(team.score) < 0) {
      throw new Error(tournamentId + ": unexpected team standings data from Lichess.");
    }
    aliases.set(String(team.id).trim().toLowerCase(), String(team.id));
    if (team.name) aliases.set(String(team.name).trim().toLowerCase(), String(team.id));
    // The team standings include each team's top players. Use them as a
    // fallback because the player-results "team" field is optional.
    for (const member of (Array.isArray(team.players) ? team.players : [])) {
      const user = member?.user || {};
      const account = normalizeAccount(user.id || user.name);
      if (!account) continue;
      if (!teamMembers.has(account)) teamMembers.set(account, String(team.id));
      else if (teamMembers.get(account) !== String(team.id)) teamMembers.set(account, null);
    }
  }

  const unmatchedAccounts = [];
  const scores = playerRows.map(player => {
    const account = String(player?.username || "");
    const resultTeamId = aliases.get(String(player?.team || "").trim().toLowerCase()) || "";
    const rosterTeamId = teamMembers.get(normalizeAccount(account)) || "";
    // A conflict is left blank for manual review instead of assigning the wrong team.
    const teamId = resultTeamId && rosterTeamId && resultTeamId !== rosterTeamId
      ? ""
      : (rosterTeamId || resultTeamId);
    if (!teamId) unmatchedAccounts.push(account || "(missing account)");
    return { account, name: account, teamId, score: Number(player?.score) };
  });

  return {
    battle: {
      id: tournamentId,
      stage: stageId,
      source: "lichess-auto-import",
      teamResults: teamRows.map(team => ({
        teamId: String(team.id),
        teamName: String(team.name || team.id),
        placement: Number(team.rank),
        score: Number(team.score)
      })),
      scores
    },
    unmatchedAccounts
  };
}

export function parseNdjson(body, label = "response") {
  return String(body || "").split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
    try { return JSON.parse(line); }
    catch { throw new Error("Invalid NDJSON at line " + (index + 1) + " from " + label); }
  });
}

// Derive public visibility and event status from imported results.
// Returns a new config object; only automation-owned fields are touched.
export function deriveConfig(config, tournaments, results) {
  const next = structuredClone(config);
  const parts = (tournaments.schedule || []).flatMap(stage => stage.parts || []);
  const importedIds = new Set((results.battles || []).map(battle => battle.id));
  const importedCount = parts.filter(part => importedIds.has(part.id)).length;
  const finalParts = (tournaments.schedule || [])
    .filter(stage => /^finals-day-/.test(stage.id))
    .flatMap(stage => stage.parts || []);
  const finalsComplete = finalParts.length > 0 && finalParts.every(part => importedIds.has(part.id));

  next.visibility = { ...(next.visibility || {}) };
  next.event = { ...(next.event || {}) };
  if (importedCount > 0) {
    next.visibility.standingsVisible = true;
    next.visibility.resultsVisible = true;
    next.visibility.playersPublished = true;
    if (finalsComplete) {
      next.event.status = "completed";
      next.event.statusLabel = "Championship Completed";
      next.event.description = "The UBWC 2026 is complete. All " + parts.length +
        " official Battles have been imported. Final standings for the Team and Individual Championship are published.";
    } else {
      next.event.status = "live";
      next.event.statusLabel = "Championship Live";
      next.event.description = "The UBWC 2026 is live. " + importedCount + " of " + parts.length +
        " official Battles have been imported. Standings update automatically after each Battle.";
    }
  }
  return next;
}

// Decide whether the automation should keep polling (live watch) in this run.
// GitHub throttles scheduled workflows to a few runs per day, so during the
// event window one run keeps polling and then re-dispatches itself.
// The window starts one day before eventStart and ends one day after eventEnd.
export function watchPlan(tournaments, results, now = Date.now()) {
  const parts = (tournaments.schedule || []).flatMap(stage => stage.parts || []);
  const importedIds = new Set((results.battles || []).map(battle => battle.id));
  if (parts.length && parts.every(part => importedIds.has(part.id))) {
    return { watch: false, reason: "all " + parts.length + " Battles are imported" };
  }
  const start = Date.parse(String(tournaments.eventStart || "") + "T00:00:00Z") - 24 * 3600 * 1000;
  const end = Date.parse(String(tournaments.eventEnd || "") + "T23:59:59Z") + 24 * 3600 * 1000;
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return { watch: false, reason: "eventStart/eventEnd missing in tournaments.json" };
  }
  if (now < start) return { watch: false, reason: "event window has not started" };
  if (now > end) return { watch: false, reason: "event window has ended" };
  return { watch: true, reason: "inside the event window" };
}
