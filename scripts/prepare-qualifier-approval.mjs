import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject, computeQualifierPool } from "./elimination-lib.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

try {
  const project = await loadProject(ROOT);
  const pool = computeQualifierPool(project);
  const q1 = project.engine.qualification("qualifier-1").filter(row => row.qualified);
  const q2 = project.engine.qualification("qualifier-2").filter(row => row.qualified);
  console.log("QUALIFIER APPROVAL PREVIEW — NO FILES OR TOURNAMENTS ARE CHANGED");
  console.log(JSON.stringify({
    qualifier1: q1.map(row => ({ teamId: row.teamId, team: row.team, rank: row.rank })),
    qualifier2: q2.map(row => ({ teamId: row.teamId, team: row.team, rank: row.rank })),
    approvalRecordToCopyIntoDataEliminationJson: {
      approved: true,
      approvedBy: "ENTER ORGANIZER LICHESS USERNAME",
      approvedAt: "ENTER FINAL APPROVAL TIME IN ISO-8601",
      approvedTeamIds: pool.teamIds,
      resultsFingerprint: pool.fingerprint
    }
  }, null, 2));
  console.log("Review the 20 teams, then copy only approvalRecordToCopyIntoDataEliminationJson into data/elimination.json.");
} catch (error) {
  console.error("QUALIFIER APPROVAL PREVIEW STOPPED:", error.message);
  process.exitCode = 1;
}
