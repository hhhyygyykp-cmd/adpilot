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

if (!plan.liveAllowed) {
  console.error("Blocked before any provider call.");
  process.exit(2);
}

const { runCreativeProduction } = await import("../src/lib/creative/pipeline.ts");
const { createOpenAiDirector } = await import("../src/lib/creative/openai-director.ts");
const { createOpenAiVisualReviewer } = await import("../src/lib/creative/visual-review.ts");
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
        bytes = Buffer.from(await (await fetch(url)).arrayBuffer());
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
