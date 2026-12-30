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
  // Open directly on the three-day Team Championship total. The approved
  // finalist roster is seeded, so all ten teams appear before the first result.
  const defaultStage = options.find(stage => stage.id === "final-overall")?.id || options[0]?.id;
  selector.value = defaultStage;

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
        const finalProgress = engine.finalProgress();
        if (finalProgress.complete) {
          stageLiveStatus.textContent =
            "Final results complete: all " + finalProgress.expectedBattles +
            " official Battles across all " + finalProgress.expectedDays +
            " Final days have been imported. This is the completed overall team ranking.";
        } else if (finalProgress.importedBattles > 0) {
          stageLiveStatus.textContent =
            "Provisional overall standings: " + finalProgress.importedBattles +
            " of " + finalProgress.expectedBattles + " Final Battles imported; " +
            finalProgress.completedDays + " of " + finalProgress.expectedDays +
            " full Final days complete. Totals update as official Lichess results are imported; pending Battles are not included yet.";
        } else {
          stageLiveStatus.textContent =
            "The ten qualified finalists are listed below. No official Final results have been imported yet; totals are waiting for the first Battle and positions are not ranked.";
        }
      } else if (importStatus?.complete) {
        stageLiveStatus.textContent = "Daily results complete: all " + importStatus.expected + " official Battles have been imported. Teams are ranked by their combined official Lichess team score; a missed Battle adds zero points.";
      } else if (importStatus?.imported > 0) {
        stageLiveStatus.textContent = "Intermediate update: " + importStatus.imported + " of " + importStatus.expected + " official Battles imported. This ranking is provisional while the remaining Battles can still add team points. A missed Battle adds zero points.";
      } else if (stageId === "qualifier-2") {
        stageLiveStatus.textContent = "Part 1 has been reported complete. Its official Lichess result is still awaiting import. The standings will appear once Lichess confirms the Battle as finished; all positions remain provisional until Parts 2 and 3 are imported.";
      } else {
        stageLiveStatus.textContent = "No results imported for this stage yet. The standings will update after the first finished Battle is imported.";
      }
    }
    const advance = currentStage?.advance;

    const headings = document.querySelectorAll("#standings-table thead th");
    headings[2].textContent = isFinalOverall ? "Final day scores" : "Battle placements";
    headings[3].textContent = isFinalOverall ? "Battles recorded" : "Battles played";
    headings[4].textContent = isFinalOverall ? "Total team score" : "Total Lichess score";
    headings[5].textContent = isFinalOverall ? "Progress" : "Current outlook";

    const emptyMessage = isFinalOverall
      ? "The finalist roster is not available yet. The standings will appear after semifinal qualification is published."
      : stageId === "qualifier-2"
        ? "Part 1 has been reported complete. Waiting for its official Lichess result to be imported."
        : "No results imported for this stage yet.";
    const explanation = document.querySelector(".outlook-explanation");
    if (explanation) {
      explanation.textContent = isFinalOverall
        ? "The provisional Final ranking adds official Lichess team points from all nine Battles across the three Final days. Each day column shows its current subtotal and how many of that day's three Battles have been imported. Totals update automatically as new finished Battles are imported; the Team Champion is confirmed only when all nine results are available."
        : "The ranking stays provisional until all three official Battle results for the selected stage have been imported. Teams are ranked only by the sum of their official Lichess team points. A missed Battle adds zero points. Battle placements are displayed for reference only and do not affect qualification or ranking.";
    }

    body.innerHTML = rows.length ? rows.map(row => {
      const detail = isFinalOverall
        ? engine.finalProgress().byDay.map(day => {
            const score = Number(row.stages[day.stageId] || 0).toLocaleString();
            const value = day.importedBattles > 0
              ? `${score} (${day.importedBattles}/${day.expectedBattles})`
              : "—";
            return `${escapeHtml(day.name)}: ${value}`;
          }).join("<br>")
        : (row.battlePlacements || row.placements).map(value => value == null ? "—" : value).join(", ");

      let outlook = "";
      let outlookClass = "";
      let progress = "";

      if (isFinalOverall) {
        if (row.tieForFirst) {
          outlook = "Tie for 1st · review";
          outlookClass = "outlook-review";
        } else if (!row.hasFinalResults) {
          outlook = "Awaiting first result";
          outlookClass = "outlook-neutral";
        } else if (row.finalResultsComplete && row.battles === 9) {
          outlook = "Complete";
          outlookClass = "outlook-on-track";
        } else {
          outlook = "Provisional";
          outlookClass = "outlook-neutral";
        }
        progress = `${row.battles}/9 team results recorded`;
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
        <td>${row.rank == null ? "—" : row.rank}</td>
        <td>${escapeHtml(row.team)}</td>
        <td>${detail || "—"}</td>
        <td>${row.battles}</td>
        <td>${Number(row.score).toLocaleString()}</td>
        <td><span class="outlook-pill ${outlookClass}">${escapeHtml(outlook)}</span><small class="outlook-progress">${escapeHtml(progress)}</small></td>
      </tr>`;
    }).join("") : `<tr><td colspan="6">${escapeHtml(emptyMessage)}</td></tr>`;
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[char]));
  }

  selector.addEventListener("change", event => render(event.target.value));
  render(defaultStage);
}).catch(error => {
  const body = document.getElementById("standings-body");
  if (body) body.innerHTML = '<tr><td colspan="6">Standings could not be loaded. Please try again later.</td></tr>';
  console.error(error);
});
