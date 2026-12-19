import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://lichess.org/api";
const TOKEN = process.env.LICHESS_TOKEN || "";
const MAX_JOINED_PLAYERS = 9;
const REQUEST_GAP_MS = 1200;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let lastRequestAt = 0;

async function requestJson(url, options = {}) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const wait = REQUEST_GAP_MS - (Date.now() - lastRequestAt);
    if (wait > 0) await sleep(wait);

    let response;
    try {
      response = await fetch(url, {
        ...options,
        headers: {
          Accept: "application/json",
          "User-Agent": "UBWC-2026 scheduled start-time update",
          ...(options.headers || {})
        },
        signal: AbortSignal.timeout(25000)
      });
      lastRequestAt = Date.now();
      const raw = await response.text();
      let data = {};
      if (raw) {
        try { data = JSON.parse(raw); }
        catch { throw new Error("Lichess returned a non-JSON response for " + url); }
      }
      if (response.status === 429 && attempt < 3) {
        console.warn("Lichess rate limit reached. Waiting 60 seconds before retrying.");
        await sleep(60000);
        continue;
      }
      if (!response.ok) {
        throw new Error(
          (data.error || data.message || ("HTTP " + response.status)) +
          " (" + response.status + ") for " + url
        );
      }
      return data;
    } catch (error) {
      lastError = error;
      if (attempt === 3) break;
      if ((error?.message || "").includes("(4")) break;
      await sleep(1500 * attempt);
    }
  }
  throw lastError || new Error("Request failed: " + url);
}

function localWinterTimestamp(date, time) {
  // All main-event dates are in late December / early January: Europe/Berlin is CET (UTC+1).
  const timestamp = Date.parse(date + "T" + time + ":00+01:00");
  if (!Number.isFinite(timestamp)) throw new Error("Invalid schedule date/time: " + date + " " + time);
  return timestamp;
}

function timeString(timestamp) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).format(new Date(timestamp));
}

function validateTarget(stage, part, info) {
  if (info.id !== part.id) throw new Error("Lichess returned the wrong tournament for " + part.id + ".");
  if (info.isFinished === true || info.status === "finished") {
    throw new Error(part.id + " has already finished.");
  }
  if (!info.teamBattle || !Number.isInteger(Number(info.teamBattle.nbLeaders))) {
    throw new Error(part.id + " is not confirmed as an existing Team Battle.");
  }
  if (!Number.isInteger(Number(info.nbPlayers))) {
    throw new Error("Lichess did not return a reliable player count for " + part.id + ".");
  }
  if (Number(info.nbPlayers) > MAX_JOINED_PLAYERS) {
    throw new Error(
      part.id + " now has " + info.nbPlayers +
      " joined players; Lichess editability limit is " + MAX_JOINED_PLAYERS + ". Nothing further will be changed."
    );
  }
  const currentStart = Date.parse(info.startsAt || "");
  if (!Number.isFinite(currentStart) || currentStart <= Date.now()) {
    throw new Error(part.id + " has no valid future start time.");
  }
  if (Number(info.minutes) !== 90) {
    throw new Error(part.id + " no longer has the expected 90-minute duration.");
  }
  const limitSeconds = Number(info.clock?.limit);
  const incrementSeconds = Number(info.clock?.increment);
  if (!Number.isFinite(limitSeconds) || limitSeconds <= 0 ||
      !Number.isFinite(incrementSeconds) || incrementSeconds < 0 ||
      limitSeconds % 15 !== 0) {
    throw new Error(part.id + " has an unexpected clock configuration; refusing to overwrite it.");
  }

  return {
    id: part.id,
    stage: stage.name,
    part: part.name,
    players: Number(info.nbPlayers),
    startsAt: currentStart,
    targetStart: localWinterTimestamp(stage.date, part.startTime),
    clockTime: limitSeconds / 60,
    clockIncrement: incrementSeconds,
    minutes: Number(info.minutes)
  };
}

async function run() {
  if (!TOKEN) throw new Error("LICHESS_TOKEN is missing.");
  const schedule = JSON.parse(await fs.readFile(path.join(ROOT, "data/tournaments.json"), "utf8"));
  if (schedule.timezone !== "Europe/Berlin") {
    throw new Error("Unexpected timezone. This one-time update is configured for Europe/Berlin.");
  }

  const mainStages = (schedule.schedule || []).filter(stage => !stage.id.startsWith("qualifier"));
  if (mainStages.length !== 5 || mainStages.some(stage => !Array.isArray(stage.parts) || stage.parts.length !== 3)) {
    throw new Error("Expected exactly five main-event days, each with three existing Battles.");
  }

  const expectedTimes = [
    ["14:40", "16:10"],
    ["16:20", "17:50"],
    ["18:00", "19:30"]
  ];
  const targets = [];
  for (const stage of mainStages) {
    for (let i = 0; i < stage.parts.length; i++) {
      const part = stage.parts[i];
      const [expectedStart, expectedEnd] = expectedTimes[i];
      if (part.startTime !== expectedStart || part.endTime !== expectedEnd) {
        throw new Error("Schedule mismatch in " + stage.name + " " + part.name + ".");
      }
      targets.push({ stage, part });
    }
  }
  const ids = targets.map(item => item.part.id);
  if (targets.length !== 15 || ids.some(id => !id) || new Set(ids).size !== 15) {
    throw new Error("Expected 15 unique main-event tournament IDs. No tournament will be created.");
  }

  // Read-only preflight of every target before the first write.
  const verifiedTargets = [];
  for (const { stage, part } of targets) {
    const info = await requestJson(API + "/tournament/" + encodeURIComponent(part.id));
    const target = validateTarget(stage, part, info);
    if (target.targetStart <= Date.now()) {
      throw new Error("Target start time is not in the future: " + part.id + ".");
    }
    verifiedTargets.push(target);
  }

  console.log("READ-ONLY PREFLIGHT PASSED for all 15 main-event Team Battles.");
  console.log("All have fewer than 10 joined players, are upcoming, and retain a 90-minute duration.");
  console.log("The six Qualifier Battles are excluded and will not be modified.");
  for (const target of verifiedTargets) {
    console.log(
      target.id + " | " + target.stage + " / " + target.part +
      " | joined: " + target.players +
      " | new start: " + timeString(target.targetStart)
    );
  }

  // Apply one tournament at a time. Only startDate changes; the current
  // clock settings and 90-minute duration are passed back unchanged because
  // the Lichess update endpoint requires these fields.
  for (const target of verifiedTargets) {
    if (target.startsAt === target.targetStart) {
      console.log("ALREADY CORRECT " + target.id);
      continue;
    }

    const body = new URLSearchParams({
      clockTime: String(target.clockTime),
      clockIncrement: String(target.clockIncrement),
      minutes: String(target.minutes),
      startDate: String(target.targetStart)
    });

    await requestJson(API + "/tournament/" + encodeURIComponent(target.id), {
      method: "POST",
      headers: {
        Authorization: "Bearer " + TOKEN,
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body
    });

    const check = await requestJson(API + "/tournament/" + encodeURIComponent(target.id));
    const actual = Date.parse(check.startsAt || "");
    if (Math.abs(actual - target.targetStart) > 2000) {
      throw new Error(
        "Verification failed for " + target.id +
        ". Requested " + timeString(target.targetStart) +
        ", Lichess reports " + String(check.startsAt) + ". Stop and review."
      );
    }
    if (check.isFinished === true || Number(check.minutes) !== target.minutes ||
        Number(check.clock?.limit) / 60 !== target.clockTime ||
        Number(check.clock?.increment) !== target.clockIncrement ||
        !check.teamBattle) {
      throw new Error("A non-time tournament setting appears to have changed for " + target.id + ". Stop and review.");
    }
    console.log("UPDATED + VERIFIED " + target.id + " -> " + timeString(actual));
  }

  console.log("SUCCESS: all 15 main-event start times are set and verified on Lichess.");
}

run().catch(error => {
  console.error("UBWC START-TIME UPDATE STOPPED:", error.message);
  process.exitCode = 1;
});
