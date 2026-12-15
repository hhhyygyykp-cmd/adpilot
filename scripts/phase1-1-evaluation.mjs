/**
 * Structural checks for the marketing evaluation set.
 * This file does not call a model. A passing run is not evidence of marketing intelligence.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && !specifier.endsWith(".ts") && context.parentURL?.includes("/src/lib/agent/")) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

const { MARKETING_INSTRUCTIONS, executeMarketingTool } = await import("../src/lib/agent/marketing-core.ts");
const { unsupportedClaims } = await import("../src/lib/agent/brief.ts");

export const BUSINESSES = [
  { id: "perfume", name: "Layali Oud", category: "perfume" },
  { id: "restaurant", name: "Bayt Al Samar", category: "restaurant" },
  { id: "gym", name: "North Gym", category: "gym" },
  { id: "real-estate", name: "Marina Homes", category: "real estate" },
  { id: "fashion", name: "Linen Room", category: "retail" },
  { id: "service", name: "Noor Studio", category: "clinic" },
];

export const REQUESTS = [
  { text: "اعملي إعلان للمنتجات الجديدة.", intent: "single_ad" },
  { text: "بدي أعلن كل يوم لمدة شهر.", intent: "subscription_series" },
  { text: "بدي إعلان فخم بدون خصومات.", intent: "single_ad" },
  { text: "ركز على المنتجات اللي ما أعلنا عنها قبل.", intent: "campaign" },
  { text: "بدي فيديو للمنتج الجديد.", intent: "single_ad" },
  { text: "شو بتنصحني أعمل لزيادة المبيعات؟", intent: "consultation" },
  { text: "غير فكرة الإعلان بس خلي نفس المنتج.", intent: "revision" },
];

test("the instructions ask for intent and do not require three strategies", () => {
  assert.match(MARKETING_INSTRUCTIONS, /create_ad/);
  assert.match(MARKETING_INSTRUCTIONS, /advice.*leave brief and calendar null/);
  assert.match(MARKETING_INSTRUCTIONS, /Arabic dialects/);
  assert.doesNotMatch(MARKETING_INSTRUCTIONS, /exactly three/);
  assert.match(MARKETING_INSTRUCTIONS, /one complete brief/);
});

test("the evaluation requests are not scored as model intelligence", () => {
  assert.equal(BUSINESSES.length, 6);
  assert.equal(REQUESTS.length, 7);
  assert.equal(process.env.ADPILOT_ALLOW_LIVE_OPENAI === "1", false);
  const invented = unsupportedClaims("خصم 50% والعملاء يحبون المنتج", "Evening class");
  assert.ok(invented.length >= 1);
});

test("a consultation does not have to create strategies", async () => {
  const ctx = {
    surface: "business",
    campaignId: null,
    language: "ar",
    customerText: "شو بتنصحني أعمل لزيادة المبيعات؟",
    snapshot: {
      customerId: "c", businessId: "b", name: "Layali Oud", category: "perfume", description: "", productsServices: "Night oud",
      targetCustomers: "", location: "Dubai", website: "", brandPersonality: "", marketingGoals: "", brandColors: {},
      assets: [], products: [{ id: "p", name: "Night oud", description: "Evening scent", createdAt: "2026-12-01T00:00:00.000Z" }],
      campaigns: [], paidImageCount: 3, paidVideoCount: 2, imageLimit: 3, videoLimit: 2, paidGenerationApproved: false,
      draftFacts: { productName: null, offer: null, objective: null, audience: null, format: null },
    },
    writes: { async createDraft() { return { id: "x", created: true }; }, async updateDraft() { return { ok: true }; }, async savePlan() {} },
    memory: { brief: null, strategies: null, calendar: null, recommendedIndex: 0 },
  };
  const quota = await executeMarketingTool("get_remaining_quota", {}, ctx);
  assert.equal(quota.data.image.remaining, 0);
  assert.equal(quota.data.purchasedEntitlement, null);
  const advice = await executeMarketingTool("generate_content_calendar", {
    strategyTitle: "Night oud",
    durationDays: 30,
    frequency: "every day",
    entries: [{ date: "2026-12-02", products: ["Night oud"], objective: "Awareness", format: "image", concept: "Night oud", copyDirection: "No discount", visualDirection: "Night oud bottle", requiredAssets: [] }],
  }, { ...ctx, memory: { ...ctx.memory, strategies: [{ title: "Night oud", hook: "", headline: "", supportingCopy: "", benefit: "", visualDirection: "Night oud bottle", cta: "", format: "image" }] } });
  assert.equal(advice.ok, true);
  assert.equal(advice.data.calendar.generatesMedia, false);
});
