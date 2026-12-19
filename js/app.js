const DEFAULT_CONFIG = {
  event: {
    name: "UBWC 2026",
    fullName: "UltraBullet World Championship",
    status: "preparation",
    statusLabel: "Preparation Phase",
    description: "UBWC 2026 is currently in preparation."
  },
  visibility: {
    registrationOpen: false,
    schedulePublished: false,
    qualifiersPublished: false,
    playersPublished: false,
    standingsVisible: false,
    resultsVisible: false,
    finalPublished: false,
    countdownEnabled: false
  },
  messages: {}
};

async function loadConfig() {
  try {
    const response = await fetch("./data/config.json", { cache: "no-store" });
    if (!response.ok) throw new Error("Config unavailable");
    const remote = await response.json();
    return {
      ...DEFAULT_CONFIG,
      ...remote,
      event: { ...DEFAULT_CONFIG.event, ...(remote.event || {}) },
      visibility: { ...DEFAULT_CONFIG.visibility, ...(remote.visibility || {}) },
      messages: { ...DEFAULT_CONFIG.messages, ...(remote.messages || {}) }
    };
  } catch (error) {
    return DEFAULT_CONFIG;
  }
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el && value != null) el.textContent = value;
}

function stateLabel(enabled, on, off) {
  return enabled ? on : off;
}

function datePartsInZone(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  return Object.fromEntries(parts.filter(part => part.type !== "literal").map(part => [part.type, part.value]));
}

function dateStringInZone(date, timeZone) {
  const parts = datePartsInZone(date, timeZone);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function formatEventDate(dateString, timeZone) {
  const date = new Date(`${dateString}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  }).format(date);
}

function formatBattleStart(timestamp, timeZone) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short"
  }).format(new Date(timestamp));
}

function parseStartTimestamp(info) {
  const value = info?.startsAt;
  if (value !== undefined && value !== null && value !== "") {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) {
      // Lichess returns startsAt as a Unix timestamp in milliseconds.
      return numeric < 100000000000 ? numeric * 1000 : numeric;
    }
    const parsed = Date.parse(String(value));
    if (Number.isFinite(parsed)) return parsed;
  }

  const secondsToStart = Number(info?.secondsToStart);
  if (Number.isFinite(secondsToStart) && secondsToStart > 0) {
    return Date.now() + secondsToStart * 1000;
  }
  return null;
}

function firstScheduledBattle(stages, today) {
  for (const stage of stages) {
    if (stage.date < today) continue;
    const part = (stage.parts || []).find(item => item.id);
    if (part) return { stage, part };
  }
  return null;
}

async function fetchTournamentInfo(tournamentId) {
  const url = `https://lichess.org/api/tournament/${encodeURIComponent(tournamentId)}`;
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    cache: "no-store"
  });
  if (!response.ok) {
    const error = new Error(`Lichess returned HTTP ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function setCountdownLink(part) {
  const link = document.getElementById("next-battle-link");
  if (!link || !part) return;
  link.href = part.url || `https://lichess.org/tournament/${encodeURIComponent(part.id)}`;
  link.hidden = false;
}

async function initCountdown(enabled) {
  const countdown = document.getElementById("event-countdown");
  const link = document.getElementById("next-battle-link");
  if (!countdown || !enabled) return;

  const scheduleResponse = await fetch("./data/tournaments.json", { cache: "no-store" });
  if (!scheduleResponse.ok) throw new Error("Tournament schedule unavailable");
  const tournamentData = await scheduleResponse.json();
  const eventTimeZone = tournamentData.timezone || "Europe/Berlin";
  const displayTimeZone = tournamentData.displayTimezone || "UTC";
  const stages = (tournamentData.schedule || [])
    .filter(stage => /^\d{4}-\d{2}-\d{2}$/.test(stage.date || ""))
    .sort((a, b) => a.date.localeCompare(b.date));

  let targetTimestamp = null;
  let refreshTimer = null;
  let tickTimer = null;
  let refreshing = false;

  function showMessage(heading, name, date, note, hideLink = false) {
    targetTimestamp = null;
    if (tickTimer) {
      window.clearInterval(tickTimer);
      tickTimer = null;
    }
    setText("countdown-heading", heading);
    setText("countdown-name", name);
    setText("countdown-date", date);
    setText("countdown-note", note);
    countdown.hidden = true;
    if (link) link.hidden = hideLink;
  }

  function tick() {
    if (!targetTimestamp) return;
    const remaining = targetTimestamp - Date.now();
    if (remaining <= 0) {
      targetTimestamp = null;
      showMessage(
        "SCHEDULED START REACHED",
        document.getElementById("countdown-name")?.textContent || "Next UBWC Battle",
        document.getElementById("countdown-date")?.textContent || "",
        "The scheduled start time has arrived. Checking the live tournament status…"
      );
      refreshCountdown();
      return;
    }

    const totalSeconds = Math.floor(remaining / 1000);
    setText("countdown-days", String(Math.floor(totalSeconds / 86400)).padStart(2, "0"));
    setText("countdown-hours", String(Math.floor((totalSeconds % 86400) / 3600)).padStart(2, "0"));
    setText("countdown-minutes", String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, "0"));
    setText("countdown-seconds", String(totalSeconds % 60).padStart(2, "0"));
  }

  async function refreshCountdown() {
    if (refreshing) return;
    refreshing = true;
    let retryAfter = 120000;
    let scheduleAnotherCheck = true;
    let lastCandidateChecked = null;

    try {
      const now = new Date();
      const today = dateStringInZone(now, eventTimeZone);
      const candidates = stages
        .filter(stage => stage.date >= today)
        .flatMap(stage => (stage.parts || [])
          .filter(part => part.id)
          .map(part => ({ stage, part })));

      let next = null;
      for (const candidate of candidates) {
        // Check sequentially, moving past completed Battles in schedule order.
        lastCandidateChecked = candidate;
        const info = await fetchTournamentInfo(candidate.part.id);
        if (info.isFinished === true) continue;

        next = { ...candidate, info, startTimestamp: parseStartTimestamp(info) };
        break;
      }

      if (!next) {
        targetTimestamp = null;
        showMessage(
          "TOURNAMENT COMPLETE",
          "All scheduled UBWC Battles have finished.",
          "",
          "Thank you for following the UBWC.",
          true
        );
        scheduleAnotherCheck = false;
        return;
      }

      const partIndex = (next.stage.parts || []).findIndex(part => part.id === next.part.id) + 1;
      const partCount = (next.stage.parts || []).length || 3;
      const partName = `${next.stage.name} · Part ${partIndex} of ${partCount}`;
      const battleUrl = next.part.url || `https://lichess.org/tournament/${encodeURIComponent(next.part.id)}`;
      setText("countdown-name", partName);
      setCountdownLink({ ...next.part, url: battleUrl });

      if (!next.startTimestamp) {
        showMessage(
          "NEXT UBWC PART",
          partName,
          formatEventDate(next.stage.date, displayTimeZone),
          "Lichess has not supplied an exact start time yet. Open the tournament page for the latest details."
        );
        // If no exact time is available, check again less frequently.
        retryAfter = 300000;
        return;
      }

      const startLabel = formatBattleStart(next.startTimestamp, displayTimeZone);
      setText("countdown-date", startLabel);

      if (next.startTimestamp <= Date.now()) {
        targetTimestamp = null;
        showMessage(
          "UBWC PART LIVE NOW",
          partName,
          startLabel,
          "This Battle has reached its scheduled start. Open Lichess to follow it live."
        );
        return;
      }

      setText("countdown-heading", "NEXT UBWC PART");
      countdown.hidden = false;
      targetTimestamp = next.startTimestamp;
      tick();
      if (tickTimer) window.clearInterval(tickTimer);
      tickTimer = window.setInterval(tick, 1000);

      // The visible countdown updates locally. Recheck Lichess at the scheduled
      // start rather than polling every two minutes while the Battle is days away.
      retryAfter = Math.max(60000, next.startTimestamp - Date.now() + 15000);
    } catch (error) {
      const now = new Date();
      const today = dateStringInZone(now, eventTimeZone);
      const fallback = lastCandidateChecked || firstScheduledBattle(stages, today);
      targetTimestamp = null;

      if (fallback) {
        const partIndex = (fallback.stage.parts || []).findIndex(part => part.id === fallback.part.id) + 1;
        const partCount = (fallback.stage.parts || []).length || 3;
        const partName = `${fallback.stage.name} · Part ${partIndex} of ${partCount}`;
        const url = fallback.part.url || `https://lichess.org/tournament/${encodeURIComponent(fallback.part.id)}`;
        setCountdownLink({ ...fallback.part, url });
        showMessage(
          "NEXT UBWC PART",
          partName,
          formatEventDate(fallback.stage.date, displayTimeZone),
          error.status === 429
            ? "Lichess is temporarily limiting requests. The exact start time will be checked again shortly."
            : "The exact start time is temporarily unavailable. Open Lichess for the latest tournament details."
        );
      } else {
        showMessage(
          "SCHEDULE UNAVAILABLE",
          "The next Battle could not be determined.",
          "",
          "Please open the Schedule page for the official tournament links."
        );
      }
      retryAfter = error.status === 429 ? 65000 : 120000;
      console.warn("UBWC countdown:", error);
    } finally {
      refreshing = false;
      if (refreshTimer) window.clearTimeout(refreshTimer);
      if (scheduleAnotherCheck) refreshTimer = window.setTimeout(refreshCountdown, retryAfter);
    }
  }

  await refreshCountdown();
}


async function init() {
  const config = await loadConfig();
  const v = config.visibility;
  const e = config.event;
  const m = config.messages || {};

  setText("status-label", e.statusLabel);
  setText("hero-description", e.description);
  setText("status-badge", (e.statusLabel || "Preparation Phase").toUpperCase());
  setText("status-title", e.status === "live" ? "The UBWC is live." : "The UBWC is currently being prepared.");
  setText("status-text", e.description);

  setText("registration-state", stateLabel(v.registrationOpen, "Open", "Opening soon"));
  setText("schedule-state", stateLabel(v.schedulePublished, "Published", "To be announced"));
  setText("qualifiers-state", stateLabel(v.qualifiersPublished, "Published", "Coming soon"));
  setText("final-state", stateLabel(v.finalPublished, "Published", "TBA"));

  setText("registration-message", m.registration || "Registration information will appear here.");
  setText("schedule-message", m.schedule || "The official schedule has not been published yet.");
  setText("qualifiers-message", m.qualifiers || "Qualifier information will appear here.");
  setText("standings-message", m.standings || "Live standings will become available when the competition starts.");

  const menuButton = document.querySelector(".nav-toggle, .menu-toggle");
  const nav = document.getElementById("main-nav") || document.getElementById("nav-links") || document.querySelector(".nav-wrap nav");
  const navWrap = menuButton?.closest(".nav-wrap");
  if (menuButton && nav && !menuButton.dataset.bound) {
    menuButton.dataset.bound = "true";
    menuButton.addEventListener("click", () => {
      // The responsive CSS opens the menu from the wrapper, not from the nav itself.
      const target = navWrap || nav;
      const open = target.classList.toggle("open");
      menuButton.setAttribute("aria-expanded", String(open));
    });
  }

  if (v.registrationOpen && config.links?.registration) {
    const container = document.querySelector(".hero-actions");
    if (container && !container.querySelector("[data-registration-link]")) {
      const btn = document.createElement("a");
      btn.dataset.registrationLink = "true";
      btn.className = "button primary";
      btn.href = config.links.registration;
      btn.target = "_blank";
      btn.rel = "noopener";
      btn.textContent = "Register";
      container.appendChild(btn);
    }
  }

  initCountdown(v.countdownEnabled).catch(error => {
    setText("countdown-heading", "SCHEDULE UNAVAILABLE");
    setText("countdown-name", "The next Battle could not be loaded.");
    setText("countdown-date", "");
    const countdown = document.getElementById("event-countdown");
    if (countdown) countdown.hidden = true;
    setText("countdown-note", "Please open the Schedule page for the official tournament links.");
    console.warn("UBWC countdown:", error);
  });
}

init();