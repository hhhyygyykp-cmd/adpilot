import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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

const { applyServerCanvas, validateProductionSpec } = await import("../src/lib/creative/spec.ts");
const { directCreative } = await import("../src/lib/creative/director.ts");
const { sanitizeForDiagnostic } = await import("../src/lib/creative/diagnostic.ts");
const { ensureBundledFonts } = await import("../src/lib/media/fontconfig.ts");
const { renderText } = await import("../src/lib/media/compose-still.ts");
const { planBenchmark } = await import("../src/lib/creative/benchmark.ts");
const { SpendingLedger } = await import("../src/lib/creative/benchmark-ledger.ts");
const { runAuthorizedBenchmark } = await import("../src/lib/creative/benchmark-run.ts");

const evidence = "Hello Look Amber Oud glass bottle";

function validBody(overrides = {}) {
  return {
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
    typographyDirection: "Arabic right",
    logoPlacement: "None",
    headlinePlacement: "Bottom",
    ctaPlacement: "Bottom",
    format: "image",
    productPreservation: "exact",
    prohibitedChanges: ["label"],
    generationPrompt: "Empty commercial set. No product, no logo, no letters.",
    negativeConstraints: ["no text"],
    layout: [
      { role: "scene", x: 0, y: 0, width: 1080, height: 1350, align: "left" },
      { role: "product", x: 120, y: 200, width: 840, height: 648, align: "center" },
      { role: "headline", x: 72, y: 1070, width: 936, height: 100, align: "rtl" },
      { role: "cta", x: 72, y: 1180, width: 480, height: 72, align: "right" },
    ],
    acceptance: ["Correct canvas"],
    approach: "luxury editorial",
    headline: "Hello",
    supportingCopy: "",
    cta: "Look",
    caption: "",
    productAssetIds: [],
    logoAssetId: null,
    ...overrides,
  };
}

test("the server canvas replaces image and 4:5, and incomplete responses still fail", async () => {
  const coerced = applyServerCanvas({ format: "image", aspectRatio: "4:5", approach: "luxury editorial" }, "feed");
  assert.equal(coerced.format, "feed");
  assert.equal(coerced.approach, "luxury_editorial");
  assert.equal(applyServerCanvas({ format: "feed" }, "square").format, "square");
  const parsed = validateProductionSpec(applyServerCanvas(validBody(), "feed"), evidence);
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(parsed.spec.format, "feed");
  const incomplete = await directCreative({
    brief: { ...validBody(), aspectRatio: "4:5", format: "image", concept: "x", artDirection: "product photograph", environment: "set", composition: "product", language: "ar", productIds: [], audience: null, insight: null, sellingProposition: null, verifiedOffer: null, message: null, lighting: null, mood: null, palette: [], productAssetIds: [], brandAssetIds: [], supportingCopy: null, caption: null, channel: null, brandConstraints: [], prohibitedClaims: [] },
    evidence,
    businessName: "VELORIS PARFUM",
    productName: "Amber Oud",
    canvasFormat: "feed",
    model: async () => ({ format: "image", aspectRatio: "4:5" }),
  });
  assert.equal(incomplete.ok, false);
  assert.match(incomplete.error, /Creative director response was rejected/);
  assert.doesNotMatch(incomplete.error, /Format must be feed/);
  const accepted = await directCreative({
    brief: incomplete.ok ? brief : { ...validBody(), aspectRatio: "4:5", format: "image", concept: "The bottle stands alone", artDirection: "product photograph", environment: "A quiet set", composition: "product photograph", language: "en", productIds: [], audience: null, insight: null, sellingProposition: null, verifiedOffer: null, message: null, lighting: "Soft", mood: null, palette: [], productAssetIds: [], brandAssetIds: [], supportingCopy: null, caption: null, channel: null, brandConstraints: [], prohibitedClaims: [] },
    evidence,
    businessName: "VELORIS PARFUM",
    productName: "Amber Oud",
    canvasFormat: "feed",
    model: async () => validBody({ format: "image", approach: "luxury editorial" }),
  });
  assert.equal(accepted.ok, true);
  if (accepted.ok) assert.equal(accepted.spec.format, "feed");
  const sanitized = sanitizeForDiagnostic({ key: "sk-secretvalue12", image: "data:image/png;base64,AAAA" });
  assert.match(JSON.stringify(sanitized), /sk-redacted/);
  assert.match(JSON.stringify(sanitized), /data:image\/omitted/);
});

test("bundled fontconfig is available and Arabic text renders", async () => {
  ensureBundledFonts();
  const rendered = await renderText("حضور لا يُنسى", 400, 120, 48, "#ffffff", false);
  assert.ok(rendered && rendered.buffer.length > 100);
});

test("a finished advertisement is reused without another provider call", async () => {
  const subject = await sharp({ create: { width: 40, height: 80, channels: 3, background: "#884422" } }).png().toBuffer();
  const reference = await sharp({ create: { width: 120, height: 160, channels: 3, background: "#f7f7f7" } }).composite([{ input: subject, left: 40, top: 40 }]).png().toBuffer();
  const scene = await sharp({ create: { width: 64, height: 80, channels: 3, background: "#1b1b1b" } }).png().toBuffer();
  const files = { "perfume.png": reference, "serum.png": reference };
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
      audience: "Customers",
      verifiedFacts: ["glass bottle"],
      brandColors: { primary: "#171717", accent: "#C9A45C" },
      tier: "standard",
      brief: { objective: "Product awareness", productIds: [], audience: "Customers", insight: null, sellingProposition: null, verifiedOffer: null, message: null, concept: "The bottle stands alone", artDirection: "Product photograph", composition: "product photograph", lighting: "Soft", environment: "A quiet set", mood: null, palette: [], productAssetIds: [], brandAssetIds: [], headline: "Hello", supportingCopy: null, cta: "Look", caption: null, language: "en", format: "image", aspectRatio: "4:5", channel: "instagram", brandConstraints: [], prohibitedClaims: [] },
      referencePath: `${id}.png`,
      logoPath: null,
    })),
    files,
    authorized: true,
    openaiKeyPresent: true,
    falKeyPresent: true,
    maxUsd: 2,
    directorCeilingUsd: 0.02,
    reviewCeilingUsd: 0.02,
    retries: 0,
  });
  let falCalls = 0;
  const fetchImpl = async (url, init) => {
    const target = String(url);
    const body = init?.body ? JSON.parse(init.body) : null;
    const system = body?.messages?.[0]?.content ?? "";
    if (target.includes("/v1/responses")) return Response.json({ output_text: JSON.stringify({ reply: "حاضر.", intent: "single_ad" }), usage: { input_tokens: 10, output_tokens: 5 } });
    if (target.includes("/v1/chat/completions") && system.includes("review one advertisement")) {
      return Response.json({ choices: [{ message: { content: JSON.stringify({ artDirection: 8, composition: 8, lighting: 8, typography: 8, brand: 8, productPresentation: 8, effectiveness: 8, overall: 8, flaws: [] }) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
    }
    if (target.includes("/v1/chat/completions")) {
      return Response.json({ choices: [{ message: { content: JSON.stringify({ ...validBody(), format: "image", approach: "luxury editorial" }) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
    }
    if (target === "https://example.test/scene.png") return new Response(scene);
    throw new Error(target);
  };
  const falClient = { async subscribe() { falCalls += 1; return { data: { images: [{ url: "https://example.test/scene.png" }] } }; } };
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-resume-"));
  try {
    const first = await runAuthorizedBenchmark({ plan, files, retries: 0, apiKey: "test-key", ledger: new SpendingLedger(2), fetchImpl, falClient, outputDir: dir });
    assert.equal(first.comparison.stopped, null);
    const paid = falCalls;
    assert.ok(paid > 0);
    const second = await runAuthorizedBenchmark({ plan, files, retries: 0, apiKey: "test-key", ledger: new SpendingLedger(2), fetchImpl, falClient, outputDir: dir });
    assert.equal(falCalls, paid);
    assert.ok(second.comparison.images.every((image) => image.providerCalled === false));
    const manifest = JSON.parse(await readFile(path.join(dir, "perfume-legacy.jpg.manifest.json"), "utf8"));
    assert.equal(manifest.headline, "Hello");
    assert.equal(manifest.format, "feed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
