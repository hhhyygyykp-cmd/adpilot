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

const { planBenchmark, runControlledComparison } = await import("../src/lib/creative/benchmark.ts");
const { separateProduct } = await import("../src/lib/creative/cutout.ts");

function brief() {
  return {
    objective: "Show the bottle",
    productIds: ["p"],
    audience: "Dubai",
    insight: null,
    sellingProposition: null,
    verifiedOffer: null,
    message: null,
    concept: "The bottle stands alone",
    artDirection: "Product photograph",
    composition: "product",
    lighting: "Soft side light",
    environment: "Dark set",
    mood: null,
    palette: [],
    productAssetIds: ["reference"],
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
  };
}

function item(id = "perfume-en") {
  return {
    id,
    businessName: "Maison Noor",
    productName: "Night musk",
    language: "en",
    format: "feed",
    objective: "Show the bottle",
    headline: "Night musk",
    cta: "Visit",
    brief: brief(),
    referencePath: `${id}.png`,
  };
}

async function png() {
  return sharp({ create: { width: 40, height: 40, channels: 3, background: "#ffffff" } }).png().toBuffer();
}

function base(overrides = {}) {
  return {
    cases: [item()],
    files: {},
    authorized: false,
    openaiKeyPresent: false,
    falKeyPresent: false,
    maxUsd: 0.5,
    directorCeilingUsd: 0.02,
    reviewCeilingUsd: 0.02,
    retries: 1,
    ...overrides,
  };
}

test("validation fails before any provider call when the reference is missing or not an image", async () => {
  let calls = 0;
  const missing = planBenchmark(base());
  assert.equal(missing.valid, false);
  assert.match(missing.errors.join(" "), /reference file is missing/);
  const text = planBenchmark(base({ files: { "perfume-en.png": Buffer.from("hello") } }));
  assert.match(text.errors.join(" "), /not a jpeg/);
  const comparison = await runControlledComparison({
    plan: missing,
    files: {},
    produce: async () => { calls += 1; throw new Error("should not produce"); },
  });
  assert.equal(calls, 0);
  assert.equal(comparison.images.length, 0);
  assert.equal(comparison.measuredUsd, 0);
});

test("a valid plan still does not call providers without authorization", async () => {
  let calls = 0;
  const files = { "perfume-en.png": await png() };
  const plan = planBenchmark(base({ files, authorized: true, openaiKeyPresent: true, falKeyPresent: true }));
  assert.equal(plan.valid, true);
  const blocked = planBenchmark(base({ files }));
  assert.equal(blocked.valid, true);
  assert.equal(blocked.liveAllowed, false);
  const comparison = await runControlledComparison({
    plan: blocked,
    files,
    produce: async () => { calls += 1; throw new Error("should not produce"); },
  });
  assert.equal(calls, 0);
  assert.match(comparison.stopped, /ADPILOT_ALLOW_PAID_IMAGE/);
});

test("legacy and engine receive the same brief and stop at the budget", async () => {
  const seen = [];
  const first = item("perfume-en");
  const second = { ...item("restaurant"), id: "restaurant", headline: "Tonight's bass", referencePath: "restaurant.png" };
  const files = { "perfume-en.png": await png(), "restaurant.png": await png() };
  const plan = planBenchmark(base({
    cases: [first, second],
    files,
    authorized: true,
    openaiKeyPresent: true,
    falKeyPresent: true,
    maxUsd: 1.5,
    retries: 0,
    directorCeilingUsd: 0.01,
    reviewCeilingUsd: 0.01,
  }));
  assert.equal(plan.valid, true);
  const comparison = await runControlledComparison({
    plan,
    files,
    produce: async (item, pipeline, reference) => {
      seen.push({ id: item.id, pipeline, headline: item.headline, bytes: reference.length });
      return { id: item.id, pipeline, modelId: pipeline, width: 1080, height: 1350, milliseconds: 1, measuredUsd: 0.8, inputTokens: null, outputTokens: null, error: null };
    },
  });
  assert.deepEqual(seen.map((item) => item.headline), ["Night musk", "Night musk"]);
  assert.equal(seen[0].bytes, seen[1].bytes);
  assert.ok(comparison.stopped);
  assert.equal(comparison.images.length, 2);
});

test("an uneven background can keep a hard-edged subject without claiming exact fidelity", async () => {
  const width = 90;
  const height = 120;
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const inside = x > 30 && x < 60 && y > 25 && y < 95;
      const shade = 110 + Math.round((x / width) * 90);
      raw[index] = inside ? 50 : shade;
      raw[index + 1] = inside ? 40 : shade - 8;
      raw[index + 2] = inside ? 30 : shade - 16;
      raw[index + 3] = 255;
    }
  }
  const separated = await separateProduct(await sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer());
  assert.equal(separated.method, "edge_stopped");
  assert.equal(separated.fidelityClaim, "unverified");
  const pixels = await sharp(separated.image).raw().toBuffer({ resolveWithObject: true });
  const center = (Math.floor(pixels.info.height / 2) * pixels.info.width + Math.floor(pixels.info.width / 2)) * 4;
  assert.equal(pixels.data[center], 50);
  assert.equal(pixels.data[center + 1], 40);
  assert.equal(pixels.data[center + 2], 30);
});
