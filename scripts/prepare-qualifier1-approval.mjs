import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject, computeQualifierStageSelection } from "./elimination-lib.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

try {
  const project = await loadProject(ROOT);
  const selected = computeQualifierStageSelection(project, "qualifier-1");
  console.log("FIRST QUALIFIER APPROVAL PREVIEW — NO FILES OR TOURNAMENTS ARE CHANGED");
  console.log(JSON.stringify({
    qualifier1: selected.rows.map(row => ({
      teamId: row.teamId,
      team: row.team,
      rank: row.rank
    })),
    approvalRecordToCopyIntoDataEliminationJson: {
      approved: true,
      approvedBy: "ENTER ORGANIZER LICHESS USERNAME",
      approvedAt: "ENTER FINAL APPROVAL TIME IN ISO-8601",
      approvedTeamIds: selected.teamIds,
      resultsFingerprint: selected.fingerprint
    }
  }, null, 2));
  console.log("Review the ten teams, then copy only approvalRecordToCopyIntoDataEliminationJson into data/elimination.json -> qualifier1.");
} catch (error) {
  console.error("FIRST QUALIFIER APPROVAL PREVIEW STOPPED:", error.message);
  process.exitCode = 1;
}
