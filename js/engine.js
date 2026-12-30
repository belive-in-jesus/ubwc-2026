/*
 UBWC Standing Engine V5
 Canonical input: data/results.json
 Each battle stores official Lichess team results and player results separately.
 Team stages: summed official Lichess team score is the only ranking criterion.
 Missed Battles add zero team points. Cutoff ties require manual organizer review.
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
  const elimination = data.elimination || {};
  const teamMap = Object.fromEntries(teams.map(t => [String(t.id), t]));
  const playerMap = Object.fromEntries(players.map(p => [String(p.id), p]));
  const schedules = tournamentData.schedule || [];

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
      score: num(row.score)
    })).filter(row => row.teamId);
  }

  function getBattlePlayerScores(battle) {
    return (battle?.scores || []).map(row => ({
      ...row,
      playerId: String(row.playerId || ""),
      account: accountKey(row.account || row.username || row.playerId),
      player: playerMap[String(row.playerId)] || null,
      name: row.name || playerMap[String(row.playerId)]?.name || row.account || row.username || row.playerId,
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


  function sameAdvancementResult(a, b) {
    return !!a && !!b && a.score === b.score;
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

    // Results are complete only when all scheduled Battle result files have
    // been imported. Until then, current score totals remain provisional.
    const allBattleResultsImported = expectedParts.length > 0 &&
      expectedParts.every(part => {
        const battle = battleById.get(part.id);
        return !!battle && getBattleTeamResults(battle).length > 0;
      });

    const partStats = expectedParts.map(part => {
      const battle = battleById.get(part.id);
      const teamResults = battle ? getBattleTeamResults(battle) : [];
      return {
        id: part.id,
        teamResults: new Map(teamResults.map(row => [row.teamId, row]))
      };
    });

    const aggregate = new Map();
    for (const battle of battles) {
      for (const row of getBattleTeamResults(battle)) {
        if (!aggregate.has(row.teamId)) aggregate.set(row.teamId, {
          teamId: row.teamId,
          team: row.team,
          score: 0,
          battles: 0,
          placements: [],
          bestPlacement: Infinity
        });
        const item = aggregate.get(row.teamId);
        item.score += row.score; // A missed Battle contributes zero team points.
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

      return {
        ...item,
        placements: item.placements,
        battlePlacements,
        averagePlacement,
        expectedBattles,
        missingBattles: expectedBattles - item.battles,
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

    // Every team stage is ranked by total official Lichess team score only.
    // Battle placements and number of Battles played do not change the score.
    rows.sort((a, b) => b.score - a.score || a.team.localeCompare(b.team));
    let rank = 0;
    rows.forEach((row, index) => {
      const previous = rows[index - 1];
      if (!previous || !sameAdvancementResult(previous, row)) rank = index + 1;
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
    const boundary = rows[limit - 1];
    const next = rows[limit];
    const tiedAtBoundary = !!boundary && !!next &&
      sameAdvancementResult(boundary, next);
    return rows.map(row => {
      const tieAtCutoff = tiedAtBoundary && boundary &&
        sameAdvancementResult(row, boundary);
      return {
        ...row,
        qualified: row.rank <= limit && !tieAtCutoff,
        tieAtCutoff
      };
    });
  }

  function finalProgress() {
    const finalStages = schedules.filter(stage => /^finals-day-/.test(stage.id));
    const byDay = finalStages.map(stage => {
      const parts = stage.parts || [];
      const importedBattles = parts.filter(part => {
        const battle = battleById(part.id);
        return !!battle && getBattleTeamResults(battle).length > 0;
      }).length;
      return {
        stageId: stage.id,
        name: stage.name,
        importedBattles,
        expectedBattles: parts.length,
        complete: parts.length > 0 && importedBattles === parts.length
      };
    });
    const expectedBattles = byDay.reduce((sum, day) => sum + day.expectedBattles, 0);
    const importedBattles = byDay.reduce((sum, day) => sum + day.importedBattles, 0);
    return {
      importedBattles,
      expectedBattles,
      completedDays: byDay.filter(day => day.complete).length,
      expectedDays: byDay.length,
      complete: expectedBattles > 0 && importedBattles === expectedBattles &&
        byDay.every(day => day.complete),
      byDay
    };
  }

  function finalTeams() {
    const finalStages = schedules.filter(stage => /^finals-day-/.test(stage.id));
    const progress = finalProgress();
    const approvedFinalists = Array.isArray(elimination.currentTeamIds)
      ? elimination.currentTeamIds
      : (elimination.transitions?.semifinals?.qualifiedTeamIds || []);
    const roster = [...new Set(approvedFinalists.map(id => String(id || "")).filter(Boolean))];
    const aggregate = new Map();

    // Seed all approved finalists so the provisional table is visible before
    // the first Final result is imported. A zero total is not treated as a tie.
    for (const teamId of roster) {
      aggregate.set(teamId, {
        teamId,
        team: teamMap[teamId]?.name || teamId,
        score: 0,
        battles: 0,
        stages: {},
        stageBattleCounts: {}
      });
    }

    for (const stage of finalStages) {
      for (const battle of (results.battles || []).filter(item => item.stage === stage.id)) {
        for (const row of getBattleTeamResults(battle)) {
          if (!aggregate.has(row.teamId)) aggregate.set(row.teamId, {
            teamId: row.teamId,
            team: row.team,
            score: 0,
            battles: 0,
            stages: {},
            stageBattleCounts: {}
          });
          const item = aggregate.get(row.teamId);
          item.score += row.score;
          item.battles += 1;
          item.stages[stage.id] = (item.stages[stage.id] || 0) + row.score;
          item.stageBattleCounts[stage.id] = (item.stageBattleCounts[stage.id] || 0) + 1;
          if (!item.team || item.team === item.teamId) item.team = row.team;
        }
      }
    }

    const sorted = [...aggregate.values()].sort((a, b) =>
      b.score - a.score || a.team.localeCompare(b.team)
    );
    const hasFinalResults = progress.importedBattles > 0;
    const tiedForFirst = hasFinalResults && sorted.length > 1 &&
      sorted[0].score > 0 && sorted[0].score === sorted[1].score;
    let rank = 0;

    return sorted.map((row, index) => {
      if (!hasFinalResults) {
        rank = null;
      } else {
        if (index === 0 || row.score !== sorted[index - 1].score) rank = index + 1;
      }
      return {
        ...row,
        rank,
        tieForFirst: tiedForFirst && row.score === sorted[0].score,
        hasFinalResults,
        finalResultsComplete: progress.complete,
        finalBattlesImported: progress.importedBattles,
        expectedFinalBattles: progress.expectedBattles,
        finalDaysCompleted: progress.completedDays,
        expectedFinalDays: progress.expectedDays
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
    stageTeams, qualification, finalTeams, finalProgress, individualTotals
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
    fetch("./data/elimination.json", { cache: "no-store" }).then(r => r.json())
  ]);
  window.UBWC_CONFIG = config;
  window.UBWC_DATA = {
    teams: teams.teams || [],
    players: players.players || [],
    results: results || { battles: [] },
    tournaments,
    elimination
  };
  // Rebuild the engine after data loading so it closes over the loaded data,
  // not the empty placeholders present when this script first executed.
  window.UBWCEngine = window.createUBWCEngine();
  return window.UBWCEngine;
};
