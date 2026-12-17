// Prints "watch" or "single" (first line) and the reason (second line).
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { watchPlan } from "./results-import-lib.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = async file => JSON.parse(await fs.readFile(path.join(ROOT, file), "utf8"));
const plan = watchPlan(await read("data/tournaments.json"), await read("data/results.json"));
console.log(plan.watch ? "watch" : "single");
console.log(plan.reason);
