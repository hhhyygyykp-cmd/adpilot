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

const { directCreative } = await import("../src/lib/creative/director.ts");
const { createOpenAiDirector, DIRECTOR_ENDPOINT } = await import("../src/lib/creative/openai-director.ts");
const { separateProduct, addContactShadow } = await import("../src/lib/creative/cutout.ts");
const { runCreativeProduction } = await import("../src/lib/creative/pipeline.ts");
const { createOpenAiVisualReviewer } = await import("../src/lib/creative/visual-review.ts");
const { creativeDirectorMode } = await import("../src/lib/creative/flag.ts");

function brief(overrides = {}) {
  return {
    objective: "Introduce the bottle",
    productIds: ["p"],
    audience: "Dubai",
    insight: null,
    sellingProposition: null,
    verifiedOffer: null,
    message: null,
    concept: "The bottle stands alone",
    artDirection: "Product photograph, full bleed, soft side light",
    composition: "full bleed",
    lighting: "Soft side light",
    environment: "Dark quiet set",
    mood: "Still",
    palette: ["#111111"],
    productAssetIds: ["photo"],
    brandAssetIds: ["logo"],
    headline: "Night musk",
    supportingCopy: "",
    cta: "Visit",
    caption: "The bottle is the picture.",
    language: "en",
    format: "image",
    aspectRatio: "4:5",
    channel: "instagram",
    brandConstraints: [],
    prohibitedClaims: [],
    ...overrides,
  };
}

async function productOnWhite() {
  const subject = await sharp({ create: { width: 40, height: 80, channels: 3, background: "#884422" } }).png().toBuffer();
  return sharp({ create: { width: 120, height: 160, channels: 3, background: "#f7f7f7" } })
    .composite([{ input: subject, left: 40, top: 40 }]).png().toBuffer();
}

test("the production default does not pretend the brief compiler is the director", async () => {
  assert.equal(creativeDirectorMode({}), "model");
  const directed = await directCreative({
    brief: brief(),
    evidence: "night musk",
    businessName: "House",
    productName: "Night musk",
  });
  assert.equal(directed.ok, false);
  assert.match(directed.error, /brief compiler was not used/);
});

test("an invalid model response is rejected and not replaced", async () => {
  const directed = await directCreative({
    brief: brief(),
    evidence: "night musk",
    businessName: "House",
    productName: "Night musk",
    model: async () => ({ hello: "not a spec" }),
  });
  assert.equal(directed.ok, false);
  assert.match(directed.error, /Creative director response was rejected/);
});

test("the director request uses the verified chat completions shape and the product image", async () => {
  let seen;
  const director = createOpenAiDirector({
    apiKey: "test-key",
    model: "gpt-4o-mini",
    fetchImpl: async (url, init) => {
      seen = { url, body: JSON.parse(init.body) };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ concept: "From the model" }) } }] }), { status: 200 });
    },
  });
  const raw = await director("Return JSON", {
    businessName: "House",
    productName: "Night musk",
    brief: brief(),
    productDataUris: ["data:image/png;base64,AAAA"],
    logoDataUri: "data:image/png;base64,BBBB",
  });
  assert.equal(seen.url, DIRECTOR_ENDPOINT);
  assert.equal(seen.body.model, "gpt-4o-mini");
  assert.equal(seen.body.temperature, 0);
  assert.equal(seen.body.response_format.type, "json_schema");
  assert.deepEqual(seen.body.response_format.json_schema.schema.properties.format.enum, ["feed", "square", "story"]);
  assert.equal(seen.body.messages[1].content.filter((part) => part.type === "image_url").length, 2);
  assert.equal(raw.concept, "From the model");
  const missing = createOpenAiDirector({ apiKey: "  ", fetchImpl: async () => { throw new Error("should not fetch"); } });
  await assert.rejects(() => missing("x", {}), /brief compiler was not used/);
});

test("flat background removal keeps subject color and a noisy photo stays original", async () => {
  const separated = await separateProduct(await productOnWhite());
  assert.equal(separated.usable, true);
  assert.equal(separated.method, "uniform_background");
  const raw = await sharp(separated.image).raw().toBuffer({ resolveWithObject: true });
  const center = (Math.floor(raw.info.height / 2) * raw.info.width + Math.floor(raw.info.width / 2)) * 4;
  assert.equal(raw.data[center], 0x88);
  assert.equal(raw.data[center + 1], 0x44);
  assert.equal(raw.data[center + 2], 0x22);
  assert.ok(raw.data[3] === 0);
  const shadowed = await addContactShadow(separated.image);
  const after = await sharp(shadowed).raw().toBuffer({ resolveWithObject: true });
  const afterCenter = (Math.floor(after.info.height / 2) * after.info.width + Math.floor(after.info.width / 2)) * 4;
  assert.equal(after.data[afterCenter], 0x88);
  assert.equal(after.data[afterCenter + 1], 0x44);
  assert.equal(after.data[afterCenter + 2], 0x22);
  const blended = Buffer.alloc(80 * 80 * 4);
  for (let y = 0; y < 80; y += 1) {
    for (let x = 0; x < 80; x += 1) {
      const index = (y * 80 + x) * 4;
      blended[index] = 80 + x;
      blended[index + 1] = 90 + y;
      blended[index + 2] = 100;
      blended[index + 3] = 255;
    }
  }
  const kept = await separateProduct(await sharp(blended, { raw: { width: 80, height: 80, channels: 4 } }).png().toBuffer());
  assert.equal(kept.usable, false);
  assert.equal(kept.fidelityClaim, "unverified");
});

test("a bright scene is not finished with light text, and a visual score cannot hide that", async () => {
  let calls = 0;
  const result = await runCreativeProduction({
    brief: brief(),
    evidence: "night musk",
    businessName: "House",
    productName: "Night musk",
    tier: "standard",
    products: [await productOnWhite()],
    productDataUris: [],
    logo: await sharp({ create: { width: 40, height: 40, channels: 4, background: "#111111" } }).png().toBuffer(),
    accent: "#111111",
    directorMode: "brief",
    authorizedUsd: 1,
    retries: 1,
    scene: async () => {
      calls += 1;
      return sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#f4f1ea" } }).png().toBuffer();
    },
    visualReviewer: async () => ({ ran: true, score: 9, accepted: true, reasons: [], usage: { inputTokens: 1, outputTokens: 1 } }),
  });
  assert.equal(result.status, "review_required");
  assert.match(result.note, /not a finished professional advertisement/);
  assert.equal(calls, 2);
  const reviewer = createOpenAiVisualReviewer({
    apiKey: "test-key",
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ score: 9, reasons: ["The product color is wrong"] }) } }],
      usage: { prompt_tokens: 3, completion_tokens: 4 },
    }), { status: 200 }),
  });
  const aesthetic = await reviewer(Buffer.from("not-used"), brief());
  assert.equal(aesthetic.score, 9);
  assert.equal(aesthetic.accepted, false);
});

test("the labeled brief compiler is explicit and the benchmark stays closed", async () => {
  const directed = await directCreative({
    brief: brief(),
    evidence: "night musk",
    businessName: "House",
    productName: "Night musk",
    directorMode: "brief",
  });
  assert.equal(directed.ok, true);
  assert.equal(directed.source, "brief");
  assert.equal(creativeDirectorMode({ ADPILOT_CREATIVE_DIRECTOR: "brief" }), "brief");
});
