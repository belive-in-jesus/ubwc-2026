loadUBWCData().then(engine => {
  const body = document.getElementById("players-body");
  // data/config.json -> visibility.playersPublished controls publication.
  if (window.UBWC_CONFIG?.visibility?.playersPublished !== true) {
    body.innerHTML = '<tr><td colspan="4">' + escapeHtml(
      window.UBWC_CONFIG?.messages?.players ||
      "The individual ranking will be published when official tournament results are available."
    ) + '</td></tr>';
    return;
  }
  const rows = engine.individualTotals();
  body.innerHTML = rows.length ? rows.map(player => `
    <tr><td>${player.rank}</td><td>${escapeHtml(player.name)}</td>
    <td>${escapeHtml(player.teams.join(", ") || "—")}</td>
    <td>${player.score.toLocaleString()}</td></tr>`).join("") :
    '<tr><td colspan="4">No imported player results yet.</td></tr>';

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[char]));
  }
}).catch(error => {
  const body = document.getElementById("players-body");
  if (body) body.innerHTML = '<tr><td colspan="4">Player ranking could not be loaded.</td></tr>';
  console.error(error);
});
