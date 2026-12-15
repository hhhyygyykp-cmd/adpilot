import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const plan = ["--plan"].every((arg, index) => args[index] === arg) && args.length === 1;
const run = args.length === 3 && args[0] === "--run" && args[1] === "--authorize-usd" && args[2] === "0.10";
if (!plan && !run) throw new Error("Use --plan or --run --authorize-usd 0.10 after approval.");
console.log(JSON.stringify({
  model: "gpt-6-luna", maxSpendUsd: 0.10, automaticRetries: 0, externalMediaCalls: 0,
  workspace: "Fresh isolated accounts and campaign records with 130 historical exchanges",
  scenarios: ["Arabic retrieval", "Advise and draft a coffee campaign", "Change the same brief to morning pastries for commuters",
    "Reach the real brief or quote control", "Continue with an ordinary marketing question"],
  humanReview: ["Natural language", "Relevant initiative", "Clear decisions", "Truthful changes", "Actionable next step"],
}, null, 2));
if (run) {
  if (!process.env.OPENAI_API_KEY?.trim()) throw new Error("Export OPENAI_API_KEY in this terminal before running the approved evaluation.");
  const directory = mkdtempSync(path.join(tmpdir(), "adpilot-native-review."));
  const report = path.join(directory, "result.json");
  console.log("Evaluation report: " + report);
  const result = spawnSync(process.execPath, ["--experimental-strip-types", "--test", "scripts/agent-native-journey-tests.mjs"], {
    cwd: root, stdio: "inherit",
    env: { PATH: process.env.PATH, TMPDIR: directory, OPENAI_API_KEY: process.env.OPENAI_API_KEY,
      ADPILOT_NATIVE_REVIEW_AUTHORIZED: "0.10", ADPILOT_NATIVE_REVIEW_REPORT: report },
  });
  process.exitCode = result.status ?? 1;
}
