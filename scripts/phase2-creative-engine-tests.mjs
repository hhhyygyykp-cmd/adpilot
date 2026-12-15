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

const { validateProductionSpec, validateLayout, canvasFor } = await import("../src/lib/creative/spec.ts");
const { prepareCreativeLayout } = await import("../src/lib/creative/layout-resolve.ts");
const { directCreative, CREATIVE_DIRECTOR_INSTRUCTIONS } = await import("../src/lib/creative/director.ts");
const { selectImageProvider, IMAGE_PROVIDERS } = await import("../src/lib/creative/providers.ts");
const { quoteCreativeEnvelope } = await import("../src/lib/creative/cost.ts");
const { reviewCreative } = await import("../src/lib/creative/quality.ts");
const { renderProduction } = await import("../src/lib/creative/layout.ts");
const { runCreativeProduction } = await import("../src/lib/creative/pipeline.ts");
const { acceptImageAsset } = await import("../src/lib/creative/assets.ts");
const { creativeEngineEnabled } = await import("../src/lib/creative/flag.ts");

function brief(overrides = {}) {
  return {
    objective: "Sell the named product",
    productIds: ["p1"],
    audience: "Local customers",
    insight: null,
    sellingProposition: null,
    verifiedOffer: null,
    message: null,
    concept: "The product is the hero",
    artDirection: "Product photograph, full bleed, with space for type",
    composition: "full bleed",
    lighting: "Soft side light",
    environment: "A quiet set that matches the saved brand colors",
    mood: "Calm",
    palette: ["#111111", "#f4efe6"],
    productAssetIds: ["photo-1"],
    brandAssetIds: ["logo-1"],
    headline: "Night musk",
    supportingCopy: "A small bottle, photographed as it is.",
    cta: "Visit the shop",
    caption: "The bottle is in the picture. Details are in the caption.",
    language: "en",
    format: "image",
    aspectRatio: "4:5",
    channel: "instagram",
    brandConstraints: [],
    prohibitedClaims: [],
    ...overrides,
  };
}

function png(width, height, color) {
  return sharp({ create: { width, height, channels: 4, background: color } }).png().toBuffer();
}

async function productOnWhite() {
  const subject = await sharp({ create: { width: 70, height: 140, channels: 3, background: "#884422" } }).png().toBuffer();
  return sharp({ create: { width: 180, height: 240, channels: 3, background: "#ffffff" } })
    .composite([{ input: subject, left: 55, top: 50 }]).png().toBuffer();
}

test("production spec rejects an invented discount and an off-canvas region", async () => {
  const directed = await directCreative({ brief: brief(), evidence: "the bottle is AED 40", businessName: "House", productName: "Night musk", directorMode: "brief" });
  assert.equal(directed.ok, true);
  const badPrice = validateProductionSpec({ ...directed.spec, headline: "50% off" }, "the bottle is AED 40");
  assert.equal(badPrice.ok, false);
  const allowed = validateProductionSpec({ ...directed.spec, headline: "AED 40" }, "the bottle is AED 40");
  assert.equal(allowed.ok, true);
  const off = validateLayout({
    format: directed.spec.format,
    layout: [{ role: "headline", x: 1000, y: 1000, width: 400, height: 80, align: "left" }],
  });
  assert.match(off ?? "", /canvas|safe margin/);
});

test("creative director uses the brief and keeps businesses distinct", async () => {
  const businesses = [
    ["perfume", "full bleed product photograph of the bottle"],
    ["restaurant", "split composition of the plated dish"],
    ["gym", "minimal product photograph of the membership card"],
    ["real estate", "lifestyle photograph of the listed apartment"],
    ["fashion", "editorial collection of the two garments"],
    ["service", "service photograph of the consultation desk"],
  ];
  const prompts = [];
  for (const [name, art] of businesses) {
    const directed = await directCreative({
      brief: brief({ concept: `${name} concept`, artDirection: art, composition: art, environment: `${name} set` }),
      evidence: name,
      businessName: name,
      productName: name,
      directorMode: "brief",
    });
    assert.equal(directed.ok, true);
    if (directed.ok) prompts.push(directed.spec.generationPrompt);
  }
  assert.equal(new Set(prompts).size, businesses.length);
  assert.match(CREATIVE_DIRECTOR_INSTRUCTIONS, /Do not apply a fixed scene for an industry/);
});

test("exact fidelity does not send the product to the generator", async () => {
  const calls = [];
  const scene = png(1080, 1350, "#223322");
  const product = await productOnWhite();
  const logo = await png(80, 80, "#ffffff");
  const result = await runCreativeProduction({
    brief: brief(),
    evidence: "night musk",
    businessName: "House",
    productName: "Night musk",
    tier: "standard",
    products: [product],
    productDataUris: ["data:image/png;base64,AAAA"],
    logo,
    accent: "#e6c27a",
    directorMode: "brief",
    authorizedUsd: 1,
    retries: 0,
    scene: async (call) => {
      calls.push(call);
      return scene;
    },
  });
  assert.equal(result.status, "ready");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].imageUrls, []);
  assert.equal(calls[0].modelId, "fal-ai/flux/dev");
  assert.deepEqual(calls[0].imageSize, { width: 1080, height: 1350 });
  const meta = await sharp(result.buffer).metadata();
  assert.equal(meta.width, 1080);
  assert.equal(meta.height, 1350);
});

test("premium reference edit sends every product uri and native aspects", async () => {
  const calls = [];
  const directed = await directCreative({
    brief: brief({
      productAssetIds: ["a", "b"],
      artDirection: "collection lifestyle of both pieces",
      composition: "collection",
      productPreservation: "flexible",
    }),
    evidence: "both pieces",
    businessName: "Atelier",
    productName: "Two pieces",
    model: async () => ({
      ...(await directCreative({
        brief: brief({ productAssetIds: ["a", "b"], artDirection: "collection lifestyle", composition: "collection" }),
        evidence: "x",
        businessName: "Atelier",
        productName: "Two pieces",
        directorMode: "brief",
      })).spec,
      productPreservation: "flexible",
    }),
  });
  assert.equal(directed.ok, true);
  const result = await runCreativeProduction({
    brief: brief({ productPreservation: "flexible" }),
    evidence: "two pieces",
    businessName: "Atelier",
    productName: "Two pieces",
    tier: "premium",
    products: [await png(200, 300, "#111111"), await png(200, 300, "#222222")],
    productDataUris: ["data:image/png;base64,ONE", "data:image/png;base64,TWO"],
    logo: await png(40, 40, "#ffffff"),
    accent: "#111111",
    authorizedUsd: 1,
    retries: 0,
    visualReviewer: async () => ({
      ran: true,
      score: 8,
      scores: { artDirection: 8, composition: 8, lighting: 8, typography: 8, brand: 8, productPresentation: 8, effectiveness: 8, overall: 8 },
      flaws: [],
      accepted: true,
      reasons: [],
      usage: { inputTokens: 1, outputTokens: 1 },
    }),
    model: async () => directed.spec,
    scene: async (call) => {
      calls.push(call);
      return png(1080, 1350, "#333333");
    },
  });
  assert.equal(result.status, "ready");
  assert.equal(calls[0].modelId, "fal-ai/gemini-3.1-flash-image-preview/edit");
  assert.deepEqual(calls[0].imageUrls, ["data:image/png;base64,ONE", "data:image/png;base64,TWO"]);
  const square = selectImageProvider({ tier: "standard", aspect: "1:1", referenceCount: 0, exactProduct: true });
  const story = selectImageProvider({ tier: "standard", aspect: "9:16", referenceCount: 0, exactProduct: true });
  assert.deepEqual(square.request.image_size, { width: 1080, height: 1080 });
  assert.deepEqual(story.request.image_size, { width: 1080, height: 1920 });
  assert.equal(canvasFor("story").height, 1920);
});

test("asset ownership and file type are checked before use", () => {
  assert.equal(acceptImageAsset({
    customerId: "c1", businessId: "b1", ownerCustomerId: "c2", ownerBusinessId: "b1", kind: "logo", expectedKind: "logo", mime: "image/png",
  }), "The asset does not belong to this business.");
  assert.equal(acceptImageAsset({
    customerId: "c1", businessId: "b1", ownerCustomerId: "c1", ownerBusinessId: "b1", kind: "product_photo", expectedKind: "logo", mime: "image/png",
  }), "The asset is not the expected file type.");
  assert.equal(acceptImageAsset({
    customerId: "c1", businessId: "b1", ownerCustomerId: "c1", ownerBusinessId: "b1", kind: "product_photo", expectedKind: "product_photo", mime: "image/png",
  }), null);
});

test("arabic copy renders and colliding text is rejected", async () => {
  const directed = await directCreative({
    brief: brief({ headline: "عطر الليل", supportingCopy: "Night musk", language: "ar", artDirection: "product photograph of the bottle" }),
    evidence: "عطر",
    businessName: "دار",
    productName: "عطر الليل",
    directorMode: "brief",
  });
  assert.equal(directed.ok, true);
  const rendered = await renderProduction({
    spec: directed.spec,
    scene: await png(1080, 1350, "#1b1b1b"),
    products: [await png(300, 500, "#775533")],
    logo: await png(64, 64, "#ffffff"),
    accent: "#e6c27a",
  });
  assert.equal(rendered.width, 1080);
  assert.ok(rendered.buffer.length > 1000);
  const raw = [
    { role: "headline", x: 80, y: 80, width: 400, height: 120, align: "right" },
    { role: "cta", x: 100, y: 100, width: 300, height: 80, align: "right" },
  ];
  assert.match(validateLayout({ format: directed.spec.format, layout: raw }) ?? "", /overlap/);
  const resolved = await prepareCreativeLayout({ ...directed.spec, productPreservation: "none", logoAssetId: null, layout: raw }, { products: [], logo: null });
  assert.equal(resolved.ok, true);
  if (resolved.ok) assert.equal(validateLayout(resolved.spec), null);
});

test("quality failure does not become a finished ad, and retries stay inside the quote", async () => {
  let calls = 0;
  const base = await directCreative({ brief: brief(), evidence: "night musk", businessName: "House", productName: "Night musk", directorMode: "brief" });
  const cramped = base.ok ? { ...base.spec, layout: base.spec.layout.map((region) => region.role === "headline" ? { ...region, height: 24 } : region) } : null;
  const result = await runCreativeProduction({
    brief: brief(),
    evidence: "night musk",
    businessName: "House",
    productName: "Night musk",
    tier: "standard",
    products: [await sharp({ create: { width: 40, height: 800, channels: 3, background: "#333333" } }).png().toBuffer()],
    productDataUris: [],
    logo: await png(40, 40, "#fff"),
    accent: "#111111",
    authorizedUsd: 1,
    retries: 1,
    model: async () => cramped,
    scene: async () => {
      calls += 1;
      return png(1080, 1350, "#222222");
    },
  });
  assert.equal(result.status, "review_required");
  assert.match(result.note, /No image was requested/);
  assert.equal(result.imageRequested, false);
  assert.equal(calls, 0);
  calls = 0;
  const blocked = await runCreativeProduction({
    brief: brief(),
    evidence: "night musk",
    businessName: "House",
    productName: "Night musk",
    tier: "standard",
    products: [await productOnWhite()],
    productDataUris: [],
    logo: await png(40, 40, "#fff"),
    accent: "#111111",
    directorMode: "brief",
    authorizedUsd: 0.01,
    retries: 1,
    scene: async () => {
      calls += 1;
      return png(1080, 1350, "#222222");
    },
  });
  assert.equal(blocked.status, "not_started");
  assert.equal(calls, 0);
});

test("provider failure, premium refusal, and draft labeling", async () => {
  const failed = await runCreativeProduction({
    brief: brief(),
    evidence: "night musk",
    businessName: "House",
    productName: "Night musk",
    tier: "standard",
    products: [await productOnWhite()],
    productDataUris: [],
    logo: await png(40, 40, "#fff"),
    accent: "#111",
    directorMode: "brief",
    authorizedUsd: 1,
    retries: 1,
    scene: async () => { throw new Error("provider down"); },
  });
  assert.equal(failed.status, "failed");
  assert.equal(failed.attempts, 0);
  const premium = selectImageProvider({ tier: "premium", aspect: "4:5", referenceCount: 0, exactProduct: false });
  assert.equal(premium.provider, null);
  assert.match(premium.reason, /FLUX Schnell was not substituted/);
  const draft = selectImageProvider({ tier: "draft", aspect: "4:5", referenceCount: 0, exactProduct: false });
  assert.equal(draft.provider.id, "fal-ai/flux/schnell");
  assert.equal(draft.request.labeled, "draft");
  const exactDraft = selectImageProvider({ tier: "draft", aspect: "4:5", referenceCount: 1, exactProduct: true });
  assert.equal(exactDraft.provider, null);
  const review = reviewCreative({
    spec: (await directCreative({ brief: brief(), evidence: "night musk", businessName: "H", productName: "Night musk", directorMode: "brief" })).spec,
    evidence: "night musk",
    width: 1080,
    height: 1350,
    productPixelsPreserved: false,
    logoPresent: true,
    providerId: "fal-ai/flux/schnell",
    tier: "premium",
  });
  assert.ok(review.hardFailures.length >= 2);
  assert.equal(review.aestheticScore, null);
  assert.equal(review.accepted, false);
});

test("cost envelope is an estimate and the legacy still call remains", () => {
  const quote = quoteCreativeEnvelope({ tier: "standard", format: "feed", exactProduct: true, referenceCount: 1, retries: 1 });
  assert.equal(quote.providerId, "fal-ai/flux/dev");
  assert.ok(quote.totalUsd > 0);
  assert.ok(quote.lines.every((line) => line.measured === false));
  const gemini = IMAGE_PROVIDERS.find((item) => item.id === "fal-ai/gemini-3.1-flash-image-preview/edit");
  assert.equal(gemini.publishedUsd.amount, 0.08);
  assert.equal(creativeEngineEnabled({}), false);
  const source = readFileSync(new URL("../src/lib/queries/creatives.ts", import.meta.url), "utf8");
  const guard = source.indexOf("if (wantsStill && (!alreadyHasStill || input.regenerateStill))");
  const stillCall = source.indexOf("falGenerateStill(prompt, campaign.customerId)");
  const videoCall = source.indexOf('falGenerateVideo(videoPrompt, campaign.customerId, campaign.id, { aspectRatio: "9:16" })');
  assert.ok(guard !== -1 && guard < stillCall && stillCall < videoCall);
  assert.match(source, /creativeEngineEnabled\(\)/);
});
