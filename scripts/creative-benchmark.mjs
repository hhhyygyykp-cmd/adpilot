import { mkdir, readFile, writeFile } from "node:fs/promises";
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

const { planBenchmark, runControlledComparison, inspectBenchmarkImage } = await import("../src/lib/creative/benchmark.ts");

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

const openAi = {
  model: "gpt-4o-mini",
  source: "https://developers.openai.com/api/docs/models/gpt-4o-mini",
  inputUsdPerMillion: 0.15,
  outputUsdPerMillion: 0.6,
  maxOutputTokens: 16384,
};
function openAiCeiling(inputTokens, outputTokens) {
  return Number(((inputTokens / 1_000_000) * openAi.inputUsdPerMillion + (outputTokens / 1_000_000) * openAi.outputUsdPerMillion).toFixed(6));
}
const openAiQuote = {
  ...openAi,
  note: "Ceilings use the published standard text rates and the model's published max output. They are not an invoice.",
  lines: [
    { label: "Arabic marketing turn, up to 4 model calls", usd: Number((4 * openAiCeiling(8000, 16384)).toFixed(4)) },
    { label: "Two creative-director calls, output capped at 2048", usd: Number((2 * openAiCeiling(8000, 2048)).toFixed(4)) },
    { label: "Two visual reviews, output capped at 2048", usd: Number((2 * openAiCeiling(8000, 2048)).toFixed(4)) },
  ],
};
openAiQuote.totalUsd = Number(openAiQuote.lines.reduce((sum, line) => sum + line.usd, 0).toFixed(4));
console.log(JSON.stringify({ openAiQuote, imageEstimateUsd: plan.estimatedUsd, combinedCeilingUsd: Number((plan.estimatedUsd + openAiQuote.totalUsd).toFixed(4)), budgetCapUsd: 2 }, null, 2));

if (!plan.liveAllowed) {
  console.error("Blocked before any provider call. Paid generation waits for an explicit budget authorization.");
  process.exit(2);
}
if (process.env.ADPILOT_BENCHMARK_BUDGET_AUTHORIZED !== "1") {
  console.error("Blocked: set ADPILOT_BENCHMARK_BUDGET_AUTHORIZED=1 only after accepting the printed ceiling.");
  process.exit(2);
}

const { runCreativeProduction } = await import("../src/lib/creative/pipeline.ts");
const { createOpenAiDirector } = await import("../src/lib/creative/openai-director.ts");
const { createOpenAiVisualReviewer } = await import("../src/lib/creative/visual-review.ts");
const { composeStillAd } = await import("../src/lib/media/compose-still.ts");
const { runMarketingTurn } = await import("../src/lib/agent/marketing-core.ts");
const { parseResponsesBody } = await import("../src/lib/agent/responses-parse.ts");
const { marketingRuntime } = await import("../src/lib/agent/runtime.ts");
const { readFalKey } = await import("../src/lib/media/fal-key.ts");
const { fal } = await import("@fal-ai/client");
const outputDir = path.resolve("benchmarks/creative/output");
await mkdir(outputDir, { recursive: true });
fal.config({ credentials: readFalKey() });
const usage = [];
const fetchImpl = async (url, init) => {
  const response = await fetch(url, init);
  const body = await response.clone().json().catch(() => null);
  usage.push({
    inputTokens: body?.usage?.prompt_tokens ?? null,
    outputTokens: body?.usage?.completion_tokens ?? null,
  });
  return response;
};
const apiKey = process.env.OPENAI_API_KEY.trim();
const director = createOpenAiDirector({ apiKey, fetchImpl });
const reviewer = createOpenAiVisualReviewer({ apiKey, fetchImpl });

const { SpendingLedger } = await import("../src/lib/creative/benchmark-ledger.ts");
const preflight = new SpendingLedger(Number(process.env.ADPILOT_BENCHMARK_MAX_USD || "2"));
const agentReservation = preflight.reserve({ id: "perfume", label: "Arabic marketing turn", maximumUsd: Number((4 * openAiCeiling(8000, 16384)).toFixed(4)) });
if (!agentReservation.ok) {
  console.error(agentReservation.error);
  process.exit(2);
}
const perfume = plan.cases.find((item) => item.id === "perfume");
const agentMemory = { brief: null, strategies: null, calendar: null };
const agentTurn = perfume ? await runMarketingTurn({
  runtime: marketingRuntime(process.env),
  model: {
    async complete(request) {
      const response = await fetchImpl("https://api.openai.com/v1/responses", {
        method: "POST",
        signal: AbortSignal.timeout(20000),
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: request.model,
          reasoning: { effort: "low" },
          instructions: request.instructions,
          input: request.input,
          tools: request.tools.map((tool) => ({ type: "function", name: tool.name, description: tool.description, parameters: tool.parameters })),
        }),
      });
      if (!response.ok) throw new Error("Marketing agent request failed.");
      const parsed = parseResponsesBody(await response.json());
      return { outputText: parsed.outputText, toolCalls: parsed.toolCalls };
    },
  },
  surface: "business",
  campaignId: null,
  language: "ar",
  customerText: "بدي إعلان فخم لعطر Amber Oud، الهدف التعريف بالمنتج، بدون خصومات.",
  history: [],
  snapshot: {
    customerId: "benchmark",
    businessId: "veloris",
    name: perfume.businessName,
    category: "Luxury fragrances",
    description: "Fictional fixture. Eau de Parfum, 100 ml, amber-colored liquid, rectangular glass bottle, crystal cap.",
    productsServices: "Amber Oud",
    targetCustomers: perfume.audience,
    location: "UAE",
    website: "",
    brandPersonality: "Luxury",
    marketingGoals: perfume.objective,
    brandColors: perfume.brandColors ?? {},
    assets: [],
    products: [{ id: "amber-oud", name: "Amber Oud", description: "Eau de Parfum, 100 ml, amber-colored liquid, rectangular glass bottle, crystal cap.", createdAt: "2026-12-09T00:00:00.000Z" }],
    campaigns: [],
    paidImageCount: 0,
    paidVideoCount: 0,
    imageLimit: 3,
    videoLimit: 2,
    paidGenerationApproved: false,
    draftFacts: { productName: "Amber Oud", offer: null, objective: perfume.objective, audience: perfume.audience, format: "image" },
  },
  writes: {
    createDraft: async () => ({ id: "benchmark-draft", created: true }),
    updateDraft: async () => ({ ok: true }),
    savePlan: async (_id, plan) => { agentMemory.brief = plan.brief; agentMemory.strategies = plan.strategies; agentMemory.calendar = plan.calendar; },
  },
}) : null;
if (!agentTurn) preflight.reconcile(agentReservation.reservationId, { measuredUsd: null, note: "Agent turn did not run. Reservation kept because a charge was not confirmed unpaid." });
else preflight.reconcile(agentReservation.reservationId, {
  measuredUsd: null,
  inputTokens: usage.reduce((sum, call) => sum + (call.inputTokens ?? 0), 0) || null,
  outputTokens: usage.reduce((sum, call) => sum + (call.outputTokens ?? 0), 0) || null,
  note: "Token counts only. OpenAI did not return a dollar amount, so this ceiling is not an invoice.",
});
await writeFile(path.join(outputDir, "perfume-agent.json"), JSON.stringify({
  customerText: "بدي إعلان فخم لعطر Amber Oud، الهدف التعريف بالمنتج، بدون خصومات.",
  reply: agentTurn?.reply ?? null,
  brief: agentMemory.brief,
  strategies: agentMemory.strategies,
  note: "In-memory fixture turn. No customer campaign row was written.",
}, null, 2));

const comparison = await runControlledComparison({
  plan,
  files,
  produce: async (item, pipeline, reference) => {
    const started = Date.now();
    const before = usage.length;
    try {
      let bytes;
      let modelId;
      if (pipeline === "legacy") {
        const result = await fal.subscribe("fal-ai/flux/schnell", {
          input: {
            prompt: `${item.headline}. ${item.objective}. No letters, no logo.`,
            image_size: item.format === "square" ? "square_hd" : "portrait_4_3",
            num_images: 1,
            num_inference_steps: 4,
            output_format: "jpeg",
            enable_safety_checker: true,
          },
          logs: false,
        });
        const url = result.data?.images?.[0]?.url;
        if (!url) throw new Error("Legacy still returned no image.");
        const source = Buffer.from(await (await fetch(url)).arrayBuffer());
        bytes = await composeStillAd({
          photo: source,
          logo: null,
          businessName: item.businessName,
          headline: item.headline,
          supportingCopy: "",
          offer: null,
          cta: item.cta,
          accentColor: item.brandColors?.accent,
        });
        modelId = "fal-ai/flux/schnell";
      } else {
        const sniffed = reference[0] === 0xff ? "image/jpeg" : "image/png";
        const dataUri = `data:${sniffed};base64,${reference.toString("base64")}`;
        const run = await runCreativeProduction({
          brief: item.brief,
          evidence: [item.headline, item.cta, item.productName, ...(item.verifiedFacts ?? [])].join("\n"),
          businessName: item.businessName,
          productName: item.productName,
          tier: item.tier ?? "standard",
          products: [reference],
          productDataUris: [dataUri],
          logo: item.logoPath ? files[item.logoPath] ?? null : null,
          accent: item.brandColors?.accent || "#111111",
          authorizedUsd: plan.maxUsd,
          retries: config.retries ?? 0,
          directorMode: "model",
          model: director,
          visualReviewer: reviewer,
          scene: async (call) => {
            const result = await fal.subscribe(call.modelId, {
              input: {
                prompt: call.prompt,
                image_size: call.imageSize,
                num_images: 1,
                output_format: "jpeg",
                enable_safety_checker: true,
              },
              logs: false,
            });
            const url = result.data?.images?.[0]?.url;
            if (!url) throw new Error("Creative scene returned no image.");
            return Buffer.from(await (await fetch(url)).arrayBuffer());
          },
        });
        if (!run.buffer) throw new Error(run.note);
        bytes = run.buffer;
        modelId = run.providerId ?? "unassigned";
      }
      const inspected = await inspectBenchmarkImage(bytes);
      const filePath = path.join(outputDir, `${item.id}-${pipeline}.${inspected.mime === "image/png" ? "png" : "jpg"}`);
      await writeFile(filePath, bytes);
      const calls = usage.slice(before);
      return {
        id: item.id,
        pipeline,
        modelId,
        width: inspected.width,
        height: inspected.height,
        mime: inspected.mime,
        bytes: inspected.bytes,
        sha256: inspected.sha256,
        filePath,
        milliseconds: Date.now() - started,
        measuredUsd: null,
        inputTokens: calls.reduce((sum, call) => sum + (call.inputTokens ?? 0), 0) || null,
        outputTokens: calls.reduce((sum, call) => sum + (call.outputTokens ?? 0), 0) || null,
        error: null,
      };
    } catch (error) {
      return {
        id: item.id,
        pipeline,
        modelId: "",
        width: 0,
        height: 0,
        milliseconds: Date.now() - started,
        measuredUsd: null,
        inputTokens: null,
        outputTokens: null,
        error: error instanceof Error ? error.message : "Benchmark image failed.",
      };
    }
  },
});
console.log(JSON.stringify({
  measuredUsd: comparison.measuredUsd,
  chargedUsd: comparison.chargedUsd,
  stopped: comparison.stopped,
  images: comparison.images,
  ledger: comparison.ledger,
}, null, 2));
