import { loadProject, readExistingTeamBattleConfig, readExistingTeamRoster, fingerprintTeamIds } from "./elimination-lib.mjs";

const API = (process.env.LICHESS_API_BASE || "https://lichess.org/api").replace(/\/+$/, "");
const SOURCE_ID = "rxkv3IfU";

async function fetchInfo(id) {
  const response = await fetch(API + "/tournament/" + encodeURIComponent(id), {
    headers: { Accept: "application/json", "User-Agent": "UBWC-2026 master-roster preview" },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error("Lichess returned HTTP " + response.status + " for " + id + ".");
  return response.json();
}

function secondsUntilStart(info) {
  const seconds = Number(info?.secondsToStart);
  if (Number.isFinite(seconds)) return seconds;
  const start = Date.parse(info?.startsAt || "");
  return Number.isFinite(start) ? (start - Date.now()) / 1000 : NaN;
}

async function main() {
  const project = await loadProject(process.cwd());
  const parts = (project.tournaments.schedule || [])
    .flatMap(stage => (stage.parts || []).map(part => ({ stage, part })));
  const ids = parts.map(row => String(row.part.id || ""));
  if (parts.length !== 21 || ids.some(id => !id) || new Set(ids).size !== 21) {
    throw new Error("Expected exactly 21 unique existing Battle IDs in data/tournaments.json.");
  }

  const inspected = [];
  for (const { stage, part } of parts) {
    const info = await fetchInfo(part.id);
    if (info.isFinished === true || !Number.isFinite(secondsUntilStart(info)) || secondsUntilStart(info) <= 60) {
      throw new Error("Battle " + part.id + " is not safely in the future; no roster proposal was generated.");
    }
    const config = readExistingTeamBattleConfig(info);
    const roster = readExistingTeamRoster(info);
    if (!config || !roster) throw new Error("Battle " + part.id + " is not a readable existing Team Battle.");
    inspected.push({
      id: part.id,
      stage: stage.name,
      part: part.name,
      teamIds: config.teamIds,
      roster
    });
  }

  const source = inspected.find(item => item.id === SOURCE_ID);
  if (!source || source.teamIds.length !== 161) {
    throw new Error("1st Qualifier Part 1 must expose exactly 161 source teams; got " + String(source?.teamIds.length));
  }

  const smallTargets = inspected.filter(item => item.id !== SOURCE_ID && item.teamIds.length <= 10);
  const sourceSet = new Set(source.teamIds);
  // All other current lists are placeholders and must be replaced wholesale.
  // Never subtract a source team merely because its ID appears in a placeholder list.
  const suggestedExcludedTeamIds = [];
  const masterTeamIds = source.teamIds.slice().sort();

  console.log("MASTER ROSTER PREVIEW — READ ONLY");
  console.log("No Lichess team list was modified.");
  console.log("Source: 1st UBWC Qualifier / Part 1 (" + SOURCE_ID + ") — " + source.teamIds.length + " teams");
  console.log("Other small placeholder lists inspected: " + smallTargets.length);
  console.log("PLACEHOLDER HANDLING: all other Battle lists will be replaced by the complete source list.");
  console.log("No team is excluded from the Part 1 source roster.");

  console.log("\nSOURCE TEAM LIST (ID | NAME)");
  for (const row of source.roster) console.log("  " + row.id + " | " + row.name);

  console.log("\nEXISTING ROSTER COUNTS");
  for (const item of inspected) {
    const missing = source.teamIds.filter(id => !item.teamIds.includes(id));
    const extra = item.teamIds.filter(id => !sourceSet.has(id));
    console.log(
      item.id + " | " + item.stage + " / " + item.part +
      " | " + item.teamIds.length + " teams" +
      " | missing from master: " + missing.length +
      " | outside master: " + extra.length
    );
  }

  const proposal = {
    status: "pending",
    approved: false,
    sourceMode: "full-source-roster",
    sourceTournamentId: SOURCE_ID,
    sourceTeamIds: source.teamIds,
    excludedTeamIds: suggestedExcludedTeamIds,
    teamIds: masterTeamIds,
    sourceFingerprint: fingerprintTeamIds(source.teamIds),
    approvedBy: "ENTER ORGANIZER LICHESS USERNAME",
    approvedAt: "ENTER APPROVAL TIME IN ISO-8601",
    completedAt: "",
    synchronizedTournamentIds: []
  };
  console.log("\nCOPY THIS masterRoster OBJECT INTO data/elimination.json, THEN SET approved=true AND ENTER THE REAL ORGANIZER NAME/TIMESTAMP:");
  console.log(JSON.stringify(proposal, null, 2));
  console.log("\nProposed active master pool: " + masterTeamIds.length + " teams.");
}

main().catch(error => {
  console.error("MASTER ROSTER PREVIEW STOPPED:", error.message);
  process.exitCode = 1;
});
