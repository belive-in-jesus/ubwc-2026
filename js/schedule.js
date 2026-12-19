const list = document.getElementById("schedule-list");

const stageDescriptions = {
  "qualifier-1": "Your first chance to qualify for the UBWC main event. All three Battles below are parts of this one qualifier day. The top 10 teams qualify.",
  "qualifier-2": "A second chance to qualify for the same main event, for teams that did not qualify on 25 December. All three Battles below count as one qualifier result. The top 10 teams qualify.",
  "quarterfinals": "The 20 qualified teams compete. The best 15 teams advance based on the combined results of all three Battles.",
  "semifinals": "The 15 remaining teams compete for 10 places in the three-day final. Results from all three Battles are combined.",
  "finals-day-1": "The 10 finalist teams begin the final series. Results from all three final days decide the UBWC Team Champion.",
  "finals-day-2": "Second day of the final series. All three Battles count towards the overall team championship.",
  "finals-day-3": "The final three Battles complete the team championship. The highest combined score over all three final days wins."
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

function formatDate(dateString, timeZone = "UTC") {
  const date = new Date(`${dateString}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric"
  }).format(date).toUpperCase();
}

function stageLabel(stage) {
  if (stage.id === "qualifier-1") return "1ST QUALIFIER";
  if (stage.id === "qualifier-2") return "2ND QUALIFIER";
  if (stage.id === "quarterfinals") return "QUARTERFINALS";
  if (stage.id === "semifinals") return "SEMIFINALS";
  if (stage.id.startsWith("finals-day-")) return `FINALS · DAY ${stage.id.slice(-1)}`;
  return stage.name.toUpperCase();
}

function stageOutcome(stage) {
  if (Number.isInteger(stage.advance)) return `TOP ${stage.advance} ${stage.id.startsWith("qualifier") ? "QUALIFY" : "ADVANCE"}`;
  if (stage.id.startsWith("finals-day-")) return "FINAL";
  return "STAGE";
}

function timingNote(stage, dailyBattle) {
  if (stage.id.startsWith("qualifier")) {
    return '<p class="muted"><strong>Timing:</strong> The original Lichess start times and 30-minute breaks remain unchanged.</p>';
  }
  if (!dailyBattle) return "";
  return `<p class="muted"><strong>Separate ${escapeHtml(dailyBattle.name)} series:</strong> ${escapeHtml(dailyBattle.displayStartTime)}–${escapeHtml(dailyBattle.displayEndTime)} UTC. UBWC then starts at 13:40, 15:20 and 17:00 UTC, with 10-minute breaks. All times shown here are UTC.</p>`;
}

async function renderSchedule() {
  if (!list) return;

  try {
    const response = await fetch("./data/tournaments.json", { cache: "no-store" });
    if (!response.ok) throw new Error("Schedule unavailable");
    const data = await response.json();
    const stages = (data.schedule || []).slice().sort((a, b) => a.date.localeCompare(b.date));

    if (!stages.length) {
      list.innerHTML = '<p class="muted">The tournament schedule has not been published yet.</p>';
      return;
    }

    list.innerHTML = stages.map(stage => {
      const parts = (stage.parts || []).map((part, index) => {
        const url = part.url || (part.id ? `https://lichess.org/tournament/${encodeURIComponent(part.id)}` : "");
        if (!url) return "";
        const timeLabel = part.displayStartTime && part.displayEndTime
          ? ` · ${part.displayStartTime}–${part.displayEndTime} UTC`
          : "";
        const label = `Part ${index + 1}${timeLabel}`;
        return `<a class="button ghost" href="${escapeHtml(url)}" target="_blank" rel="noopener" aria-label="${escapeHtml(stage.name)} — ${escapeHtml(label)}">${escapeHtml(label)} ↗</a>`;
      }).join("");

      return `
        <article class="timeline-item">
          <div class="date"><small>${escapeHtml(stageLabel(stage))}</small>${escapeHtml(formatDate(stage.date, data.displayTimezone || "UTC"))}</div>
          <div>
            <h3>${escapeHtml(stage.name)}</h3>
            <p>${escapeHtml(stageDescriptions[stage.id] || "Open the Lichess links below for Battle details and start times.")}</p>
            ${timingNote(stage, data.format?.dailyBattle)}
            <div class="schedule-parts">${parts}</div>
          </div>
          <div class="result">${escapeHtml(stageOutcome(stage))}</div>
        </article>
      `;
    }).join("");
  } catch (error) {
    list.innerHTML = '<p class="muted">The schedule could not be loaded. Please try again later.</p>';
    console.error("UBWC schedule:", error);
  }
}

renderSchedule();