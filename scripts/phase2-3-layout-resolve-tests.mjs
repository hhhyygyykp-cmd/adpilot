import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

const { validateLayout } = await import("../src/lib/creative/spec.ts");
const { prepareCreativeLayout } = await import("../src/lib/creative/layout-resolve.ts");
const { runCreativeProduction } = await import("../src/lib/creative/pipeline.ts");
const { planBenchmark, runControlledComparison } = await import("../src/lib/creative/benchmark.ts");
const { runMarketingTurn } = await import("../src/lib/agent/marketing-core.ts");
const { parseResponsesBody } = await import("../src/lib/agent/responses-parse.ts");

const fixture = JSON.parse(readFileSync(new URL("../src/lib/creative/fixtures/safe-margin-director.json", import.meta.url)));

function png(width, height, color) {
  return sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
}

async function bottle() {
  const subject = await png(80, 160, "#884422");
  return sharp({ create: { width: 200, height: 280, channels: 3, background: "#f4f4f4" } }).composite([{ input: subject, left: 60, top: 60 }]).png().toBuffer();
}

test("the live director response uses a 0-100 grid and is resolved before any image call", async () => {
  const photo = readFileSync(new URL("../benchmarks/creative/operator/perfume-bottle.png", import.meta.url));
  const meta = await sharp(photo).metadata();
  const productBox = fixture.layout.find((region) => region.role === "product");
  const headlineBox = fixture.layout.find((region) => region.role === "headline");
  assert.ok(productBox && headlineBox);
  assert.ok(productBox.x < headlineBox.x + headlineBox.width && productBox.x + productBox.width > headlineBox.x && productBox.y < headlineBox.y + headlineBox.height && productBox.y + productBox.height > headlineBox.y);
  assert.match(validateLayout({ format: "feed", layout: fixture.layout }) ?? "", /safe margin/);
  assert.match(fixture.generationPrompt, /perfume bottle/);
  const resolved = await prepareCreativeLayout(fixture, { products: [photo], logo: null });
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  assert.equal(validateLayout(resolved.spec), null);
  assert.equal(resolved.spec.layout.some((region) => region.role === "logo"), false);
  const headline = resolved.spec.layout.find((region) => region.role === "headline");
  const cta = resolved.spec.layout.find((region) => region.role === "cta");
  const product = resolved.spec.layout.find((region) => region.role === "product");
  assert.equal(headline?.align, "right");
  assert.ok(headline && product && headline.y + headline.height <= product.y);
  assert.ok(cta && product && cta.y >= product.y + product.height);
  assert.ok(product && Math.abs(product.width / product.height - meta.width / meta.height) < 0.05);
  assert.match(resolved.spec.generationPrompt, /Empty commercial set/);
  assert.match(resolved.spec.generationPrompt, /No product, no bottle/);
  assert.doesNotMatch(resolved.spec.generationPrompt, /luxurious perfume bottle|crystal cap|displayed elegantly/i);
  let paid = false;
  const background = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#1b1714" } }).png().toBuffer();
  const run = await runCreativeProduction({
    brief: { objective: "Product awareness", productIds: [], audience: null, insight: null, sellingProposition: null, verifiedOffer: null, message: null, concept: fixture.concept, artDirection: fixture.visualStory, composition: fixture.composition, lighting: fixture.lighting, environment: fixture.environment, mood: null, palette: fixture.palette, productAssetIds: [], brandAssetIds: [], headline: fixture.headline, supportingCopy: null, cta: fixture.cta, caption: null, language: "ar", format: "image", aspectRatio: "4:5", channel: null, brandConstraints: [], prohibitedClaims: [] },
    evidence: `${fixture.headline}\n${fixture.cta}`,
    businessName: "VELORIS PARFUM",
    productName: "Amber Oud",
    tier: "standard",
    products: [photo],
    productDataUris: [],
    logo: null,
    accent: "#C9A45C",
    authorizedUsd: 1,
    retries: 0,
    canvasFormat: "feed",
    model: async () => fixture,
    paperScene: background,
    scene: async () => {
      paid = true;
      throw new Error("paid scene was requested");
    },
  });
  assert.equal(paid, false);
  assert.equal(run.imageRequested, false);
  assert.equal(run.status, "ready");
  assert.equal(run.requests[0]?.imageUrls.length, 0);
  assert.match(run.requests[0]?.prompt ?? "", /No product, no bottle/);
  assert.equal(run.spec?.layout.some((region) => region.role === "logo"), false);
  const rendered = await sharp(run.buffer).metadata();
  assert.deepEqual([rendered.width, rendered.height], [1080, 1350]);
});

test("overlapping, invalid, oversized, and missing-logo layouts are resolved or refused locally", async () => {
  const photo = await bottle();
  const overlap = await prepareCreativeLayout({
    ...fixture,
    productPreservation: "flexible",
    layout: [
      { role: "headline", x: 10, y: 10, width: 900, height: 200, align: "left" },
      { role: "cta", x: 40, y: 40, width: 700, height: 160, align: "left" },
      { role: "product", x: Number.NaN, y: -20, width: 0, height: 10, align: "left" },
    ],
  }, { products: [photo], logo: null });
  assert.equal(overlap.ok, true);
  if (overlap.ok) {
    assert.equal(validateLayout(overlap.spec), null);
    assert.equal(overlap.spec.layout.some((region) => region.role === "logo"), false);
  }
  const arabic = "حضور لا يُنسى في ليلة هادئة ".repeat(6).trim();
  const longCopy = await prepareCreativeLayout({ ...fixture, productPreservation: "none", headline: arabic, supportingCopy: "", cta: "", layout: [] }, { products: [], logo: null });
  assert.equal(longCopy.ok, true);
  if (longCopy.ok) {
    const headline = longCopy.spec.layout.find((region) => region.role === "headline");
    assert.ok(headline && headline.height >= 24 && headline.y >= 48);
    assert.equal(validateLayout(longCopy.spec), null);
  }
  const tall = await sharp({ create: { width: 40, height: 800, channels: 3, background: "#333333" } }).png().toBuffer();
  const impossible = await prepareCreativeLayout({ ...fixture, productPreservation: "flexible" }, { products: [tall], logo: null });
  assert.equal(impossible.ok, false);
  if (!impossible.ok) assert.match(impossible.error, /aspect ratio/);
});

test("a locally detectable failure does not request an image, and a later case still runs", async () => {
  let sceneCalls = 0;
  const blocked = await runCreativeProduction({
    brief: { objective: "Product awareness", productIds: [], audience: null, insight: null, sellingProposition: null, verifiedOffer: null, message: null, concept: "The bottle", artDirection: "product photograph", composition: "product photograph", lighting: "Soft", environment: "A quiet set", mood: null, palette: [], productAssetIds: [], brandAssetIds: [], headline: "Hello", supportingCopy: null, cta: "Look", caption: null, language: "en", format: "image", aspectRatio: "4:5", channel: null, brandConstraints: [], prohibitedClaims: [] },
    evidence: "Hello Look",
    businessName: "VELORIS",
    productName: "Amber Oud",
    tier: "standard",
    products: [Buffer.from("not-an-image")],
    productDataUris: [],
    logo: null,
    accent: "#111111",
    authorizedUsd: 1,
    retries: 0,
    canvasFormat: "feed",
    model: async () => fixture,
    scene: async () => {
      sceneCalls += 1;
      return png(1080, 1350, "#111111");
    },
  });
  assert.equal(sceneCalls, 0);
  assert.equal(blocked.imageRequested, false);
  assert.match(blocked.note, /No image was requested/);
  const bytes = await png(8, 8, "#ffffff");
  const plan = planBenchmark({
    cases: ["perfume", "serum"].map((id) => ({
      id,
      businessName: id,
      productName: id,
      language: "en",
      format: "feed",
      objective: "Product awareness",
      headline: "Hello",
      cta: "Look",
      brief: { objective: "Product awareness", productIds: [], audience: null, insight: null, sellingProposition: null, verifiedOffer: null, message: null, concept: "Bottle", artDirection: "product", composition: "product", lighting: null, environment: "set", mood: null, palette: [], productAssetIds: [], brandAssetIds: [], headline: "Hello", supportingCopy: null, cta: "Look", caption: null, language: "en", format: "image", aspectRatio: "4:5", channel: null, brandConstraints: [], prohibitedClaims: [] },
      referencePath: `${id}.png`,
    })),
    files: { "perfume.png": bytes, "serum.png": bytes },
    authorized: true,
    openaiKeyPresent: true,
    falKeyPresent: true,
    maxUsd: 2,
    directorCeilingUsd: 0.02,
    reviewCeilingUsd: 0.02,
    retries: 0,
  });
  const seen = [];
  const comparison = await runControlledComparison({
    plan,
    files: { "perfume.png": bytes, "serum.png": bytes },
    produce: async (item, pipeline) => {
      seen.push(`${item.id}:${pipeline}`);
      if (item.id === "perfume" && pipeline === "engine") {
        return { id: item.id, pipeline, modelId: "", width: 0, height: 0, milliseconds: 1, measuredUsd: null, inputTokens: 10, outputTokens: 4, error: "layout could not be resolved", imageRequested: false };
      }
      return { id: item.id, pipeline, modelId: pipeline, width: 8, height: 8, milliseconds: 1, measuredUsd: null, inputTokens: null, outputTokens: null, error: null };
    },
  });
  assert.deepEqual(seen, ["perfume:legacy", "perfume:engine", "serum:legacy", "serum:engine"]);
  assert.match(comparison.stopped, /layout could not be resolved/);
  assert.equal(comparison.images.length, 4);
  assert.ok(comparison.ledger.entries.some((entry) => entry.label.includes("scene") && entry.costKind === "released"));
});

test("an empty tool loop is not returned as a customer reply", async () => {
  const runtime = { available: true, model: "gpt-4o-mini", transport: "openai-responses" };
  const snapshot = {
    customerId: "c", businessId: "b", name: "VELORIS PARFUM", category: "fragrance", description: "Amber Oud",
    productsServices: "Amber Oud", targetCustomers: "Adults", location: "UAE", website: "", brandPersonality: "Luxury",
    marketingGoals: "Product awareness", brandColors: {}, assets: [], products: [{ id: "amber", name: "Amber Oud", description: "Eau de Parfum", createdAt: "2026-12-09T00:00:00.000Z" }],
    campaigns: [], paidImageCount: 0, paidVideoCount: 0, imageLimit: 3, videoLimit: 2, paidGenerationApproved: false,
    draftFacts: { productName: "Amber Oud", offer: null, objective: "Product awareness", audience: "Adults", format: "image" },
  };
  const writes = { async createDraft() { return { id: "d", created: true }; }, async updateDraft() { return { ok: true }; }, async savePlan() {} };
  const strategy = { title: "Amber night", hook: "Quiet luxury", headline: "حضور لا يُنسى", supportingCopy: "", benefit: "The bottle", visualDirection: "Dark glass and one light", cta: "اكتشف", format: "image" };
  const acknowledged = await runMarketingTurn({
    runtime,
    model: { async complete(request) {
      if (request.tools.length === 0) return { outputText: JSON.stringify({ reply: "قرأت السجلات المحفوظة.", intent: "single_ad" }) };
      return { toolCalls: [{ callId: "s", name: "generate_marketing_strategy", arguments: JSON.stringify({ strategies: [strategy], recommendedIndex: 0 }) }] };
    } },
    surface: "business", campaignId: null, language: "ar", customerText: "بدي إعلان فخم لعطر Amber Oud", history: [], snapshot, writes,
  });
  assert.equal(acknowledged.mode, "model");
  assert.match(acknowledged.reply, /Amber night/);
  assert.doesNotMatch(acknowledged.reply, /قرأت السجلات المحفوظة/);
  const empty = await runMarketingTurn({
    runtime,
    model: { async complete() { return { outputText: "", incompleteReason: "max_output_tokens" }; } },
    surface: "business", campaignId: null, language: "ar", customerText: "بدي إعلان", history: [], snapshot, writes,
  });
  assert.equal(empty.mode, "degraded");
  assert.equal(empty.reason, "output_token_cap");
  assert.doesNotMatch(empty.reply, /قرأت السجلات المحفوظة/);
  const parsed = parseResponsesBody({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] });
  assert.equal(parsed.incompleteReason, "max_output_tokens");
});
