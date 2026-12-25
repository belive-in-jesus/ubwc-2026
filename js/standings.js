loadUBWCData().then(engine => {
  const body = document.getElementById("standings-body");
  const selector = document.getElementById("stage-selector");
  const status = document.getElementById("import-status");
  const stageLiveStatus = document.getElementById("stage-live-status");
  const stages = window.UBWC_DATA.tournaments.schedule || [];
  const options = [
    ...stages.filter(stage => !/^finals-day-/.test(stage.id)).map(stage => ({ id: stage.id, name: stage.name })),
    { id: "final-overall", name: "Final overall ranking" }
  ];

  selector.innerHTML = options.map(stage => `<option value="${escapeHtml(stage.id)}">${escapeHtml(stage.name)}</option>`).join("");

  function render(stageId) {
    const isFinalOverall = stageId === "final-overall";
    const rows = isFinalOverall ? engine.finalTeams() : engine.qualification(stageId);
    const battleStatus = engine.battleStatus();
    const allBattles = battleStatus.flatMap(stage => stage.battles);
    const imported = allBattles.filter(battle => battle.imported).length;
    status.textContent = `${imported} of ${allBattles.length} Battles imported`;

    const currentStage = stages.find(stage => stage.id === stageId);
    const importStatus = isFinalOverall ? null : engine.stageResultStatus(stageId);
    const stageComplete = rows.length > 0 && rows.every(row => row.stageResultsComplete);
    if (stageLiveStatus) {
      if (isFinalOverall) {
        stageLiveStatus.textContent = "Overall final standings combine all nine Final Battles. Results remain provisional while Final Battles are still being imported.";
      } else if (importStatus?.complete) {
        stageLiveStatus.textContent = "Daily results complete: all " + importStatus.expected + " official Battles have been imported. The final qualification calculation includes penalties for missed Battles.";
      } else if (importStatus?.imported > 0) {
        stageLiveStatus.textContent = "Intermediate update: " + importStatus.imported + " of " + importStatus.expected + " official Battles imported. This ranking is provisional; missing-Battle penalties have not been applied yet.";
      } else {
        stageLiveStatus.textContent = "No results imported for this stage yet. The standings will update after the first finished Battle is imported.";
      }
    }
    const advance = currentStage?.advance;
    const isQualifier = !isFinalOverall && (
      currentStage?.advancementMetric === "adjustedAveragePlacement" || /^qualifier/.test(stageId)
    );
    const usesScoreRanking = !isFinalOverall && !isQualifier;

    const headings = document.querySelectorAll("#standings-table thead th");
    headings[2].textContent = isFinalOverall ? "Final day scores" : "Battle placements";
    headings[3].textContent = isFinalOverall
      ? "Battles recorded"
      : (usesScoreRanking ? "Battles played" : "Played average");
    const usesMissingBattlePenalty = currentStage?.missingBattlePolicy === "zero-score-last-place-plus-one";
    headings[4].textContent = isQualifier
      ? (stageComplete ? "Adjusted average" : "Provisional adjusted average")
      : "Adjusted average";
    headings[4].hidden = isFinalOverall || usesScoreRanking;
    headings[5].textContent = isFinalOverall ? "Total team score" : "Total Lichess score";
    headings[6].textContent = isFinalOverall ? "Progress" : "Current outlook";

    body.innerHTML = rows.length ? rows.map(row => {
      const detail = isFinalOverall
        ? Object.entries(row.stages).map(([id, score]) => {
            const stage = stages.find(item => item.id === id);
            return `${escapeHtml(stage?.name || id)}: ${Number(score).toLocaleString()}`;
          }).join("<br>")
        : (row.battlePlacements || row.placements).map(value => value == null ? "—" : value).join(", ");

      const adjustedAverageCell = isQualifier
        ? `<td>${row.adjustedAveragePlacement.toFixed(2)}</td>`
        : "";

      let outlook = "";
      let outlookClass = "";
      let progress = "";

      if (isFinalOverall) {
        if (row.tieForFirst) {
          outlook = "Tie for 1st · review";
          outlookClass = "outlook-review";
        } else {
          outlook = row.battles === 9 ? "Complete" : "In progress";
          outlookClass = row.battles === 9 ? "outlook-on-track" : "outlook-neutral";
        }
        progress = `${row.battles}/9 Battles recorded`;
      } else {
        progress = `${row.battles}/${row.expectedBattles} Battles played`;
        if (row.tieAtCutoff) {
          outlook = "Tie needs review";
          outlookClass = "outlook-review";
        } else if (Number.isInteger(advance) && row.rank <= advance) {
          outlook = stageComplete ? "Qualified" : "On track · provisional";
          outlookClass = "outlook-on-track";
        } else if (Number.isInteger(advance) && row.rank <= advance + 3) {
          outlook = "Close to cutoff";
          outlookClass = "outlook-close";
        } else {
          outlook = "Outside current cutoff";
          outlookClass = "outlook-outside";
        }
      }

      return `<tr class="${row.qualified ? "qualified" : ""}">
        <td>${row.rank}</td>
        <td>${escapeHtml(row.team)}</td>
        <td>${detail || "—"}</td>
        <td>${isFinalOverall || usesScoreRanking ? row.battles : row.averagePlacement.toFixed(2)}</td>
        ${adjustedAverageCell}
        <td>${Number(row.score).toLocaleString()}</td>
        <td><span class="outlook-pill ${outlookClass}">${escapeHtml(outlook)}</span><small class="outlook-progress">${escapeHtml(progress)}</small></td>
      </tr>`;
    }).join("") : `<tr><td colspan="${isFinalOverall || usesScoreRanking ? 6 : 7}">No results imported for this stage yet.</td></tr>`;
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[char]));
  }

  selector.addEventListener("change", event => render(event.target.value));
  render(options[0]?.id || "final-overall");
}).catch(error => {
  const body = document.getElementById("standings-body");
  if (body) body.innerHTML = '<tr><td colspan="7">Standings could not be loaded. Please try again later.</td></tr>';
  console.error(error);
});