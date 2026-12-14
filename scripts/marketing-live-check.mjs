import { mkdtemp, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { campaignId, photoId, productId, prompt, snapshot, history } from "./fixtures/marketing-velora.mjs";

const rates = {
  "gpt-4o-mini-2024-07-18": { input: 0.15, cached: 0.075, output: 0.60 },
  "gpt-6-luna": { input: 0.10, cached: 0.01, output: 0.50, cacheWrite: 0.125 },
  "gpt-5.4-mini": { input: 0.75, cached: 0.075, output: 4.50 },
};
const [mode, modelId = "gpt-6-luna", ...rest] = process.argv.slice(2);
if (!["--plan", "--run"].includes(mode) || !Object.hasOwn(rates, modelId) || rest.length) {
  throw new Error("Use --plan or --run followed by gpt-4o-mini-2024-07-18, gpt-6-luna, or gpt-5.4-mini");
}
const maxBytes = 32_000;
console.log(JSON.stringify({ model: modelId, prompt, maxProviderCalls: 1, retries: 0, reserveUsd: 0.05 }, null, 2));
if (mode === "--plan") process.exit(0);
if (process.env.ADPILOT_ARABIC_BRIEF_APPROVED_USD !== "0.05" || !process.env.OPENAI_API_KEY?.trim()) {
  throw new Error("Explicit authorization of the $0.05 estimate and OPENAI_API_KEY are required for the live call.");
}

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { shortCircuit: true, url: "data:text/javascript,export {}" };
    if (specifier.startsWith(".") && !specifier.endsWith(".ts") && context.parentURL?.includes("/src/lib/")) {
      return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
});
const { runMarketingTurn, emptyWrites } = await import("../src/lib/agent/marketing-core.ts");
const { createOpenAiMarketingModel } = await import("../src/lib/agent/openai-marketing.ts");
const dir = await mkdtemp(path.join(tmpdir(), "adpilot-marketing-live-"));
const modelRates = rates[modelId];
const receipt = { model: modelId, status: null, elapsedMs: null, usage: null, calculatedUsd: null };
const save = (name, value) => writeFile(path.join(dir, name), JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
await save("attempt.json", { model: modelId, startedAt: new Date().toISOString(), reserveUsd: 0.05 });
let dispatched = false;
const model = createOpenAiMarketingModel(process.env.OPENAI_API_KEY.trim(), async (url, options) => {
  if (dispatched || Buffer.byteLength(String(options?.body), "utf8") > maxBytes) throw new Error("Live request limit exceeded.");
  dispatched = true;
  const start = Date.now();
  try {
    const response = await fetch(url, options);
    receipt.status = response.status;
    receipt.requestId = response.headers.get("x-request-id");
    if (response.ok) {
      const body = await response.clone().json();
      receipt.usage = body.usage ?? null;
      if (receipt.usage) {
        const details = receipt.usage.input_tokens_details ?? {};
        const cached = details.cached_tokens ?? 0;
        const written = details.cache_write_tokens ?? 0;
        const fresh = receipt.usage.input_tokens - cached - written;
        receipt.calculatedUsd = (fresh * modelRates.input + cached * modelRates.cached
          + written * (modelRates.cacheWrite ?? modelRates.input) + receipt.usage.output_tokens * modelRates.output) / 1e6;
      }
    }
    return response;
  } finally {
    receipt.elapsedMs = Date.now() - start;
    await save("receipt.json", receipt);
  }
});
const turn = await runMarketingTurn({
  runtime: { available: true, model: modelId, transport: "openai-responses" },
  model, language: "ar", surface: "campaign", campaignId, snapshot, customerText: prompt, history, writes: emptyWrites(),
});
const failures = [];
if (turn.mode !== "model" || turn.brief?.verification !== "catalog_context") failures.push("No validated brief");
if (turn.question || turn.strategies?.length !== 1) failures.push("Expected one strategy without clarification");
if (!/\p{Script=Arabic}/u.test(turn.reply) || /^[{[]/.test(turn.reply.trim())) failures.push("Expected a natural Arabic reply");
if (turn.brief?.productIds.join() !== productId || turn.brief?.productAssetIds.join() !== photoId) failures.push("Product or photo mismatch");
if (turn.brief?.language !== "ar" || turn.brief?.format !== "image" || turn.brief?.channel !== "instagram" || turn.brief?.aspectRatio !== "4:5" || turn.brief?.verifiedOffer) failures.push("Customer constraints mismatch");
await save("result.json", { model: modelId, status: failures.length ? "failed" : "ready_for_human_review", failures, turn });
console.log(JSON.stringify({ directory: dir, failures, elapsedMs: receipt.elapsedMs, usage: receipt.usage, calculatedUsd: receipt.calculatedUsd }, null, 2));
process.exitCode = failures.length ? 1 : 0;
