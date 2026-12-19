const list = document.getElementById("schedule-list");

const stageDescriptions = {
  "qualifier-1": "Your first chance to reach the UBWC main event. All three Battles are combined into one qualifier result. The top 10 teams qualify. Missed parts are penalized, so playing all three gives your team the best chance.",
  "qualifier-2": "A second chance for teams that did not qualify on 25 December. Teams already qualified in the first round do not take part. The top 10 teams qualify from this round, based on the combined result of all three Battles.",
  "quarterfinals": "All 20 qualified teams compete in the Quarterfinals. The 15 teams with the highest combined official team score across all three Battles advance to the Semifinals.",
  "semifinals": "The 15 teams from the Quarterfinals compete for 10 places in the three-day Final. The highest combined official team scores across all three Battles advance.",
  "finals-day-1": "The 10 finalist teams begin the three-day Final. The official team scores from today's three Battles are added to each team's overall Final total.",
  "finals-day-2": "The Final continues with three more Battles. Their official team scores are added to the results from Day 1 and count towards the overall Team Champion title.",
  "finals-day-3": "The last three Battles complete the Final. The UBWC Team Champion is decided by the combined official team score across all nine Final Battles."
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
    return '<p class="muted"><strong>Timing:</strong> The original Lichess start times are unchanged. There are 30-minute breaks between the three Qualifier parts. Open each Lichess tournament page for its exact start time. Any time printed on this website is shown in UTC.</p>';
  }
  if (!dailyBattle) return "";

  const partTimes = (stage.parts || [])
    .map((part, index) => {
      if (!part.displayStartTime || !part.displayEndTime) return "";
      return `Part ${index + 1}: ${escapeHtml(part.displayStartTime)}–${escapeHtml(part.displayEndTime)} UTC`;
    })
    .filter(Boolean)
    .join("; ");

  return `<p class="muted"><strong>Daily timetable (UTC):</strong> Separate ${escapeHtml(dailyBattle.name)} series: ${escapeHtml(dailyBattle.displayStartTime)}–${escapeHtml(dailyBattle.displayEndTime)} UTC. UBWC: ${partTimes}. There are 10-minute breaks between UBWC parts.</p>`;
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