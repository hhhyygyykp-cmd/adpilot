import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL?.includes("/src/lib/")) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

const { runMarketingTurn } = await import("../src/lib/agent/marketing-core.ts");

const runtime = { available: true, model: "gpt-6-luna", transport: "openai-responses" };

function workspace(overrides = {}) {
  return {
    customerId: "customer", businessId: "business", name: "North Cafe", category: "Cafe",
    description: "A neighborhood cafe", productsServices: "coffee and lunch", targetCustomers: "Nearby offices",
    location: "Dubai", website: "", brandPersonality: "Warm", marketingGoals: "More weekday visits",
    brandColors: {}, assets: [], products: [], campaigns: [], paidImageCount: 0, paidVideoCount: 0,
    imageLimit: 3, videoLimit: 1, paidGenerationApproved: true,
    draftFacts: { productName: null, audience: null, objective: null, offer: null, format: null },
    ...overrides,
  };
}

function memory() {
  return { plans: [], async createDraft() { return { id: "campaign-1", created: true }; }, async updateDraft() { return { ok: true }; }, async savePlan(id, plan) { this.plans.push({ id, plan }); return true; } };
}

function model(steps) {
  const seen = [];
  return {
    structured: true,
    seen,
    async complete({ input }) {
      const step = steps[Math.min(seen.length, steps.length - 1)];
      seen.push(input);
      return { outputText: JSON.stringify(step), toolCalls: [] };
    },
  };
}

function brief(subject, extra = {}) {
  return {
    subject: { name: subject, kind: extra.kind ?? "service", sourceName: null },
    products: [], objective: extra.objective ?? "Bring in new customers", audience: extra.audience ?? "People nearby",
    concept: extra.concept ?? "A clear invitation", artDirection: "Natural daylight and one strong subject",
    composition: "Subject left, open space for the headline", lighting: "Soft daylight", environment: extra.environment ?? "The real location",
    headline: extra.headline ?? subject, supportingCopy: extra.supportingCopy ?? "Visit this week.",
    cta: "Send Message", caption: extra.caption ?? `Ask about ${subject}.`,
    format: "image", aspectRatio: "4:5", channel: "instagram", destinationUrl: null, productIds: [], productAssetIds: [],
    insight: null, insightBasis: null, sellingProposition: null, message: null, mood: null, palette: [],
  };
}

function empty(step) {
  return { reply: "", intent: "conversation", question: null, strategies: [], brief: null, adEdit: null, preferences: null, calendar: null, revision: "none", action: "none", ...step };
}

async function turn(text, snapshot, luna, writes, history = []) {
  return runMarketingTurn({
    runtime, surface: "business", campaignId: snapshot.activeCampaign?.id ?? null, language: "en",
    customerText: text, history, snapshot, writes, requireLiveReply: true, model: luna,
    readCampaignState: async (id) => snapshot.activeCampaign ? {
      ...snapshot.activeCampaign, id, revision: "2026-12-14T10:00:00Z",
      quoteUsd: snapshot.activeCampaign.imageQuoteUsd,
      illustrative: Boolean(snapshot.activeCampaign.illustrativeImage),
      stage: writes.plans.at(-1)?.plan.preferences?.pendingVisualRevision ? "approve_quote" : snapshot.activeCampaign.stage,
      pendingVisualRevision: Boolean(writes.plans.at(-1)?.plan.preferences?.pendingVisualRevision),
    } : null,
    renderCopy: async () => Boolean(writes.plans.at(-1)?.plan.textOverlay),
  });
}

test("an incomplete cafe request is inspected and answered with one useful question", async () => {
  const luna = model([
    empty({ status: "working", tool: "inspect_workspace", intent: "advice" }),
    empty({ status: "question", intent: "clarification", reply: "What should the first ad feature: the lunch menu, the coffee, or the space?", question: { about: "product", text: "What should the first ad feature?" } }),
  ]);
  const writes = memory();
  const result = await turn("I want to promote my cafe.", workspace(), luna, writes);
  assert.equal(luna.seen.length, 2);
  assert.equal(writes.plans.length, 0);
  assert.equal(result.brief, null);
  assert.match(result.reply, /lunch menu/);
  assert.equal(result.toolsUsed.includes("inspect_workspace"), true);
});

test("a delegated apartment request saves one brief and keeps the consultant's reply", async () => {
  const ad = brief("JLT apartment", { kind: "real_estate", audience: "Families", objective: "Find a buyer", headline: "A two-bedroom home in JLT", caption: "Message for a viewing.", environment: "A bright apartment interior" });
  const luna = model([
    empty({ status: "working", tool: "save_brief", intent: "create_ad", brief: ad, reply: "I'll prepare it." }),
    empty({ status: "complete", intent: "create_ad", reply: "I'd lead with the space rather than the price. The brief is ready for you to review.", action: "show_campaign" }),
  ]);
  const writes = memory();
  const result = await turn("You decide and prepare an ad for my two-bedroom apartment in JLT for families.", workspace({ name: "Private seller", category: "Real estate", marketingGoals: "Sell the apartment" }), luna, writes);
  assert.equal(writes.plans.length, 1);
  assert.equal(writes.plans[0].plan.brief.subject.name, "JLT apartment");
  assert.match(result.reply, /space rather than the price/);
  assert.equal(result.showCampaign, true);
  assert.doesNotMatch(result.reply, /Your finished ad is in the card below/);
});

test("a gym campaign keeps its confirmed offer and revises the same brief", async () => {
  const original = brief("Annual membership", { kind: "service", headline: "Join the annual plan", caption: "Message the gym." });
  const revised = brief("Morning classes", { kind: "service", objective: "Fill the morning classes", headline: "Start with the morning classes", caption: "Message the gym about mornings." });
  const luna = model([
    empty({ status: "working", tool: "save_brief", intent: "revise_ad", brief: revised }),
    empty({ status: "complete", intent: "revise_ad", reply: "The morning classes are a stronger offer than the annual plan. I updated the same brief." }),
  ]);
  const writes = memory();
  const result = await turn("Actually, advertise the morning classes instead. The goal is to fill the morning classes for people nearby.", workspace({
    name: "Harbor Gym", category: "Fitness", previousBrief: original, campaignPreferences: { productIds: [], productAssetIds: [], productName: "Annual membership" },
  }), luna, writes);
  assert.equal(writes.plans[0].id, "campaign-1");
  assert.equal(result.brief.headline, "Start with the morning classes");
  assert.match(result.reply, /morning classes/);
});

test("another vehicle angle prepares a quote and does not claim a new photograph", async () => {
  const luna = model([
    empty({ status: "working", tool: "request_visual_revision", intent: "revise_ad", revision: "new_image" }),
    empty({ status: "approval", intent: "revise_ad", reply: "The saved photo stays as it is. Another angle needs the quote approved first, and without your photo of that side it would be illustrative.", action: "show_campaign" }),
  ]);
  const writes = memory();
  const result = await turn("I need it from each side.", workspace({
    activeCampaign: { id: "bmw", stage: "ready", blocker: null, headline: "BMW 318i", subject: "BMW 318i", imageQuoteUsd: 0.25, illustrativeImage: true, photoAttached: false, lastGenerationFailed: false, savedImage: true, pendingVisualRevision: false },
    previousBrief: brief("BMW 318i", { kind: "vehicle", audience: "Local drivers", objective: "Find a buyer", headline: "BMW 318i", caption: "Message the owner." }),
  }), luna, writes, [{ role: "agent", text: "Do you want multiple angles in one ad or separate ads?" }]);
  assert.equal(result.revision, "new_image");
  assert.equal(writes.plans.at(-1).plan.preferences.pendingVisualRevision, true);
  assert.equal(writes.plans.at(-1).plan.brief, null);
  assert.match(result.reply, /quote approved/);
  assert.doesNotMatch(result.reply, /new image is ready|Your finished ad is in the card below/);
});

test("an ambiguous yes does not choose either option or save a revision", async () => {
  const luna = model([
    empty({ status: "question", intent: "clarification", reply: "Do you want the angles in one ad, or a separate ad for each side?", question: { about: "format", text: "Which arrangement do you want?" } }),
  ]);
  const writes = memory();
  const result = await turn("Yes.", workspace({
    activeCampaign: { id: "bmw", stage: "ready", savedImage: true, imageQuoteUsd: 0.25, illustrativeImage: true, photoAttached: false },
    pendingQuestion: { about: "format", text: "Do you want multiple angles in one ad or separate ads?" },
  }), luna, writes);
  assert.equal(writes.plans.length, 0);
  assert.equal(result.brief, null);
  assert.match(result.reply, /one ad, or a separate ad/);
});

test("a copy revision reuses the saved image and does not buy another one", async () => {
  const updated = brief("BMW 318i", { kind: "vehicle", audience: "Local drivers", objective: "Find a buyer", headline: "Drive the 318i", caption: "Message the owner." });
  const luna = model([
    empty({ status: "working", tool: "revise_copy", intent: "revise_ad", revision: "text", brief: updated }),
    empty({ status: "complete", intent: "revise_ad", reply: "I put the shorter headline on the saved image. There is no new charge." }),
  ]);
  const writes = memory();
  const result = await turn("Shorten the headline to Drive the 318i.", workspace({
    activeCampaign: { id: "bmw", stage: "ready", savedImage: true, imageQuoteUsd: 0.25, illustrativeImage: true, photoAttached: false },
    previousBrief: brief("BMW 318i", { kind: "vehicle", audience: "Local drivers", objective: "Find a buyer", headline: "BMW 318i", caption: "Message the owner." }),
  }), luna, writes);
  assert.equal(result.revision, "text");
  assert.equal(writes.plans.at(-1).plan.textOverlay, true);
  assert.match(result.reply, /no new charge/);
});

test("a claimed finished revision is not accepted until the tool has actually prepared it", async () => {
  const luna = model([
    empty({ status: "complete", intent: "revise_ad", revision: "new_image", reply: "The new image is ready." }),
    empty({ status: "question", intent: "clarification", reply: "I have not made a new image. Which sides do you want quoted?", question: { about: "format", text: "Which sides should I quote?" } }),
  ]);
  const writes = memory();
  const result = await turn("Is the revision done?", workspace({
    activeCampaign: { id: "bmw", stage: "ready", savedImage: true, imageQuoteUsd: 0.25, illustrativeImage: true, photoAttached: false },
  }), luna, writes);
  assert.equal(luna.seen.length, 2);
  assert.equal(result.revision, undefined);
  assert.equal(writes.plans.length, 0);
  assert.match(result.reply, /have not made a new image/);
});

test("a second turn remembers the dish that was just confirmed", async () => {
  const firstBrief = brief("Chicken shawarma", { kind: "food", headline: "Chicken shawarma, sliced to order", caption: "Order at the counter." });
  const secondBrief = brief("Family platter", { kind: "food", headline: "The family platter, made to share", caption: "Order the platter at the counter." });
  const firstModel = model([
    empty({ status: "working", tool: "save_brief", intent: "create_ad", brief: firstBrief }),
    empty({ status: "complete", intent: "create_ad", reply: "The shawarma should be the hero. The brief is ready." }),
  ]);
  const firstWrites = memory();
  const snapshot = workspace({ name: "Meal House", category: "Restaurant", marketingGoals: "Fill weekday tables" });
  const first = await turn("Prepare an ad for the chicken shawarma.", snapshot, firstModel, firstWrites);
  assert.equal(first.brief.subject.name, "Chicken shawarma");
  const secondModel = model([
    empty({ status: "working", tool: "save_brief", intent: "revise_ad", brief: secondBrief }),
    empty({ status: "complete", intent: "revise_ad", reply: "I'll keep the shawarma campaign and feature the family platter in the same brief." }),
  ]);
  const secondWrites = memory();
  const second = await turn("Add the family platter for people nearby. The goal is to bring in new customers.", { ...snapshot, previousBrief: first.brief, campaignPreferences: firstWrites.plans[0].plan.preferences, activeCampaign: { id: "campaign-1", stage: "review_brief", savedImage: false } }, secondModel, secondWrites, [
    { role: "customer", text: "Prepare an ad for the chicken shawarma." },
    { role: "agent", text: first.reply },
  ]);
  assert.equal(second.brief.subject.name, "Family platter");
  assert.match(second.reply, /same brief/);
  assert.equal(secondWrites.plans[0].id, "campaign-1");
});
