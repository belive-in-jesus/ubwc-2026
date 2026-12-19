/*
 UBWC Standing Engine V4
 Canonical input: data/results.json
 Each battle stores official Lichess team results and player results separately.
 Qualifiers: adjusted average official placement (primary), summed team score (secondary).
 Quarterfinals and semifinals: summed official team score; cutoff ties require manual resolution.
 Finals: summed official team score across all 9 final battles.
 Individual: summed official player score across all imported UBWC battles.
*/
window.createUBWCEngine = () => (() => {
  const cfg = window.UBWC_CONFIG || {};
  const data = window.UBWC_DATA || {};
  const teams = data.teams || [];
  const players = data.players || [];
  const results = data.results || { battles: [] };
  const tournamentData = data.tournaments || { schedule: [] };
  const teamMap = Object.fromEntries(teams.map(t => [String(t.id), t]));
  const playerMap = Object.fromEntries(players.map(p => [String(p.id), p]));
  const schedules = tournamentData.schedule || [];
  const tieResolutions = data.tieResolutions || {};

  const num = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const accountKey = value => String(value || "").trim().replace(/^@/, "").toLowerCase();
  const stageFor = id => schedules.find(s => s.id === id) || null;

  function battleById(id) {
    return (results.battles || []).find(b => b.id === id) || null;
  }

  function getBattleTeamResults(battle) {
    return (battle?.teamResults || []).map(row => ({
      ...row,
      teamId: String(row.teamId || ""),
      team: teamMap[String(row.teamId)]?.name || row.teamName || String(row.teamId || "Unknown team"),
      placement: Math.max(0, Math.floor(num(row.placement))),
      score: num(row.score),
      // Lichess can list an enrolled team that fielded no player. The importer
      // marks such rows with participated=false; only an explicit false counts.
      participated: row.participated !== false
    })).filter(row => row.teamId);
  }

  function getBattlePlayerScores(battle) {
    return (battle?.scores || []).map(row => ({
      ...row,
      playerId: String(row.playerId || ""),
      account: accountKey(row.account || row.username || row.playerId),
      player: playerMap[String(row.playerId)] || null,
      name: String(row.name || playerMap[String(row.playerId)]?.name || row.account || row.username || row.playerId),
      teamId: String(row.teamId || ""),
      score: num(row.score)
    })).filter(row => row.account);
  }

  function validateBattle(battle) {
    const errors = [];
    if (!battle || typeof battle !== "object") return ["Battle must be an object."];
    if (!battle.id) errors.push("Missing battle id.");
    if (!battle.stage) errors.push("Missing stage id.");
    const schedule = stageFor(battle.stage);
    if (!schedule) errors.push("Unknown stage id: " + battle.stage);
    else if (!(schedule.parts || []).some(part => part.id === battle.id))
      errors.push("Battle ID is not scheduled for stage " + battle.stage + ".");
    if (!Array.isArray(battle.teamResults)) errors.push("teamResults must be an array.");
    if (!Array.isArray(battle.scores)) errors.push("scores must be an array.");
    const teamIds = new Set();
    for (const row of battle.teamResults || []) {
      if (!row.teamId) errors.push("A team result is missing teamId.");
      if (teamIds.has(String(row.teamId))) errors.push("Duplicate team result: " + row.teamId);
      teamIds.add(String(row.teamId));
      if (!Number.isInteger(Number(row.placement)) || Number(row.placement) < 1)
        errors.push("Invalid placement for team " + row.teamId + ".");
      if (row.score == null || !Number.isFinite(Number(row.score)) || Number(row.score) < 0)
        errors.push("Invalid official team score for team " + row.teamId + ".");
      if (row.participated === false && Number(row.score) !== 0)
        errors.push("Team " + row.teamId + " is marked as not participating but has a non-zero score.");
    }
    const accounts = new Set();
    for (const row of battle.scores || []) {
      if (!(row.account || row.username || row.playerId)) errors.push("A player result is missing account/username/playerId.");
      const key = accountKey(row.account || row.username || row.playerId);
      if (accounts.has(key)) errors.push("Duplicate player account in battle: " + key);
      accounts.add(key);
      if (row.score == null || !Number.isFinite(Number(row.score)) || Number(row.score) < 0)
        errors.push("Invalid player score for account " + key + ".");
    }
    return errors;
  }

  function saveImportedBattle(battle) {
    const errors = validateBattle(battle);
    if (errors.length) return { ok: false, errors };
    const index = results.battles.findIndex(row => row.id === battle.id);
    if (index >= 0) results.battles[index] = battle;
    else results.battles.push(battle);
    return { ok: true, errors: [] };
  }


  function advancementMetric(schedule) {
    if (schedule?.advancementMetric === "score" ||
        schedule?.advancementMetric === "adjustedAveragePlacement") {
      return schedule.advancementMetric;
    }
    return /^qualifier/.test(String(schedule?.id || ""))
      ? "adjustedAveragePlacement"
      : "score";
  }

  function sameAdvancementResult(a, b, metric) {
    if (!a || !b) return false;
    if (metric === "score") return a.score === b.score;
    return a.adjustedAveragePlacement === b.adjustedAveragePlacement &&
      a.score === b.score;
  }

  function stageResultStatus(stageId) {
    const schedule = stageFor(stageId);
    if (!schedule) return {
      stageId, exists: false, complete: false, expected: 0,
      imported: 0, missing: [], invalid: ["Unknown stage."]
    };
    const parts = schedule.parts || [];
    const stageBattles = (results.battles || []).filter(b => b.stage === stageId);
    const importedIds = new Set(stageBattles.map(b => b.id));
    const missing = parts.filter(part => !importedIds.has(part.id)).map(part => part.id);
    const invalid = [];
    if (stageBattles.length !== importedIds.size) {
      invalid.push("Duplicate battle ID in " + stageId + " results.");
    }
    for (const part of parts) {
      const matches = (results.battles || []).filter(b => b.id === part.id);
      if (matches.length > 1) {
        invalid.push(part.id + ": duplicate battle result entries.");
        continue;
      }
      const battle = matches[0] || null;
      if (!battle) continue;
      if (battle.stage !== stageId) invalid.push(part.id + ": wrong stage id.");
      if (!Array.isArray(battle.teamResults) || battle.teamResults.length === 0) {
        invalid.push(part.id + ": missing team results.");
        continue;
      }
      const ids = new Set();
      for (const row of battle.teamResults) {
        const id = String(row.teamId || "");
        if (!id) invalid.push(part.id + ": team result without teamId.");
        if (ids.has(id)) invalid.push(part.id + ": duplicate team " + id + ".");
        ids.add(id);
        if (!Number.isInteger(Number(row.placement)) || Number(row.placement) < 1)
          invalid.push(part.id + ": invalid placement for " + id + ".");
        if (!Number.isFinite(Number(row.score)) || Number(row.score) < 0)
          invalid.push(part.id + ": invalid score for " + id + ".");
      }
    }
    return {
      stageId, exists: true,
      complete: parts.length === 3 && missing.length === 0 && invalid.length === 0,
      expected: parts.length,
      imported: parts.length - missing.length,
      missing, invalid
    };
  }

  function stageTeams(stageId) {
    const schedule = stageFor(stageId);
    if (!schedule) return [];

    const expectedParts = schedule.parts || [];
    const expectedBattles = expectedParts.length || 3;
    const battles = (results.battles || []).filter(battle => battle.stage === stageId);
    const battleById = new Map(battles.map(battle => [battle.id, battle]));

    // A missing Battle is penalized only after every scheduled result has been
    // imported. This keeps live standings provisional while imports are pending.
    const allBattleResultsImported = expectedParts.length > 0 &&
      expectedParts.every(part => {
        const battle = battleById.get(part.id);
        return !!battle && getBattleTeamResults(battle).length > 0;
      });

    // In placement-ranked stages (Qualifiers) a team that fielded no player
    // in a Battle is treated as having missed it, even if Lichess still lists
    // it with score 0 and a placement. Score-ranked stages keep the row:
    // a missed Battle simply contributes zero there.
    const placementStage = advancementMetric(schedule) === "adjustedAveragePlacement";
    const rowsFor = battle => getBattleTeamResults(battle)
      .filter(row => !placementStage || row.participated);

    const partStats = expectedParts.map(part => {
      const battle = battleById.get(part.id);
      const teamResults = battle ? rowsFor(battle) : [];
      const lastPlacement = teamResults.reduce(
        (maximum, row) => Math.max(maximum, row.placement), 0
      );
      return {
        id: part.id,
        teamResults: new Map(teamResults.map(row => [row.teamId, row])),
        // There is no placement 0. For the adjusted placement average, a
        // missed Battle is therefore ranked one place below the last team.
        missingPlacement: lastPlacement + 1
      };
    });

    const aggregate = new Map();
    for (const battle of battles) {
      for (const row of rowsFor(battle)) {
        if (!aggregate.has(row.teamId)) aggregate.set(row.teamId, {
          teamId: row.teamId,
          team: row.team,
          score: 0,
          battles: 0,
          placements: [],
          bestPlacement: Infinity
        });
        const item = aggregate.get(row.teamId);
        item.score += row.score; // A missed Battle contributes zero team score.
        item.battles += 1;
        item.placements.push(row.placement);
        item.bestPlacement = Math.min(item.bestPlacement, row.placement);
      }
    }

    let rows = [...aggregate.values()].map(item => {
      const battlePlacements = partStats.map(part => {
        const result = part.teamResults.get(item.teamId);
        return result ? result.placement : null;
      });
      const playedPlacements = battlePlacements.filter(Number.isFinite);
      const averagePlacement = playedPlacements.length
        ? playedPlacements.reduce((sum, value) => sum + value, 0) / playedPlacements.length
        : null;

      const applyMissingPenalty =
        schedule.missingBattlePolicy === "zero-score-last-place-plus-one" &&
        allBattleResultsImported;
      const rankingPlacements = partStats.map(part => {
        const result = part.teamResults.get(item.teamId);
        if (result) return result.placement;
        return applyMissingPenalty ? part.missingPlacement : null;
      }).filter(Number.isFinite);
      const adjustedAveragePlacement = rankingPlacements.length
        ? rankingPlacements.reduce((sum, value) => sum + value, 0) / rankingPlacements.length
        : null;

      return {
        ...item,
        placements: item.placements,
        battlePlacements,
        averagePlacement,
        adjustedAveragePlacement,
        expectedBattles,
        missingBattles: applyMissingPenalty ? expectedBattles - playedPlacements.length : null,
        stageResultsComplete: allBattleResultsImported,
        complete: item.battles === expectedBattles
      };
    });

    // Teams already qualified in qualifier 1 are not eligible in qualifier 2.
    if (stageId === "qualifier-2") {
      const excluded = new Set(qualification("qualifier-1")
        .filter(row => row.qualified).map(row => row.teamId));
      rows = rows.filter(row => !excluded.has(row.teamId));
    }

    // Qualifiers rank by adjusted average placement, then team score.
    // Quarterfinals and semifinals rank by the combined official team score.
    // This follows the published stage rules and prevents an implicit
    // placement-based tiebreak in knockout rounds.
    const metric = advancementMetric(schedule);
    rows.sort((a, b) => {
      if (metric === "score") return b.score - a.score || a.team.localeCompare(b.team);
      return a.adjustedAveragePlacement - b.adjustedAveragePlacement ||
        b.score - a.score || a.team.localeCompare(b.team);
    });
    let rank = 0;
    rows.forEach((row, index) => {
      const previous = rows[index - 1];
      if (!previous || !sameAdvancementResult(previous, row, metric)) rank = index + 1;
      row.rank = rank;
      row.tieAtCutoff = false;
    });
    return rows;
  }

  function qualification(stageId) {
    const schedule = stageFor(stageId);
    const limit = schedule?.advance;
    const rows = stageTeams(stageId);
    if (!Number.isInteger(limit)) return rows.map(row => ({ ...row, qualified: false }));
    const metric = advancementMetric(schedule);
    const boundary = rows[limit - 1];
    const next = rows[limit];
    const tiedAtBoundary = !!boundary && !!next &&
      sameAdvancementResult(boundary, next, metric);
    const ranked = rows.map(row => {
      const tieAtCutoff = tiedAtBoundary && boundary &&
        sameAdvancementResult(row, boundary, metric);
      return {
        ...row,
        qualified: row.rank <= limit && !tieAtCutoff,
        tieAtCutoff,
        manualTieResolution: false
      };
    });
    return applyTieResolution(stageId, ranked, limit);
  }

  // A tie at the qualification boundary is never decided automatically. An
  // organizer may record the decision in data/elimination.json under
  // tieResolutions[stageId].qualifiedTeamIds. It is applied only if it keeps
  // every clearly qualified team, adds only tied teams and fills exactly the
  // advancing places. The automation additionally verifies its results
  // fingerprint before any Lichess team list is changed.
  function tieResolutionStatus(stageId, rows, limit) {
    const resolution = tieResolutions?.[stageId];
    const tied = rows.filter(row => row.tieAtCutoff);
    if (!tied.length) return { needed: false, valid: false, provided: !!resolution };
    if (!resolution || !Array.isArray(resolution.qualifiedTeamIds)) {
      return { needed: true, valid: false, provided: false };
    }
    const chosen = resolution.qualifiedTeamIds.map(String);
    const chosenSet = new Set(chosen);
    const tiedSet = new Set(tied.map(row => row.teamId));
    const clear = rows.filter(row => row.qualified).map(row => row.teamId);
    const valid = chosenSet.size === chosen.length &&
      chosen.length === limit &&
      clear.every(id => chosenSet.has(id)) &&
      chosen.every(id => clear.includes(id) || tiedSet.has(id));
    return { needed: true, valid, provided: true };
  }

  function applyTieResolution(stageId, rows, limit) {
    const status = tieResolutionStatus(stageId, rows, limit);
    if (!status.needed || !status.valid) return rows;
    const chosen = new Set(tieResolutions[stageId].qualifiedTeamIds.map(String));
    return rows.map(row => row.tieAtCutoff ? {
      ...row,
      qualified: chosen.has(row.teamId),
      tieAtCutoff: false,
      manualTieResolution: true
    } : row);
  }

  function finalTeams() {
    const finalStages = schedules.filter(s => /^finals-day-/.test(s.id));
    const aggregate = new Map();
    for (const stage of finalStages) {
      for (const battle of (results.battles || []).filter(b => b.stage === stage.id)) {
        for (const row of getBattleTeamResults(battle)) {
          if (!aggregate.has(row.teamId)) aggregate.set(row.teamId, {
            teamId: row.teamId, team: row.team, score: 0, battles: 0, stages: {}
          });
          const item = aggregate.get(row.teamId);
          item.score += row.score;
          item.battles += 1;
          item.stages[stage.id] = (item.stages[stage.id] || 0) + row.score;
        }
      }
    }
    const sorted = [...aggregate.values()].sort((a, b) => b.score - a.score || a.team.localeCompare(b.team));
    const tiedForFirst = sorted.length > 1 && sorted[0].score === sorted[1].score;
    let rank = 0;
    return sorted.map((row, index) => {
      if (index === 0 || row.score !== sorted[index - 1].score) rank = index + 1;
      return {
        ...row,
        rank,
        tieForFirst: tiedForFirst && row.score === sorted[0].score
      };
    });
  }

  function individualTotals() {
    const totals = new Map();
    for (const battle of (results.battles || [])) {
      for (const row of getBattlePlayerScores(battle)) {
        if (!totals.has(row.account)) totals.set(row.account, {
          account: row.account, name: row.name, teamIds: new Set(), score: 0, battles: 0
        });
        const item = totals.get(row.account);
        item.score += row.score;
        item.battles += 1;
        if (row.teamId) item.teamIds.add(row.teamId);
      }
    }
    const sorted = [...totals.values()].map(row => ({
      ...row,
      teamIds: [...row.teamIds],
      teams: [...row.teamIds].map(id => teamMap[id]?.name || id)
    })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    const tiedForFirst = sorted.length > 1 && sorted[0].score === sorted[1].score;
    let rank = 0;
    return sorted.map((row, index) => {
      if (index === 0 || row.score !== sorted[index - 1].score) rank = index + 1;
      return {
        ...row,
        rank,
        tieForFirst: tiedForFirst && row.score === sorted[0].score
      };
    });
  }

  function battleStatus() {
    return schedules.map(stage => ({
      stageId: stage.id,
      stageName: stage.name,
      battles: (stage.parts || []).map(part => ({
        id: part.id,
        name: part.name,
        imported: !!battleById(part.id)
      }))
    }));
  }

  return {
    validateBattle, saveImportedBattle, battleStatus,
    getBattleTeamResults, getBattlePlayerScores, stageResultStatus,
    teamScoresForBattle: getBattleTeamResults,
    stageTeams, qualification, finalTeams, individualTotals
  };
})();
window.UBWCEngine = window.createUBWCEngine();

window.loadUBWCData = async function() {
  const [config, teams, players, results, tournaments, elimination] = await Promise.all([
    fetch("./data/config.json", { cache: "no-store" }).then(r => r.json()),
    fetch("./data/teams.json", { cache: "no-store" }).then(r => r.json()),
    fetch("./data/players.json", { cache: "no-store" }).then(r => r.json()),
    fetch("./data/results.json", { cache: "no-store" }).then(r => r.json()),
    fetch("./data/tournaments.json", { cache: "no-store" }).then(r => r.json()),
    // Optional: organizer decisions for ties at a qualification boundary.
    fetch("./data/elimination.json", { cache: "no-store" })
      .then(r => r.ok ? r.json() : {}).catch(() => ({}))
  ]);
  window.UBWC_CONFIG = config;
  window.UBWC_DATA = {
    teams: teams.teams || [],
    players: players.players || [],
    results: results || { battles: [] },
    tournaments,
    tieResolutions: elimination?.tieResolutions || {}
  };
  // Rebuild the engine after data loading so it closes over the loaded data,
  // not the empty placeholders present when this script first executed.
  window.UBWCEngine = window.createUBWCEngine();
  return window.UBWCEngine;
};
