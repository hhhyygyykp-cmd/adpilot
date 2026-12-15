import { readFile } from "node:fs/promises";
import path from "node:path";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    const parent = context.parentURL ?? "";
    if (specifier.startsWith(".") && !specifier.endsWith(".ts") && (parent.includes("/src/lib/creative/") || parent.includes("/src/lib/media/") || parent.includes("/src/lib/agent/"))) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

const { planBenchmark } = await import("../src/lib/creative/benchmark.ts");
const { agentTurnCeilingUsd, openAiTextCeilingUsd, AGENT_MAX_CALLS, AGENT_MAX_OUTPUT_TOKENS, DIRECTOR_MAX_OUTPUT_TOKENS } = await import("../src/lib/creative/model-request.ts");

const configPath = path.resolve(process.env.ADPILOT_BENCHMARK_CONFIG || "benchmarks/creative/benchmark.config.json");
const config = JSON.parse(await readFile(configPath, "utf8"));
const cases = Array.isArray(config.cases) ? config.cases : [];
const files = {};
for (const item of cases) {
  for (const filePath of [item.referencePath, item.logoPath].filter(Boolean)) {
    const full = path.resolve(filePath);
    try {
      files[filePath] = await readFile(full);
      files[full] = files[filePath];
    } catch {
      files[filePath] = undefined;
    }
  }
}

const directorCeiling = process.env.ADPILOT_BENCHMARK_DIRECTOR_USD ? Number(process.env.ADPILOT_BENCHMARK_DIRECTOR_USD) : null;
const reviewCeiling = process.env.ADPILOT_BENCHMARK_REVIEW_USD ? Number(process.env.ADPILOT_BENCHMARK_REVIEW_USD) : null;
const plan = planBenchmark({
  cases,
  files,
  authorized: process.env.ADPILOT_ALLOW_PAID_IMAGE === "1",
  openaiKeyPresent: Boolean(process.env.OPENAI_API_KEY?.trim()),
  falKeyPresent: Boolean(process.env.FAL_KEY?.trim()),
  maxUsd: Number(process.env.ADPILOT_BENCHMARK_MAX_USD || "0.50"),
  directorCeilingUsd: Number.isFinite(directorCeiling) ? directorCeiling : null,
  reviewCeilingUsd: Number.isFinite(reviewCeiling) ? reviewCeiling : null,
  retries: config.retries ?? 0,
});

console.log(JSON.stringify({
  configPath,
  valid: plan.valid,
  liveAllowed: plan.liveAllowed,
  blockReason: plan.blockReason,
  errors: plan.errors,
  estimatedUsd: plan.estimatedUsd,
  measuredUsd: plan.measuredUsd,
  measuredImages: 0,
  lines: plan.lines,
  cases: plan.cases.map((item) => ({
    id: item.id,
    headline: item.headline,
    cta: item.cta,
    format: item.format,
    tier: item.tier ?? "standard",
    reference: item.referencePath,
    logo: item.logoPath ?? null,
  })),
}, null, 2));

const openAiQuote = {
  model: "gpt-4o-mini",
  source: "https://developers.openai.com/api/docs/models/gpt-4o-mini",
  inputUsdPerMillion: 0.15,
  outputUsdPerMillion: 0.6,
  agentMaxOutputTokens: AGENT_MAX_OUTPUT_TOKENS,
  directorMaxOutputTokens: DIRECTOR_MAX_OUTPUT_TOKENS,
  note: "Ceilings use the published standard text rates and the token cap sent on each request. They are not an invoice.",
  lines: [
    { label: `Arabic marketing turn, up to ${AGENT_MAX_CALLS} model calls`, usd: agentTurnCeilingUsd() },
    { label: "Two creative-director calls", usd: Number((2 * openAiTextCeilingUsd(8000, DIRECTOR_MAX_OUTPUT_TOKENS)).toFixed(4)) },
    { label: "Two visual reviews", usd: Number((2 * openAiTextCeilingUsd(8000, DIRECTOR_MAX_OUTPUT_TOKENS)).toFixed(4)) },
  ],
};
openAiQuote.totalUsd = Number(openAiQuote.lines.reduce((sum, line) => sum + line.usd, 0).toFixed(4));
console.log(JSON.stringify({
  openAiQuote,
  imageEstimateUsd: plan.estimatedUsd,
  sharedLedgerCeilingUsd: Number((plan.estimatedUsd + agentTurnCeilingUsd()).toFixed(4)),
  budgetCapUsd: Number(process.env.ADPILOT_BENCHMARK_MAX_USD || "2"),
  note: "One ledger reserves the image, director, and review lines in the plan, plus the Arabic marketing turn. Director and review token caps are not added a second time.",
}, null, 2));

if (!plan.liveAllowed) {
  console.error("Blocked before any provider call. Paid generation waits for an explicit budget authorization.");
  process.exit(2);
}
if (process.env.ADPILOT_BENCHMARK_BUDGET_AUTHORIZED !== "1") {
  console.error("Blocked: set ADPILOT_BENCHMARK_BUDGET_AUTHORIZED=1 only after accepting the printed ceiling.");
  process.exit(2);
}

const { SpendingLedger } = await import("../src/lib/creative/benchmark-ledger.ts");
const { runAuthorizedBenchmark } = await import("../src/lib/creative/benchmark-run.ts");
const { readFalKey } = await import("../src/lib/media/fal-key.ts");
const { fal } = await import("@fal-ai/client");
fal.config({ credentials: readFalKey() });
const ledger = new SpendingLedger(Number(process.env.ADPILOT_BENCHMARK_MAX_USD || "2"));
const result = await runAuthorizedBenchmark({
  plan,
  files,
  retries: config.retries ?? 0,
  apiKey: process.env.OPENAI_API_KEY.trim(),
  ledger,
  fetchImpl: fetch,
  falClient: fal,
  outputDir: path.resolve("benchmarks/creative/output"),
});
console.log(JSON.stringify({
  measuredUsd: result.comparison.measuredUsd,
  chargedUsd: result.comparison.chargedUsd,
  stopped: result.comparison.stopped,
  images: result.comparison.images,
  ledger: result.ledger,
  agentReply: result.agentReply,
}, null, 2));
