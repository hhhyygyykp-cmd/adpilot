import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { test } from "node:test";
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
const { SpendingLedger } = await import("../src/lib/creative/benchmark-ledger.ts");
const { runAuthorizedBenchmark } = await import("../src/lib/creative/benchmark-run.ts");
const { modelSupportsReasoning, AGENT_MAX_OUTPUT_TOKENS, DIRECTOR_MAX_OUTPUT_TOKENS } = await import("../src/lib/creative/model-request.ts");

function brief() {
  return {
    objective: "Product awareness",
    productIds: [],
    audience: "Customers",
    insight: null,
    sellingProposition: null,
    verifiedOffer: null,
    message: null,
    concept: "The bottle stands alone",
    artDirection: "Product photograph",
    composition: "product photograph",
    lighting: "Soft side light",
    environment: "A quiet set",
    mood: null,
    palette: ["#171717"],
    productAssetIds: [],
    brandAssetIds: [],
    headline: "Hello",
    supportingCopy: null,
    cta: "Look",
    caption: null,
    language: "en",
    format: "image",
    aspectRatio: "4:5",
    channel: "instagram",
    brandConstraints: [],
    prohibitedClaims: [],
  };
}

function item(id) {
  return {
    id,
    businessName: id === "perfume" ? "VELORIS PARFUM" : "VELORA SKINCARE",
    productName: id === "perfume" ? "Amber Oud" : "Radiance Serum",
    language: "en",
    format: "feed",
    objective: "Product awareness",
    headline: "Hello",
    cta: "Look",
    audience: "Customers",
    verifiedFacts: ["glass bottle"],
    brandColors: { primary: "#171717", accent: "#C9A45C" },
    tier: "standard",
    brief: brief(),
    referencePath: `${id}.png`,
    logoPath: null,
  };
}

const directorSpec = {
  concept: "The bottle stands alone",
  objective: "Product awareness",
  emotionalResponse: "Calm",
  visualStory: "The bottle",
  heroSubject: "Amber Oud",
  productPlacement: "center",
  environment: "A quiet set",
  cameraAngle: "Eye level",
  cameraDistance: "Close",
  lighting: "Soft side light",
  materials: "Glass",
  palette: ["#171717"],
  composition: "product photograph",
  negativeSpace: "Below the bottle",
  visualHierarchy: "Bottle then type",
  typographyDirection: "Latin",
  logoPlacement: "None",
  headlinePlacement: "Bottom",
  ctaPlacement: "Bottom",
  format: "feed",
  productPreservation: "exact",
  prohibitedChanges: ["label"],
  generationPrompt: "Empty commercial set. No product, no logo, no letters.",
  negativeConstraints: ["no text"],
  layout: [
    { role: "scene", x: 0, y: 0, width: 1080, height: 1350, align: "left" },
    { role: "product", x: 120, y: 200, width: 840, height: 648, align: "center" },
    { role: "headline", x: 72, y: 1070, width: 936, height: 100, align: "left" },
    { role: "cta", x: 72, y: 1180, width: 480, height: 72, align: "left" },
  ],
  acceptance: ["Correct canvas"],
  approach: "luxury_editorial",
  headline: "Hello",
  supportingCopy: "",
  cta: "Look",
  caption: "",
  productAssetIds: [],
  logoAssetId: null,
};

const reviewJson = {
  artDirection: 8, composition: 8, lighting: 8, typography: 8, brand: 8, productPresentation: 8, effectiveness: 8, overall: 8, flaws: [],
};

test("gpt-4o-mini does not receive a reasoning parameter", () => {
  assert.equal(modelSupportsReasoning("gpt-4o-mini"), false);
  assert.equal(modelSupportsReasoning("o3"), true);
});

test("the authorized path uses one ledger and mocked providers", async () => {
  const subject = await sharp({ create: { width: 40, height: 80, channels: 3, background: "#884422" } }).png().toBuffer();
  const reference = await sharp({ create: { width: 120, height: 160, channels: 3, background: "#f7f7f7" } }).composite([{ input: subject, left: 40, top: 40 }]).png().toBuffer();
  const scene = await sharp({ create: { width: 64, height: 80, channels: 3, background: "#1b1b1b" } }).png().toBuffer();
  const files = { "perfume.png": reference, "serum.png": reference };
  const plan = planBenchmark({
    cases: [item("perfume"), item("serum")],
    files,
    authorized: true,
    openaiKeyPresent: true,
    falKeyPresent: true,
    maxUsd: 2,
    directorCeilingUsd: 0.02,
    reviewCeilingUsd: 0.02,
    retries: 0,
  });
  assert.equal(plan.liveAllowed, true);
  const requests = [];
  const fetchImpl = async (url, init) => {
    const target = String(url);
    const body = init?.body ? JSON.parse(init.body) : null;
    requests.push({ url: target, body });
    if (target.includes("/v1/responses")) {
      return Response.json({ output_text: JSON.stringify({ reply: "حاضر.", intent: "single_ad" }), usage: { input_tokens: 100, output_tokens: 20 } });
    }
    if (target.includes("/v1/chat/completions")) {
      const system = body.messages?.[0]?.content ?? "";
      const content = system.includes("review one advertisement") ? reviewJson : directorSpec;
      return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 50, completion_tokens: 40 } });
    }
    if (target === "https://example.test/scene.png") return new Response(scene);
    throw new Error(`unexpected url ${target}`);
  };
  const falClient = {
    async subscribe(modelId) {
      requests.push({ url: `fal:${modelId}`, body: null });
      return { data: { images: [{ url: "https://example.test/scene.png" }] } };
    },
  };
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-bench-"));
  try {
    const ledger = new SpendingLedger(2);
    const result = await runAuthorizedBenchmark({
      plan,
      files,
      retries: 0,
      apiKey: "test-key",
      ledger,
      fetchImpl,
      falClient,
      outputDir: dir,
    });
    const labels = result.ledger.entries.map((entry) => entry.label);
    assert.ok(labels.includes("Arabic marketing turn"));
    assert.ok(labels.includes("legacy FLUX Schnell"));
    assert.ok(labels.includes("creative engine scene"));
    assert.ok(labels.includes("creative director ceiling"));
    assert.ok(labels.includes("visual review ceiling"));
    assert.ok(result.ledger.heldUsd <= 2);
    assert.equal(result.comparison.stopped, null);
    assert.equal(result.comparison.images.length, 4);
    const responses = requests.filter((item) => item.url.includes("/v1/responses")).map((item) => item.body);
    assert.ok(responses.length >= 1);
    for (const body of responses) {
      assert.equal(body.model, "gpt-4o-mini");
      assert.equal(Object.hasOwn(body, "reasoning"), false);
      assert.equal(body.max_output_tokens, AGENT_MAX_OUTPUT_TOKENS);
    }
    const chats = requests.filter((item) => item.url.includes("/v1/chat/completions")).map((item) => item.body);
    assert.ok(chats.length >= 2);
    for (const body of chats) {
      assert.equal(body.model, "gpt-4o-mini");
      assert.equal(Object.hasOwn(body, "reasoning"), false);
      assert.equal(body.max_completion_tokens, DIRECTOR_MAX_OUTPUT_TOKENS);
    }
    assert.ok(requests.some((item) => item.url === "fal:fal-ai/flux/schnell"));
    assert.ok(requests.some((item) => item.url === "fal:fal-ai/flux/dev"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
