import assert from "node:assert/strict";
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

const { planBenchmark, inspectBenchmarkImage, runControlledComparison } = await import("../src/lib/creative/benchmark.ts");
const { SpendingLedger } = await import("../src/lib/creative/benchmark-ledger.ts");

function item(id, referencePath) {
  return {
    id,
    businessName: "Maison Noor",
    productName: "Night musk",
    language: "en",
    format: "feed",
    objective: "Show the bottle",
    headline: "Night musk",
    cta: "Visit",
    audience: "People who buy fragrance",
    verifiedFacts: ["The bottle is glass"],
    brandColors: { primary: "#111111", accent: "#c4a574" },
    tier: "premium",
    brief: {
      objective: "Show the bottle",
      productIds: [],
      audience: "People who buy fragrance",
      insight: null,
      sellingProposition: null,
      verifiedOffer: null,
      message: null,
      concept: "The bottle stands alone",
      artDirection: "Product photograph",
      composition: "product",
      lighting: null,
      environment: null,
      mood: null,
      palette: [],
      productAssetIds: [],
      brandAssetIds: [],
      headline: "Night musk",
      supportingCopy: null,
      cta: "Visit",
      caption: null,
      language: "en",
      format: "image",
      aspectRatio: "4:5",
      channel: "instagram",
      brandConstraints: [],
      prohibitedClaims: [],
    },
    referencePath,
  };
}

test("placeholder copy and a third case are rejected before a provider call", () => {
  const placeholder = item("perfume", "missing.jpg");
  placeholder.headline = "REPLACE_WITH_VERIFIED_HEADLINE";
  const plan = planBenchmark({
    cases: [placeholder],
    files: {},
    authorized: true,
    openaiKeyPresent: true,
    falKeyPresent: true,
    maxUsd: 1,
    directorCeilingUsd: 0.02,
    reviewCeilingUsd: 0.02,
    retries: 0,
  });
  assert.equal(plan.liveAllowed, false);
  assert.match(plan.errors.join(" "), /placeholder copy/);
  const third = planBenchmark({
    cases: [item("a", "a.png"), item("b", "b.png"), item("c", "c.png")],
    files: {},
    authorized: false,
    openaiKeyPresent: false,
    falKeyPresent: false,
    maxUsd: 1,
    directorCeilingUsd: 0.02,
    reviewCeilingUsd: 0.02,
    retries: 0,
  });
  assert.match(third.errors.join(" "), /limited to two cases/);
});

test("an empty buffer is rejected and a real file keeps its measured dimensions", async () => {
  await assert.rejects(() => inspectBenchmarkImage(Buffer.alloc(0)), /empty/);
  const bytes = await sharp({ create: { width: 12, height: 20, channels: 3, background: "#112233" } }).png().toBuffer();
  const inspected = await inspectBenchmarkImage(bytes);
  assert.deepEqual([inspected.width, inspected.height], [12, 20]);
  assert.equal(inspected.mime, "image/png");
  assert.equal(inspected.sha256.length, 64);
});

test("a failed call keeps its reservation unless the provider confirms it did not charge", async () => {
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#ffffff" } }).png().toBuffer();
  const one = item("perfume", "perfume.png");
  const plan = planBenchmark({
    cases: [one],
    files: { "perfume.png": bytes },
    authorized: true,
    openaiKeyPresent: true,
    falKeyPresent: true,
    maxUsd: 1,
    directorCeilingUsd: 0.02,
    reviewCeilingUsd: 0.02,
    retries: 0,
  });
  const comparison = await runControlledComparison({
    plan,
    files: { "perfume.png": bytes },
    produce: async () => ({ id: "perfume", pipeline: "legacy", modelId: "", width: 0, height: 0, milliseconds: 1, measuredUsd: null, inputTokens: null, outputTokens: null, error: "provider failed" }),
  });
  assert.match(comparison.stopped, /provider failed/);
  assert.ok(comparison.chargedUsd > 0);
  assert.ok(comparison.ledger.entries.every((entry) => entry.costKind !== "released"));
});

test("a missing OpenAI dollar amount stays null and still holds the ceiling", () => {
  const ledger = new SpendingLedger(0.2);
  const reserved = ledger.reserve({ id: "perfume", label: "creative director ceiling", maximumUsd: 0.05 });
  assert.equal(reserved.ok, true);
  ledger.reconcile(reserved.reservationId, { measuredUsd: null, inputTokens: 120, outputTokens: 40, note: "tokens only" });
  const summary = ledger.summary();
  assert.equal(summary.measuredUsd, 0);
  assert.equal(summary.estimatedHoldUsd, 0.05);
  assert.equal(summary.entries[0].measuredUsd, null);
  assert.equal(summary.entries[0].costKind, "conservative_estimate");
  assert.equal(summary.entries[0].inputTokens, 120);
  const again = ledger.reserve({ id: "perfume", label: "creative engine scene", maximumUsd: 0.16 });
  assert.equal(again.ok, false);
});

test("completed images do not turn a null provider cost into a measured invoice", async () => {
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#ffffff" } }).png().toBuffer();
  const one = item("perfume", "perfume.png");
  const plan = planBenchmark({
    cases: [one],
    files: { "perfume.png": bytes },
    authorized: true,
    openaiKeyPresent: true,
    falKeyPresent: true,
    maxUsd: 1,
    directorCeilingUsd: 0.02,
    reviewCeilingUsd: 0.02,
    retries: 0,
  });
  assert.equal(plan.liveAllowed, true);
  const comparison = await runControlledComparison({
    plan,
    files: { "perfume.png": bytes },
    produce: async () => ({
      id: "perfume",
      pipeline: "legacy",
      modelId: "fal-ai/flux/schnell",
      width: 8,
      height: 8,
      milliseconds: 1,
      measuredUsd: null,
      inputTokens: 10,
      outputTokens: 4,
      error: null,
    }),
  });
  assert.equal(comparison.stopped, null);
  assert.equal(comparison.measuredUsd, 0);
  assert.ok(comparison.chargedUsd > 0);
  assert.ok(comparison.ledger.entries.some((entry) => entry.costKind === "conservative_estimate" && entry.measuredUsd === null));
});
