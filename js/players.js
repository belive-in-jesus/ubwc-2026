loadUBWCData().then(engine => {
  const rows = engine.individualTotals();
  const body = document.getElementById("players-body");
  body.innerHTML = rows.length ? rows.map(player => `
    <tr><td>${player.rank}</td><td>${escapeHtml(player.name)}</td>
    <td>${escapeHtml(player.teams.join(", ") || "—")}</td>
    <td>${player.score.toLocaleString()}</td></tr>`).join("") :
    '<tr><td colspan="4">No imported player results yet.</td></tr>';

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[char]));
  }
}).catch(error => {
  const body = document.getElementById("players-body");
  if (body) body.innerHTML = '<tr><td colspan="4">Player ranking could not be loaded.</td></tr>';
  console.error(error);
});
