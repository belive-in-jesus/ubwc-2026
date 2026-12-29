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
  // Open the standings page on the currently active knockout stage. Results remain provisional until all three Battles are imported.
  const defaultStage = options.find(stage => stage.id === "quarterfinals")?.id || options[0]?.id || "final-overall";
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
        stageLiveStatus.textContent = "Overall final standings combine all nine Final Battles. Results remain provisional while Final Battles are still being imported.";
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

    const emptyMessage = stageId === "qualifier-2"
      ? "Part 1 has been reported complete. Waiting for its official Lichess result to be imported."
      : "No results imported for this stage yet.";
    body.innerHTML = rows.length ? rows.map(row => {
      const detail = isFinalOverall
        ? Object.entries(row.stages).map(([id, score]) => {
            const stage = stages.find(item => item.id === id);
            return `${escapeHtml(stage?.name || id)}: ${Number(score).toLocaleString()}`;
          }).join("<br>")
        : (row.battlePlacements || row.placements).map(value => value == null ? "—" : value).join(", ");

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
