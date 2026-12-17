// Automatic result import for UBWC.
//
// For every scheduled Battle that is not yet in data/results.json, ask Lichess
// whether it has finished. Finished Battles are converted into the canonical
// result format, validated with the public standings engine and written to
// data/results.json. data/config.json visibility/status is derived afterwards.
//
// Already imported Battles are never overwritten automatically. A Battle that
// is not finished yet is simply skipped (WAITING). Any malformed response stops
// the run without writing anything.
//
// Usage:
//   node scripts/import-results.mjs            # dry-run, prints what would be imported
//   node scripts/import-results.mjs --apply    # writes data/results.json + data/config.json
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "./elimination-lib.mjs";
import { buildBattleFromLichess, deriveConfig, parseNdjson } from "./results-import-lib.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APPLY = process.argv.includes("--apply");
const API = (process.env.LICHESS_API_BASE || "https://lichess.org/api").replace(/\/+$/, "");
const SUMMARY = process.env.GITHUB_STEP_SUMMARY || "";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function request(url, accept) {
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { Accept: accept, "User-Agent": "UBWC-2026 result import workflow" },
        signal: AbortSignal.timeout(60000)
      });
      const body = await response.text();
      if (!response.ok) {
        const error = new Error("HTTP " + response.status + " for " + url);
        error.status = response.status;
        throw error;
      }
      return body;
    } catch (error) {
      lastError = error;
      const retryable = !error.status || error.status === 429 || error.status >= 500;
      if (attempt < 4 && retryable) {
        await sleep((error.status === 429 ? 30000 : 1000) * attempt);
        continue;
      }
      break;
    }
  }
  throw lastError;
}

async function requestJson(url) {
  const body = await request(url, "application/json");
  try { return JSON.parse(body); }
  catch { throw new Error("Lichess returned a non-JSON response for " + url); }
}

async function summary(lines) {
  if (!SUMMARY) return;
  await fs.appendFile(SUMMARY, lines.join("\n") + "\n", "utf8");
}

async function run() {
  const project = await loadProject(ROOT);
  const { results, tournaments, config } = project;
  if (results.schemaVersion !== 3 || !Array.isArray(results.battles)) {
    throw new Error("Unsupported data/results.json format.");
  }
  const importedIds = new Set(results.battles.map(battle => battle.id));
  const now = Date.now();
  const imported = [];
  const waiting = [];

  for (const stage of tournaments.schedule || []) {
    for (const part of stage.parts || []) {
      if (importedIds.has(part.id)) continue;
      // Skip whole days that have not started yet (Europe/Berlin is at most UTC+2,
      // so the stage date minus 2h is a safe lower bound) to save API calls.
      const earliest = Date.parse(stage.date + "T00:00:00Z") - 2 * 3600 * 1000;
      if (Number.isFinite(earliest) && now < earliest) {
        waiting.push(part.id + " (" + stage.id + " not started)");
        continue;
      }
      const base = API + "/tournament/" + encodeURIComponent(part.id);
      const info = await requestJson(base);
      if (info.isFinished !== true) {
        waiting.push(part.id + " (" + stage.id + " / " + part.name + " not finished)");
        continue;
      }
      const teamPayload = await requestJson(base + "/teams");
      const playerRows = parseNdjson(await request(base + "/results", "application/x-ndjson"), part.id);
      const { battle, unmatchedAccounts } = buildBattleFromLichess({
        tournamentId: part.id, stageId: stage.id, teamPayload, playerRows
      });
      battle.importedAt = new Date().toISOString();
      const errors = project.engine.validateBattle(battle);
      if (errors.length) throw new Error(part.id + ": " + errors.join(" "));
      const saved = project.engine.saveImportedBattle(battle);
      if (!saved.ok) throw new Error(part.id + ": " + saved.errors.join(" "));
      importedIds.add(part.id);
      imported.push({ stage, part, battle, unmatchedAccounts });
      console.log(
        (APPLY ? "IMPORTED " : "WOULD IMPORT ") + part.id + " (" + stage.name + " / " + part.name + "): " +
        battle.teamResults.length + " teams, " + battle.scores.length + " players, " +
        unmatchedAccounts.length + " without unambiguous team match"
      );
      if (unmatchedAccounts.length) {
        console.log("::warning title=Unmatched players in " + part.id + "::" +
          unmatchedAccounts.length + " player(s) without unambiguous team: " +
          unmatchedAccounts.slice(0, 30).join(", "));
      }
    }
  }

  for (const line of waiting) console.log("WAITING: " + line);
  if (!imported.length) {
    console.log("No newly finished Battle to import.");
  }

  const nextConfig = deriveConfig(config, tournaments, results);
  const configChanged = JSON.stringify(nextConfig) !== JSON.stringify(config);

  if (APPLY && imported.length) {
    await fs.writeFile(path.join(ROOT, "data/results.json"), JSON.stringify(results, null, 2) + "\n", "utf8");
    console.log("Saved data/results.json.");
  }
  if (APPLY && configChanged) {
    await fs.writeFile(path.join(ROOT, "data/config.json"), JSON.stringify(nextConfig, null, 2) + "\n", "utf8");
    console.log("Saved data/config.json (status: " + nextConfig.event.status + ").");
  } else if (configChanged) {
    console.log("WOULD UPDATE data/config.json (status: " + nextConfig.event.status + ").");
  }

  if (imported.length) {
    await summary([
      "### Result import",
      "",
      "| Battle | Stage | Teams | Players | Unmatched players |",
      "|---|---|---|---|---|",
      ...imported.map(item =>
        "| " + item.part.id + " | " + item.stage.name + " / " + item.part.name + " | " +
        item.battle.teamResults.length + " | " + item.battle.scores.length + " | " +
        (item.unmatchedAccounts.length ? item.unmatchedAccounts.slice(0, 20).join(", ") : "–") + " |"
      ),
      ""
    ]);
  }
}

run().catch(error => {
  console.error("RESULT IMPORT SAFETY STOP:", error.message);
  process.exitCode = 1;
});
