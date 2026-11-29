loadUBWCData().then(engine => {
  const body = document.getElementById("standings-body");
  const selector = document.getElementById("stage-selector");
  const status = document.getElementById("import-status");
  const stages = window.UBWC_DATA.tournaments.schedule || [];
  const options = [...stages.filter(s => !/^finals-day-/.test(s.id)).map(s => ({ id: s.id, name: s.name })), { id: "final-overall", name: "Final overall ranking" }];

  selector.innerHTML = options.map(s => `<option value="${s.id}">${s.name}</option>`).join("");

  function render(stageId) {
    const isFinalOverall = stageId === "final-overall";
    const rows = isFinalOverall ? engine.finalTeams() : engine.qualification(stageId);
    const imported = engine.battleStatus().flatMap(s => s.battles).filter(b => b.imported).length;
    const total = engine.battleStatus().flatMap(s => s.battles).length;
    status.textContent = `${imported} of ${total} Battles imported`;

    const headings = document.querySelectorAll("#standings-table thead th");
    headings[2].textContent = isFinalOverall ? "Final day scores" : "Battle placements";
    headings[3].textContent = isFinalOverall ? "Total team score" : "Average placement";
    headings[4].textContent = isFinalOverall ? "Battles" : "Total Lichess score";
    headings[5].textContent = "Status";

    body.innerHTML = rows.length ? rows.map(row => {
      const detail = isFinalOverall
        ? Object.entries(row.stages).map(([id, score]) => {
            const stage = stages.find(s => s.id === id);
            return `${stage?.name || id}: ${Number(score).toLocaleString()}`;
          }).join("<br>")
        : row.placements.join(", ");
      const average = isFinalOverall ? row.battles : row.averagePlacement.toFixed(2);
      const score = isFinalOverall ? row.score.toLocaleString() : row.score.toLocaleString();
      const state = isFinalOverall
        ? (row.battles === 9 ? "Complete" : `${row.battles}/9 Battles`)
        : (row.tieAtCutoff ? "Tie needs review" : !row.complete ? `Incomplete (${row.battles}/${row.expectedBattles})` : row.qualified ? "Qualified" : "—");
      return `<tr class="${row.qualified ? "qualified" : ""}">
        <td>${row.rank}</td><td>${escapeHtml(row.team)}</td><td>${detail || "—"}</td>
        <td>${average}</td><td>${score}</td><td>${state}</td>
      </tr>`;
    }).join("") : `<tr><td colspan="6">No results imported for this stage yet.</td></tr>`;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[char]));
  }

  selector.addEventListener("change", event => render(event.target.value));
  render(options[0]?.id || "final-overall");
}).catch(error => {
  const body = document.getElementById("standings-body");
  if (body) body.innerHTML = '<tr><td colspan="6">Standings could not be loaded. Please try again later.</td></tr>';
  console.error(error);
});
