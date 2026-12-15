import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && !specifier.endsWith(".ts") && context.parentURL?.includes("/src/lib/agent/")) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

const { executeMarketingTool, knownFacts, MARKETING_INSTRUCTIONS, runMarketingTurn } = await import("../src/lib/agent/marketing-core.ts");
const { sanitizeLogText, safeProviderReason } = await import("../src/lib/agent/diagnostics.ts");
const { conversationDailyLimit, marketingRuntime, paidMediaAccess, selectMarketingModel } = await import("../src/lib/agent/runtime.ts");
const { parseResponsesBody } = await import("../src/lib/agent/responses-parse.ts");

function snapshot(overrides = {}) {
  return {
    customerId: "customer-1",
    businessId: "business-1",
    name: "North Gym",
    category: "gym",
    description: "Strength training",
    productsServices: "Memberships",
    targetCustomers: "Adults nearby",
    location: "Dubai",
    website: "",
    brandPersonality: "Direct",
    marketingGoals: "More memberships",
    brandColors: { accent: "#112233" },
    assets: [{ id: "logo-1", kind: "logo" }],
    products: [
      { id: "old", name: "Day pass", description: "One visit", createdAt: "2026-01-01T00:00:00.000Z" },
      { id: "new", name: "Evening class", description: "Weeknight session", createdAt: "2026-12-01T00:00:00.000Z" },
    ],
    campaigns: [],
    paidImageCount: 0,
    paidVideoCount: 0,
    imageLimit: 3,
    videoLimit: 2,
    paidGenerationApproved: true,
    draftFacts: { productName: null, offer: null, objective: null, audience: "Adults nearby", format: null },
    ...overrides,
  };
}

function memoryWrites() {
  const drafts = [];
  return {
    drafts,
    writes: {
      async createDraft(prompt) {
        const existing = drafts.find((item) => item.prompt === prompt);
        if (existing) return { id: existing.id, created: false };
        const id = `draft-${drafts.length + 1}`;
        drafts.push({ id, prompt });
        return { id, created: true };
      },
      async updateDraft(campaignId, patch) {
        const draft = drafts.find((item) => item.id === campaignId);
        if (!draft) return { ok: false, error: "Draft not found for this business." };
        Object.assign(draft, patch);
        return { ok: true };
      },
      async savePlan(campaignId, plan) {
        const draft = drafts.find((item) => item.id === campaignId);
        if (draft) draft.plan = plan;
      },
    },
  };
}

function strategies(title, extra = {}) {
  return [
    { title: `${title} proof`, hook: "See it", headline: title, supportingCopy: "", benefit: "Judge it", visualDirection: `${title} in the room`, cta: "Book a visit", format: "image" },
    { title: `${title} moment`, hook: "Your hour", headline: title, supportingCopy: "", benefit: "It fits the day", visualDirection: `${title} during a session`, cta: "Book a visit", format: "video" },
    { title: `${title} step`, hook: "One next step", headline: title, supportingCopy: "", benefit: "A clear action", visualDirection: `${title} with space for type`, cta: "Book a visit", format: "image", ...extra },
  ];
}

function model(handler) {
  return { complete: handler };
}

const runtime = { available: true, model: "gpt-4o-mini", transport: "openai-responses" };

test("model selection stays on the configured model and does not invent gpt-5.4-mini", () => {
  assert.equal(selectMarketingModel({}), "gpt-6-luna");
  assert.equal(selectMarketingModel({ OPENAI_MODEL: "gpt-4o-mini" }), "gpt-4o-mini");
  assert.equal(selectMarketingModel({ OPENAI_AGENT_MODEL: "gpt-4o-mini", OPENAI_MODEL: "other" }), "gpt-4o-mini");
  assert.equal(selectMarketingModel({ OPENAI_MODEL: "  " }), "gpt-6-luna");
  assert.equal(conversationDailyLimit({}), 40);
  assert.equal(conversationDailyLimit({ OPENAI_CONVERSATION_DAILY_LIMIT: "1000" }), 200);
  const blocked = marketingRuntime({});
  assert.equal(blocked.available, false);
  assert.equal(blocked.reason, "missing_api_key");
  const chat = marketingRuntime({ OPENAI_API_KEY: "present" });
  assert.equal(chat.available, true);
  assert.equal(chat.transport, "openai-responses");
  const media = paidMediaAccess(false);
  assert.equal(media.image, false);
  assert.equal(media.video, false);
  assert.equal(media.subscriptionEntitlement, null);
  assert.equal(paidMediaAccess(true).image, true);
});

test("provider logs never keep a secret", () => {
  assert.equal(sanitizeLogText("failed sk-live-secret-value"), "redacted");
  assert.equal(safeProviderReason(Object.assign(new Error("sk-live-secret"), { name: "TimeoutError" })), "timeout");
  assert.equal(JSON.stringify(safeProviderReason(new Error("customer snack"))).includes("snack"), false);
});

test("english and arabic replies are the model text, not a template", async () => {
  assert.match(MARKETING_INSTRUCTIONS, /Arabic dialects/);
  const english = await runMarketingTurn({
    runtime, model: model(async () => ({ outputText: JSON.stringify({ reply: "Evening class is the newest session.", question: null }) })),
    surface: "business", campaignId: null, language: "en", customerText: "What should we advertise?", history: [],
    snapshot: snapshot(), writes: memoryWrites().writes,
  });
  assert.equal(english.reply, "Evening class is the newest session.");
  assert.equal(/Show the work|hot off the press/i.test(english.reply), false);
  const arabic = await runMarketingTurn({
    runtime, model: model(async () => ({ outputText: JSON.stringify({ reply: "أحدث منتج هو الحصة المسائية.", question: null }) })),
    surface: "business", campaignId: null, language: "ar", customerText: "وش نعلن؟", history: [],
    snapshot: snapshot({ name: "نادي" }), writes: memoryWrites().writes,
  });
  assert.match(arabic.reply, /الحصة المسائية/);
});

test("newest product is retrieved before the model speaks", async () => {
  let sawNewestFirst = false;
  await runMarketingTurn({
    runtime,
    model: model(async (request) => {
      const content = JSON.stringify(request.input);
      const recent = content.indexOf("Evening class");
      const older = content.indexOf("Day pass");
      sawNewestFirst = recent !== -1 && older !== -1 && recent < older;
      return { outputText: JSON.stringify({ reply: "Use Evening class.", question: null }) };
    }),
    surface: "business", campaignId: null, language: "en", customerText: "Promote the newest class", history: [],
    snapshot: snapshot(), writes: memoryWrites().writes,
  });
  assert.equal(sawNewestFirst, true);
});

test("business chat can open a campaign draft without buying media", async () => {
  const store = memoryWrites();
  const result = await runMarketingTurn({
    runtime,
    model: model(async () => ({
      toolCalls: [{ callId: "1", name: "create_campaign_draft", arguments: JSON.stringify({ prompt: "Promote Evening class" }) }],
    })),
    surface: "business", campaignId: null, language: "en", customerText: "Promote Evening class", history: [],
    snapshot: snapshot(), writes: store.writes,
  });
  assert.equal(store.drafts.length, 1);
  assert.equal(result.campaignId, "draft-1");
  const again = await executeMarketingTool("create_campaign_draft", { prompt: "Promote Evening class" }, {
    surface: "business", campaignId: null, language: "en", customerText: "Promote Evening class", snapshot: snapshot(), writes: store.writes,
    memory: { brief: null, strategies: null, calendar: null, recommendedIndex: 0 },
  });
  assert.equal(again.data.created, false);
  assert.equal(again.data.generatesMedia, false);
});

test("the second turn still sees the first customer sentence", async () => {
  let sawPrevious = false;
  await runMarketingTurn({
    runtime,
    model: model(async (request) => {
      sawPrevious = JSON.stringify(request.input).includes("Evening class");
      return { outputText: JSON.stringify({ reply: "Still Evening class.", question: null }) };
    }),
    surface: "campaign", campaignId: "draft-1", language: "en", customerText: "Make the headline shorter",
    history: [{ role: "customer", text: "Promote Evening class" }, { role: "agent", text: "I read the saved records." }],
    snapshot: snapshot(), writes: memoryWrites().writes,
  });
  assert.equal(sawPrevious, true);
});

test("a follow-up is kept only when it changes the ad", async () => {
  const asking = await runMarketingTurn({
    runtime,
    model: model(async () => ({ outputText: JSON.stringify({ reply: "One detail is missing.", question: { about: "offer", text: "Is there a real price?" } }) })),
    surface: "business", campaignId: null, language: "en", customerText: "Advertise the gym", history: [],
    snapshot: snapshot(), writes: memoryWrites().writes,
  });
  assert.equal(asking.question.about, "offer");
  const known = knownFacts(snapshot({ draftFacts: { productName: "Evening class", offer: "AED 200", objective: "More memberships", audience: "Adults nearby", format: "image" } }));
  assert.equal(known.offer, true);
  const repeated = await runMarketingTurn({
    runtime,
    model: model(async () => ({ outputText: JSON.stringify({ reply: "The price is already AED 200.", question: { about: "offer", text: "What is the price?" } }) })),
    surface: "business", campaignId: null, language: "en", customerText: "Use the saved price", history: [],
    snapshot: snapshot({ draftFacts: { productName: "Evening class", offer: "AED 200", objective: "More memberships", audience: "Adults nearby", format: "image" } }),
    writes: memoryWrites().writes,
  });
  assert.equal(repeated.question, null);
  assert.match(repeated.reply, /AED 200/);
});

test("tools reject another tenant and unknown products", async () => {
  const ctx = {
    surface: "business", campaignId: null, language: "en", customerText: "Evening class", snapshot: snapshot(), writes: memoryWrites().writes,
    memory: { brief: null, strategies: null, calendar: null, recommendedIndex: 0 },
  };
  const foreign = await executeMarketingTool("get_product_details", { businessId: "business-2", productId: "new" }, ctx);
  assert.equal(foreign.ok, false);
  const missing = await executeMarketingTool("get_product_details", { productId: "missing" }, ctx);
  assert.equal(missing.ok, false);
  const own = await executeMarketingTool("get_product_details", { productId: "new" }, ctx);
  assert.equal(own.data.name, "Evening class");
});

test("provider failure does not invent a strategy", async () => {
  const result = await runMarketingTurn({
    runtime,
    model: model(async () => { throw Object.assign(new Error("sk-live-secret"), { name: "TimeoutError" }); }),
    surface: "business", campaignId: null, language: "en", customerText: "Plan a month", history: [],
    snapshot: snapshot(), writes: memoryWrites().writes,
  });
  assert.equal(result.mode, "degraded");
  assert.equal(result.reason, "timeout");
  assert.equal(result.strategies, null);
  assert.equal(/hot off the press|Show the work|sk-live/i.test(result.reply), false);
});

test("quota blocks extra paid slots and a calendar does not spend", async () => {
  const ctx = {
    surface: "campaign", campaignId: "draft-1", language: "en", customerText: "Plan December",
    snapshot: snapshot({ paidImageCount: 3, paidVideoCount: 2 }), writes: memoryWrites().writes,
    memory: { brief: null, strategies: strategies("Gym"), calendar: null, recommendedIndex: 0 },
  };
  const quota = await executeMarketingTool("get_remaining_quota", {}, ctx);
  assert.equal(quota.data.subscriptionQuota, null);
  assert.equal(quota.data.image.remaining, 0);
  assert.equal(quota.data.video.remaining, 0);
  const paid = await executeMarketingTool("generate_image_ad", { approved: true }, ctx);
  assert.equal(paid.ok, false);
  const calendar = await executeMarketingTool("generate_content_calendar", {
    strategyTitle: "Gym proof",
    durationDays: 30,
    frequency: "every day",
    entries: Array.from({ length: 30 }, (_, index) => ({
      date: `2026-12-${String(index + 1).padStart(2, "0")}`,
      products: ["Evening class"],
      objective: "More memberships",
      format: "image",
      concept: "Gym proof",
      copyDirection: "Name the class",
      visualDirection: "Evening class in the gym",
      requiredAssets: ["logo-1"],
    })),
  }, ctx);
  assert.equal(calendar.ok, true);
  assert.equal(calendar.data.calendar.proposedImageCount, 30);
  assert.equal(calendar.data.calendar.purchasedEntitlement, null);
  assert.equal(calendar.data.calendar.generationQuota.limitsPlanning, false);
  assert.equal(calendar.data.paidMediaPurchased, false);
  const open = { ...ctx, snapshot: snapshot({ paidImageCount: 0, paidVideoCount: 0 }) };
  const planned = await executeMarketingTool("generate_content_calendar", {
    strategyTitle: "Gym proof",
    durationDays: 14,
    frequency: "once a week",
    entries: [{ date: "2026-12-16", products: ["Evening class"], objective: "More memberships", format: "image", concept: "Gym proof", copyDirection: "Name the class", visualDirection: "Evening class in the gym", requiredAssets: ["logo-1"] }],
  }, open);
  assert.equal(planned.ok, true);
  assert.equal(planned.data.paidMediaPurchased, false);
  assert.equal(planned.data.calendar.generatesMedia, false);
  assert.equal(planned.data.calendar.entries[0].approvalStatus, "draft");
  const after = await executeMarketingTool("get_remaining_quota", {}, open);
  assert.equal(after.data.image.remaining, 3);
});

test("missing product info can be asked, and an unverified offer is rejected", async () => {
  const empty = snapshot({ products: [], productsServices: "", draftFacts: { productName: null, offer: null, objective: null, audience: null, format: null }, targetCustomers: "" });
  const asked = await runMarketingTurn({
    runtime,
    model: model(async () => ({ outputText: JSON.stringify({ reply: "Which service?", question: { about: "product", text: "Which service should the ad show?" } }) })),
    surface: "business", campaignId: null, language: "en", customerText: "I need an ad", history: [],
    snapshot: empty, writes: memoryWrites().writes,
  });
  assert.equal(asked.question.about, "product");
  const ctx = {
    surface: "business", campaignId: null, language: "en", customerText: "Advertise the gym", snapshot: snapshot(), writes: memoryWrites().writes,
    memory: { brief: null, strategies: null, calendar: null, recommendedIndex: 0 },
  };
  const rejected = await executeMarketingTool("generate_marketing_strategy", { strategies: strategies("Gym", { supportingCopy: "50% off this week" }), recommendedIndex: 0 }, ctx);
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /50%/);
  const subscription = await executeMarketingTool("get_subscription_details", {}, ctx);
  assert.equal(subscription.data.exists, false);
});

test("strategies differ by business and are not the old food template", async () => {
  async function plan(category, name) {
    return runMarketingTurn({
      runtime,
      model: model(async (request) => {
        const data = JSON.stringify(request.input);
        const label = data.includes("perfume") ? "Perfume" : data.includes("restaurant") ? "Restaurant" : data.includes("real estate") ? "Property" : data.includes("clinic") ? "Clinic" : data.includes("retail") ? "Retail" : "Gym";
        return {
          toolCalls: [{ callId: "s", name: "generate_marketing_strategy", arguments: JSON.stringify({ strategies: strategies(label), recommendedIndex: 0 }) }],
        };
      }),
      surface: "business", campaignId: null, language: "en", customerText: `Plan ads for ${name}`, history: [],
      snapshot: snapshot({ category, name, productsServices: name, products: [{ id: "p", name, description: name, createdAt: "2026-12-01T00:00:00.000Z" }] }),
      writes: memoryWrites().writes,
    });
  }
  const rows = await Promise.all([
    plan("perfume", "Night oud"),
    plan("restaurant", "Lunch plate"),
    plan("gym", "Evening class"),
    plan("retail", "Linen shirt"),
    plan("real estate", "Marina apartment"),
    plan("clinic", "Dental cleaning"),
  ]);
  const titles = rows.map((item) => item.strategies[0].title);
  assert.equal(new Set(titles).size, titles.length);
  for (const item of rows) {
    assert.equal(/hot off the press|When lunch has to be/i.test(JSON.stringify(item.strategies)), false);
    assert.equal(item.concepts.concepts.length, 3);
  }
});

test("one strategy is enough for a single ad, and a broken model reply is not replaced", async () => {
  const one = strategies("Gym").slice(0, 1);
  const ctx = {
    surface: "business", campaignId: null, language: "en", customerText: "One ad for the gym", snapshot: snapshot(), writes: memoryWrites().writes,
    memory: { brief: null, strategies: null, calendar: null, recommendedIndex: 0 },
  };
  const saved = await executeMarketingTool("generate_marketing_strategy", { strategies: one, recommendedIndex: 0 }, ctx);
  assert.equal(saved.ok, true);
  assert.equal(saved.data.strategies.length, 1);
  const broken = await runMarketingTurn({
    runtime, model: model(async () => ({ outputText: "Sure {not json" })),
    surface: "business", campaignId: null, language: "en", customerText: "What do you think?", history: [],
    snapshot: snapshot(), writes: memoryWrites().writes,
  });
  assert.equal(broken.mode, "model");
  assert.equal(broken.strategies, null);
  assert.match(broken.reply, /not json/);
  const parsed = parseResponsesBody({
    output_text: "",
    output: [
      { type: "function_call", name: "get_business_profile", arguments: "{" },
      { type: "function_call", name: "get_recent_products", call_id: "call-1", arguments: "{\"query\":\"class\"}" },
      { type: "message", content: [{ text: "Evening class." }] },
    ],
    usage: { input_tokens: 12, output_tokens: 4 },
  });
  assert.equal(parsed.droppedCalls, 1);
  assert.equal(parsed.toolCalls.length, 1);
  assert.equal(parsed.toolCalls[0].arguments, "{\"query\":\"class\"}");
  assert.equal(parsed.usage.inputTokens, 12);
  assert.match(parsed.outputText, /Evening class/);
});

test("a blocked runtime does not invent strategies", async () => {
  const result = await runMarketingTurn({
    runtime: { available: false, model: "gpt-4o-mini", reason: "paid_generation_not_approved" },
    model: model(async () => { throw new Error("should not be called"); }),
    surface: "business", campaignId: null, language: "en", customerText: "Plan three ads", history: [],
    snapshot: snapshot({ paidGenerationApproved: false }), writes: memoryWrites().writes,
  });
  assert.equal(result.mode, "degraded");
  assert.equal(result.strategies, null);
  assert.match(result.reply, /not approved/);
});

const { campaignId: fixtureCampaign, productId, photoId, prompt: arabicPrompt, snapshot: serumSnapshot, history: serumHistory } =
  await import("./fixtures/marketing-velora.mjs");
const { readFileSync } = await import("node:fs");
const failedLive = JSON.parse(readFileSync(new URL("./fixtures/marketing-arabic-failed-result.json", import.meta.url), "utf8"));

const arabicBrief = {
  products: ["سيروم راديانس"], objective: "", audience: "", concept: "تفاصيل العبوة في ضوء الصباح",
  artDirection: "تصوير العبوة الأصلية على حجر فاتح مع مساحة للنص",
  composition: "العبوة في الثلث الأيسر مع مساحة هادئة للعنوان يميناً", lighting: "ضوء نافذة جانبي وناعم",
  environment: "استوديو صغير بخلفية بيج", headline: "لحظة لراديانس", supportingCopy: "",
  callToAction: "اكتشف سيروم راديانس", caption: "تعرّف على سيروم راديانس من فيلورا في عبوة زجاجية بسعة ٣٠ مل.",
  format: "image", aspectRatio: "4:5", channel: "Instagram",
};

function response(overrides = {}) {
  return {
    reply: "الفكرة تبرز تفاصيل عبوة السيروم الأصلية بإضاءة هادئة، مع دعوة للتعرّف على المنتج.",
    intent: "single_ad", question: null, action: "none", recurrence: null, brief: arabicBrief,
    strategies: [{ title: "تفاصيل العبوة", visualDirection: "إضاءة ناعمة حول العبوة", format: "image", callToAction: "اكتشف راديانس" }],
    ...overrides,
  };
}

async function structuredTurn(envelope, options = {}) {
  let calls = 0;
  const run = await runMarketingTurn({
    runtime,
    model: { structured: true, async complete(request) {
      calls += 1;
      assert.deepEqual(request.tools, []);
      assert.equal(request.responseSchema.properties.reply.type, "string");
      assert.ok(request.responseSchema.properties.brief.anyOf[0].required.includes("cta"));
      if (options.inspect) options.inspect(request);
      return { outputText: JSON.stringify(envelope) };
    } },
    surface: "campaign", campaignId: fixtureCampaign, language: "ar", customerText: arabicPrompt,
    history: serumHistory, snapshot: serumSnapshot, writes: memoryWrites().writes, ...options.input,
  });
  assert.equal(calls, 1);
  return run;
}

test("the actual failed Arabic tool output is replayed locally without a JSON reply or a ready brief", async () => {
  let calls = 0;
  const store = memoryWrites();
  const replay = await runMarketingTurn({
    runtime, surface: "campaign", campaignId: fixtureCampaign, language: "ar", customerText: arabicPrompt,
    history: serumHistory, snapshot: serumSnapshot, writes: store.writes,
    model: model(async () => {
      if (++calls === 1) return {
        toolCalls: [{ callId: "live-replay", name: "generate_creative_brief",
          arguments: JSON.stringify({ brief: { ...failedLive.brief, callToAction: JSON.parse(failedLive.reply).reply.callToAction } }) }],
      };
      return { outputText: failedLive.reply };
    }),
  });
  assert.equal(calls, 2);
  assert.equal(replay.mode, "degraded");
  assert.equal(replay.brief, null);
  assert.equal(replay.concepts.concepts.length, 0);
  assert.match(replay.reply, /^ما اكتمل/);
  assert.doesNotMatch(replay.reply, /composition|headline|تحسين|\{/);
  assert.equal(store.drafts.length, 0);
});

test("one Arabic ad resolves objective, audience, canonical CTA and the owned catalog photograph", async () => {
  const run = await structuredTurn(response({ strategies: [...response().strategies, ...response().strategies] }), {
    inspect(request) {
      const input = JSON.stringify(request.input);
      assert.match(input, /سيروم راديانس/);
      assert.match(input, /"photo\\":true/);
      assert.doesNotMatch(input, /fixture-velora-radiance-photo|fixture-customer|خصم 20%/);
    },
  });
  assert.equal(run.mode, "model");
  assert.equal(run.question, null);
  assert.equal(run.strategies.length, 1);
  assert.equal(run.brief.verification, "catalog_context");
  assert.equal(run.brief.cta, arabicBrief.callToAction);
  assert.equal(run.brief.objective, serumSnapshot.draftFacts.objective);
  assert.equal(run.brief.audience, serumSnapshot.draftFacts.audience);
  assert.deepEqual(run.brief.productIds, [productId]);
  assert.deepEqual(run.brief.productAssetIds, [photoId]);
  assert.equal(run.brief.language, "ar");
  assert.equal(run.brief.format, "image");
  assert.equal(run.brief.aspectRatio, "4:5");
  assert.equal(run.brief.channel, "instagram");
  assert.equal(run.brief.verifiedOffer, null);
});

test("recoverable JSON in a typed reply is replaced by safe customer-facing copy locally", async () => {
  const run = await structuredTurn(response({ reply: JSON.stringify({ composition: "raw internal fields" }) }));
  assert.equal(run.mode, "model");
  assert.match(run.reply, /تفاصيل العبوة/);
  assert.doesNotMatch(run.reply, /\{|composition|raw internal fields/);
});

test("a missing creative concept or unverified Arabic efficacy claims block the brief", async () => {
  for (const brief of [
    { ...arabicBrief, concept: "" },
    { ...arabicBrief, caption: failedLive.brief.caption },
    { ...arabicBrief, headline: "تألق ببشرتك مع سيروم راديانس" },
  ]) {
    const run = await structuredTurn(response({ brief }));
    assert.equal(run.mode, "degraded");
    assert.equal(run.brief, null);
    assert.equal(run.strategies, null);
  }
});

test("a no-discount instruction overrides a saved deal and rejects promotional copy", async () => {
  const savedOffer = { ...serumSnapshot, approvedOffer: "20% off" };
  const accepted = await structuredTurn(response(), { input: { snapshot: savedOffer } });
  assert.equal(accepted.brief.verifiedOffer, null);
  const denied = await structuredTurn(response({ brief: { ...arabicBrief, caption: "اكتشف السيروم مع خصم ٢٠٪." } }), { input: { snapshot: savedOffer } });
  assert.equal(denied.reason, "unsupported_claim");
});

test("a foreign or mismatched photograph prompts clarification and never becomes a creative input", async () => {
  const absent = await structuredTurn(response(), { input: { snapshot: {
    ...serumSnapshot, assets: serumSnapshot.assets.filter((asset) => asset.id !== photoId),
  } } });
  assert.equal(absent.question.about, "assets");
  assert.equal(absent.brief, null);
  const conflict = await structuredTurn(response(), { input: { snapshot: { ...serumSnapshot, selectedPhotoAssetId: "fixture-other-photo" } } });
  assert.equal(conflict.reason, "photo_conflict");
  assert.equal(conflict.brief, null);
});

const englishProducts = [
  { id: "moss", name: "Moss Notebook", description: "Paper notebook", verifiedFacts: ["80 pages"], photoAssetId: "moss-photo", createdAt: "2026-11-01" },
  { id: "reed", name: "Reed Pen", description: "Pen", verifiedFacts: ["black ink"], photoAssetId: "reed-photo", createdAt: "2026-11-02" },
];
const englishContext = snapshot({
  products: englishProducts, assets: englishProducts.map((p) => ({ id: p.photoAssetId, kind: "product_photo" })),
  draftFacts: { productName: null, offer: null, objective: "Awareness", audience: "Stationery shoppers", format: null },
});
const englishPlan = response({
  intent: "campaign",
  reply: "Show both items on a writing desk and invite shoppers to explore the collection.",
  strategies: [{ title: "Desk details", headline: "On your desk", cta: "Explore the collection", visualDirection: "A close-up of the writing desk", format: "image" }],
  brief: {
    products: ["Moss Notebook", "Reed Pen"], concept: "Desk details", artDirection: "A close-up of the writing desk",
    composition: "Objects lie on the diagonal", lighting: "Soft daylight", headline: "On your desk",
    cta: "Explore the collection", caption: "Meet the Moss Notebook and the Reed Pen.", format: "image", aspectRatio: "4:5", channel: "instagram",
  },
});

test("the English campaign resolves multiple named products and retains their individual owned references", async () => {
  const result = await structuredTurn(englishPlan, { input: {
    snapshot: englishContext, history: [], customerText: "Prepare an Instagram image campaign for Moss Notebook and Reed Pen.", language: "en",
  } });
  assert.equal(result.reply, englishPlan.reply);
  assert.deepEqual(result.brief.productIds, ["reed", "moss"]);
  assert.deepEqual(result.brief.productAssetIds, ["reed-photo", "moss-photo"]);
});

test("an ambiguous product question is asked once and an already-known audience question is dropped", async () => {
  const ambiguous = await structuredTurn(englishPlan, { input: {
    snapshot: englishContext, customerText: "Make one image ad for my product.", history: [], language: "en",
  } });
  assert.equal(ambiguous.question.about, "product");
  assert.equal(ambiguous.reply, ambiguous.question.text);
  const known = await structuredTurn(response({ question: { about: "audience", text: "من الجمهور؟" } }));
  assert.equal(known.question, null);
  assert.equal(known.brief.verification, "catalog_context");
});

test("a daily recurring request creates dated draft entries without purchasing media", async () => {
  const result = await structuredTurn({ ...englishPlan, intent: "subscription_series", recurrence: { days: 2, frequency: "daily", startDate: "2026-12-11" } }, { input: {
    snapshot: englishContext, history: [], customerText: "Plan daily Instagram images for Moss Notebook and Reed Pen for 7 days starting 2026-12-12.", language: "en",
  } });
  assert.equal(result.calendar.entries.length, 7);
  assert.equal(result.calendar.entries[0].date, "2026-12-12");
  assert.deepEqual(result.calendar.entries[0].requiredAssets, ["reed-photo"]);
  assert.deepEqual(result.calendar.entries[1].requiredAssets, ["moss-photo"]);
  assert.equal(result.calendar.generatesMedia, false);
  assert.equal(result.calendar.consumedGeneration.image, 0);
});

test("mixed-language requests keep the requested channel and answer in the customer’s language", async () => {
  const run = await structuredTurn(response({
    brief: { ...arabicBrief, channel: "facebook", aspectRatio: "1:1" },
  }), { input: { customerText: "بدي إعلان صورة واحد لسيروم راديانس على Instagram 4:5، بدون خصومات." } });
  assert.match(run.reply, /\p{Script=Arabic}/u);
  assert.equal(run.brief.channel, "instagram");
  assert.equal(run.brief.aspectRatio, "4:5");
  assert.equal(run.brief.verifiedOffer, null);
});

test("a model cannot switch the advertised catalog product in the brief or copy", async () => {
  const wrong = "غسول فيلورا اللطيف";
  for (const brief of [{ ...arabicBrief, products: [wrong] }, { ...arabicBrief, headline: "اكتشف " + wrong }]) {
    const run = await structuredTurn(response({ brief }));
    assert.equal(run.reason, "product_mismatch");
    assert.equal(run.brief, null);
  }
});
