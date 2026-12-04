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

function dateAtZoneMidnight(dateString, timeZone) {
  const [year, month, day] = dateString.split("-").map(Number);
  const utcGuess = Date.UTC(year, month - 1, day, 0, 0, 0);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date(utcGuess));
  const values = Object.fromEntries(parts.filter(part => part.type !== "literal").map(part => [part.type, part.value]));
  const localAsUtc = Date.UTC(
    Number(values.year), Number(values.month) - 1, Number(values.day),
    Number(values.hour), Number(values.minute), Number(values.second)
  );
  return new Date(utcGuess - (localAsUtc - utcGuess));
}

function formatEventDate(dateString, timeZone) {
  const date = new Date(`${dateString}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "long",
    year: "numeric"
  }).format(date);
}

async function initCountdown(enabled) {
  const countdown = document.getElementById("event-countdown");
  if (!countdown || !enabled) return;

  try {
    const response = await fetch("./data/tournaments.json", { cache: "no-store" });
    if (!response.ok) throw new Error("Tournament schedule unavailable");
    const tournamentData = await response.json();
    const timeZone = tournamentData.timezone || "Europe/Berlin";
    const stages = (tournamentData.schedule || [])
      .filter(stage => /^\d{4}-\d{2}-\d{2}$/.test(stage.date || ""))
      .sort((a, b) => a.date.localeCompare(b.date));

    const now = new Date();
    const today = dateStringInZone(now, timeZone);
    const nextStage = stages.find(stage => stage.date >= today);

    if (!nextStage) {
      setText("countdown-heading", "TOURNAMENT COMPLETE");
      setText("countdown-name", "All scheduled tournament days have taken place.");
      setText("countdown-date", "");
      countdown.hidden = true;
      setText("countdown-note", "Thank you for following the UBWC.");
      return;
    }

    setText("countdown-name", nextStage.name);
    setText("countdown-date", formatEventDate(nextStage.date, timeZone));

    if (nextStage.date === today) {
      setText("countdown-heading", "TODAY'S TOURNAMENT DAY");
      countdown.hidden = true;
      setText("countdown-note", "The tournament day is today. Check the Schedule page for the three Lichess Battle links and their exact start times.");
      return;
    }

    setText("countdown-heading", "NEXT TOURNAMENT DAY");
    countdown.hidden = false;
    const target = dateAtZoneMidnight(nextStage.date, timeZone);

    function updateCountdown() {
      const remaining = Math.max(0, target.getTime() - Date.now());
      const totalSeconds = Math.floor(remaining / 1000);
      const days = Math.floor(totalSeconds / 86400);
      const hours = Math.floor((totalSeconds % 86400) / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const seconds = totalSeconds % 60;

      setText("countdown-days", String(days).padStart(2, "0"));
      setText("countdown-hours", String(hours).padStart(2, "0"));
      setText("countdown-minutes", String(minutes).padStart(2, "0"));
      setText("countdown-seconds", String(seconds).padStart(2, "0"));

      if (remaining <= 0 || dateStringInZone(new Date(), timeZone) === nextStage.date) {
        setText("countdown-heading", "TODAY'S TOURNAMENT DAY");
        countdown.hidden = true;
        setText("countdown-note", "The tournament day is today. Check the Schedule page for the three Lichess Battle links and their exact start times.");
        window.clearInterval(timer);
      }
    }

    updateCountdown();
    const timer = window.setInterval(updateCountdown, 1000);
  } catch (error) {
    setText("countdown-name", "Schedule currently unavailable");
    setText("countdown-date", "");
    countdown.hidden = true;
    setText("countdown-note", "Please open the Schedule page for the latest information.");
    console.error("UBWC countdown:", error);
  }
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

  initCountdown(v.countdownEnabled);
}

init();