import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { registerHooks } from "node:module";
import sharp from "sharp";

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

const root = path.resolve("benchmarks/creative/references");
await mkdir(root, { recursive: true });

function card(name, color) {
  return sharp({ create: { width: 240, height: 320, channels: 3, background: "#f4f4f4" } })
    .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="180"><rect width="120" height="180" rx="12" fill="${color}"/></svg>`), left: 60, top: 70 }])
    .png()
    .toBuffer();
}

const references = [
  ["perfume-en.png", "Night musk", "#6b3f2a"],
  ["restaurant.png", "Sea bass", "#c4a574"],
  ["service.png", "Consult", "#334155"],
  ["perfume-ar.png", "مسك", "#6b3f2a"],
  ["gym.png", "Class", "#1f6f4a"],
];
const files = {};
for (const [filename, label, color] of references) {
  const bytes = await card(label, color);
  const full = path.join(root, filename);
  await writeFile(full, bytes);
  files[full] = bytes;
}

function brief(concept, environment) {
  return {
    objective: concept,
    productIds: ["p"],
    audience: "Local customers",
    insight: null,
    sellingProposition: null,
    verifiedOffer: null,
    message: null,
    concept,
    artDirection: concept,
    composition: "product photograph",
    lighting: "Soft side light",
    environment,
    mood: null,
    palette: [],
    productAssetIds: ["reference"],
    brandAssetIds: [],
    headline: null,
    supportingCopy: null,
    cta: null,
    caption: null,
    language: null,
    format: "image",
    aspectRatio: "4:5",
    channel: "instagram",
    brandConstraints: [],
    prohibitedClaims: [],
  };
}

const cases = [
  ["perfume-en", "Maison Noor", "Night musk", "en", "feed", "Show the bottle", "Night musk", "Visit", "perfume-en.png", "A dark quiet set"],
  ["restaurant", "Harbor Grill", "Grilled sea bass", "en", "feed", "Show the plate", "Tonight's bass", "Reserve", "restaurant.png", "A restaurant pass"],
  ["service", "Lina Studio", "Consultation", "en", "square", "Offer the session", "Book a session", "Write", "service.png", "A quiet desk"],
  ["perfume-ar", "دار نور", "مسك الليل", "ar", "feed", "اعرض الزجاجة", "مسك الليل", "زر المتجر", "perfume-ar.png", "خلفية هادئة"],
  ["gym", "North Gym", "Evening class", "en", "square", "Fill the class", "Evening class", "Join", "gym.png", "A training floor"],
].map(([id, businessName, productName, language, format, objective, headline, cta, file, environment]) => ({
  id,
  businessName,
  productName,
  language,
  format,
  objective,
  headline,
  cta,
  brief: { ...brief(objective, environment), headline, cta, language, aspectRatio: format === "square" ? "1:1" : "4:5" },
  referencePath: path.join(root, file),
}));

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
  retries: 1,
});

console.log(JSON.stringify({
  valid: plan.valid,
  liveAllowed: plan.liveAllowed,
  blockReason: plan.blockReason,
  errors: plan.errors,
  estimatedUsd: plan.estimatedUsd,
  measuredUsd: plan.measuredUsd,
  measuredImages: 0,
  lines: plan.lines,
  cases: plan.cases.map((item) => ({ id: item.id, headline: item.headline, cta: item.cta, format: item.format, reference: item.referencePath })),
}, null, 2));

if (!plan.liveAllowed) {
  console.error("Blocked before any provider call.");
  process.exit(2);
}

const { runControlledComparison } = await import("../src/lib/creative/benchmark.ts");
const { runCreativeProduction } = await import("../src/lib/creative/pipeline.ts");
const { createOpenAiDirector } = await import("../src/lib/creative/openai-director.ts");
const { createOpenAiVisualReviewer } = await import("../src/lib/creative/visual-review.ts");
const { readFalKey } = await import("../src/lib/media/fal-key.ts");
const { fal } = await import("@fal-ai/client");
const outputDir = path.resolve("benchmarks/creative/output");
await mkdir(outputDir, { recursive: true });
fal.config({ credentials: readFalKey() });
const apiKey = process.env.OPENAI_API_KEY.trim();
const director = createOpenAiDirector({ apiKey });
const reviewer = createOpenAiVisualReviewer({ apiKey });

const comparison = await runControlledComparison({
  plan,
  files,
  produce: async (item, pipeline, reference) => {
    const started = Date.now();
    try {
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
        const bytes = Buffer.from(await (await fetch(url)).arrayBuffer());
        await writeFile(path.join(outputDir, `${item.id}-legacy.jpg`), bytes);
        return { id: item.id, pipeline, modelId: "fal-ai/flux/schnell", width: 0, height: 0, milliseconds: Date.now() - started, measuredUsd: null, inputTokens: null, outputTokens: null, error: null };
      }
      const dataUri = `data:image/png;base64,${reference.toString("base64")}`;
      const run = await runCreativeProduction({
        brief: item.brief,
        evidence: `${item.headline} ${item.cta} ${item.productName}`,
        businessName: item.businessName,
        productName: item.productName,
        tier: "standard",
        products: [reference],
        productDataUris: [dataUri],
        logo: null,
        accent: "#111111",
        authorizedUsd: plan.maxUsd,
        retries: 0,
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
      if (run.buffer) await writeFile(path.join(outputDir, `${item.id}-engine.jpg`), run.buffer);
      return {
        id: item.id,
        pipeline,
        modelId: run.providerId ?? "unassigned",
        width: item.format === "square" ? 1080 : 1080,
        height: item.format === "square" ? 1080 : 1350,
        milliseconds: Date.now() - started,
        measuredUsd: null,
        inputTokens: null,
        outputTokens: null,
        error: run.status === "ready" ? null : run.note,
      };
    } catch (error) {
      return { id: item.id, pipeline, modelId: "", width: 0, height: 0, milliseconds: Date.now() - started, measuredUsd: null, inputTokens: null, outputTokens: null, error: error instanceof Error ? error.message : "Benchmark image failed." };
    }
  },
});
console.log(JSON.stringify({ measuredUsd: comparison.measuredUsd, stopped: comparison.stopped, images: comparison.images }, null, 2));
