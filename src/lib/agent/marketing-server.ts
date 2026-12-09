import "server-only";

import { PAID_IMAGE_LIMIT, PAID_VIDEO_LIMIT } from "../media/quote";
import { hasPaidGenerationApproval } from "../paid-generation";
import { rateLimit } from "../rate-limit";
import { sql } from "../db";
import type { Business, Language } from "../types";
import { extractOffer } from "../conversation/extract";
import type { ContentCalendar, CreativeBrief, StrategyDraft } from "./brief";
import { campaignDraftStore, loadMarketingRecords } from "./draft-store";
import {
  executeMarketingTool,
  runMarketingTurn,
  type MarketingSnapshot,
} from "./marketing-core";
import { createOpenAiMarketingModel } from "./openai-marketing";
import { conversationDailyLimit, marketingRuntime, selectMarketingModel } from "./runtime";

function snapshotFrom(business: Business, extra: Omit<MarketingSnapshot, "customerId" | "businessId" | "name" | "category" | "description" | "productsServices" | "targetCustomers" | "location" | "website" | "brandPersonality" | "marketingGoals" | "brandColors">): MarketingSnapshot {
  return {
    customerId: business.customerId,
    businessId: business.id,
    name: business.name,
    category: business.category,
    description: business.description,
    productsServices: business.productsServices,
    targetCustomers: business.targetCustomers,
    location: business.location,
    website: business.website,
    brandPersonality: business.brandPersonality,
    marketingGoals: business.marketingGoals,
    brandColors: business.brandColors,
    ...extra,
  };
}

function loadRecords(customerId: string, businessId: string) {
  return loadMarketingRecords(sql, customerId, businessId);
}

function databaseWrites(customerId: string, business: Business) {
  return campaignDraftStore(sql, customerId, business.id);
}

export async function runBusinessMarketingTurn(input: {
  business: Business;
  text: string;
  language: Language;
  history: Array<{ role: string; text: string }>;
}) {
  const limited = await rateLimit(`agent:${input.business.customerId}`, 20, 60 * 60 * 1000);
  const daily = limited.ok
    ? await rateLimit(`openai-conversation:${input.business.customerId}`, conversationDailyLimit(process.env), 24 * 60 * 60 * 1000)
    : { ok: false as const };
  const approved = await hasPaidGenerationApproval(input.business.customerId);
  const runtime = limited.ok && daily.ok
    ? marketingRuntime(process.env)
    : { available: false as const, model: selectMarketingModel(process.env), reason: limited.ok ? "conversation_budget" as const : "rate_limited" as const };
  const records = limited.ok && daily.ok ? await loadRecords(input.business.customerId, input.business.id) : { products: [], assets: [], campaigns: [] };
  const model = runtime.available ? createOpenAiMarketingModel(process.env.OPENAI_API_KEY?.trim() || "") : null;
  return runMarketingTurn({
    runtime,
    model,
    surface: "business",
    campaignId: null,
    language: input.language,
    customerText: input.text,
    history: input.history,
    snapshot: snapshotFrom(input.business, {
      ...records,
      paidImageCount: 0,
      paidVideoCount: 0,
      imageLimit: PAID_IMAGE_LIMIT,
      videoLimit: PAID_VIDEO_LIMIT,
      paidGenerationApproved: approved,
      draftFacts: {
        productName: null,
        offer: extractOffer(input.text),
        objective: null,
        audience: input.business.targetCustomers.trim() || null,
        format: null,
      },
    }),
    writes: limited.ok && daily.ok ? databaseWrites(input.business.customerId, input.business) : {
      async createDraft() { return { id: "", created: false }; },
      async updateDraft() { return { ok: false as const, error: "Please wait before another message." }; },
      async savePlan() { return undefined; },
    },
  });
}

export async function runCampaignMarketingTurn(input: {
  business: Business;
  campaignId: string;
  text: string;
  language: Language;
  history: Array<{ role: string; text: string }>;
  facts: { productName: string | null; offer: string | null; objective: string | null; audience: string | null; format: string | null };
  paidImageCount: number;
  paidVideoCount: number;
}) {
  const limited = await rateLimit(`agent:${input.business.customerId}`, 20, 60 * 60 * 1000);
  const daily = limited.ok
    ? await rateLimit(`openai-conversation:${input.business.customerId}`, conversationDailyLimit(process.env), 24 * 60 * 60 * 1000)
    : { ok: false as const };
  const approved = await hasPaidGenerationApproval(input.business.customerId);
  const runtime = limited.ok && daily.ok
    ? marketingRuntime(process.env)
    : { available: false as const, model: selectMarketingModel(process.env), reason: limited.ok ? "conversation_budget" as const : "rate_limited" as const };
  const records = await loadRecords(input.business.customerId, input.business.id);
  const model = runtime.available ? createOpenAiMarketingModel(process.env.OPENAI_API_KEY?.trim() || "") : null;
  return runMarketingTurn({
    runtime,
    model,
    surface: "campaign",
    campaignId: input.campaignId,
    language: input.language,
    customerText: input.text,
    history: input.history,
    snapshot: snapshotFrom(input.business, {
      ...records,
      paidImageCount: input.paidImageCount,
      paidVideoCount: input.paidVideoCount,
      imageLimit: PAID_IMAGE_LIMIT,
      videoLimit: PAID_VIDEO_LIMIT,
      paidGenerationApproved: approved,
      draftFacts: input.facts,
    }),
    writes: databaseWrites(input.business.customerId, input.business),
  });
}

export { executeMarketingTool, type CreativeBrief, type StrategyDraft, type ContentCalendar };
