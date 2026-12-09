import "server-only";

import { PAID_IMAGE_LIMIT, PAID_VIDEO_LIMIT } from "../media/quote";
import { hasPaidGenerationApproval } from "../paid-generation";
import { rateLimit } from "../rate-limit";
import { newId } from "../crypto";
import { sql } from "../db";
import type { Business, Language } from "../types";
import { extractOffer } from "../conversation/extract";
import type { ContentCalendar, CreativeBrief, StrategyDraft } from "./brief";
import {
  executeMarketingTool,
  runMarketingTurn,
  type MarketingSnapshot,
  type MarketingWrites,
  type PastCampaign,
} from "./marketing-core";
import { createOpenAiMarketingModel } from "./openai-marketing";
import { marketingRuntime, selectMarketingModel } from "./runtime";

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

async function loadRecords(customerId: string, businessId: string) {
  const [products, assets, campaigns] = await Promise.all([
    sql<{ id: string; name: string; description: string; created_at: string }>(
      `select p.id, p.name, p.description, p.created_at
       from business_products p
       join businesses b on b.id = p.business_id
       where b.id = $1 and b.customer_id = $2
       order by p.created_at desc
       limit 20`,
      [businessId, customerId],
    ),
    sql<{ id: string; kind: "logo" | "product_photo" }>(
      `select id, kind from business_assets where business_id = $1 and customer_id = $2 order by created_at desc limit 40`,
      [businessId, customerId],
    ),
    sql<{ id: string; product_name: string | null; offer: string | null; objective: string | null; status: string; original_prompt: string; created_at: string; concept_set: unknown }>(
      `select id, product_name, offer, objective, status, original_prompt, created_at, concept_set
       from campaigns where business_id = $1 and customer_id = $2
       order by updated_at desc limit 12`,
      [businessId, customerId],
    ),
  ]);
  return {
    products: products.map((item) => ({ id: item.id, name: item.name, description: item.description, createdAt: new Date(item.created_at).toISOString() })),
    assets: assets.map((item) => ({ id: item.id, kind: item.kind })),
    campaigns: campaigns.map((item) => {
      const concepts = item.concept_set && typeof item.concept_set === "object" ? (item.concept_set as { concepts?: Array<{ id?: string; title?: string }>; selectedId?: string }) : null;
      const selected = concepts?.concepts?.find((concept) => concept.id === concepts.selectedId);
      return {
        id: item.id,
        productName: item.product_name,
        offer: item.offer,
        objective: item.objective,
        status: item.status,
        originalPrompt: item.original_prompt,
        createdAt: new Date(item.created_at).toISOString(),
        conceptTitle: selected?.title || null,
      } satisfies PastCampaign;
    }),
  };
}

function databaseWrites(customerId: string, business: Business): MarketingWrites {
  return {
    async createDraft(prompt) {
      const existing = await sql<{ id: string }>(
        `select id from campaigns
         where customer_id = $1 and business_id = $2 and original_prompt = $3 and status = 'drafting'
         order by created_at desc limit 1`,
        [customerId, business.id, prompt],
      );
      if (existing[0]) return { id: existing[0].id, created: false };
      const id = newId();
      await sql(
        `insert into campaigns (
           id, customer_id, business_id, status, original_prompt, conversation, interpreted_brief, marketing_plan, interpreter, concept_set
         ) values ($1,$2,$3,'drafting',$4,'[]'::jsonb,'{}'::jsonb,'{}'::jsonb,'openai','{}'::jsonb)`,
        [id, customerId, business.id, prompt],
      );
      return { id, created: true };
    },
    async updateDraft(campaignId, patch) {
      const rows = await sql<{ id: string }>(
        `update campaigns set
           product_name = coalesce($3, product_name),
           offer = coalesce($4, offer),
           objective = coalesce($5, objective),
           audience_note = coalesce($6, audience_note),
           format_preference = coalesce($7, format_preference),
           updated_at = now()
         where id = $1 and customer_id = $2 and business_id = $8 and status in ('drafting', 'brief_ready')
         returning id`,
        [campaignId, customerId, patch.productName ?? null, patch.offer ?? null, patch.objective ?? null, patch.audience ?? null, patch.format ?? null, business.id],
      );
      return rows[0] ? { ok: true as const } : { ok: false as const, error: "Draft not found for this business." };
    },
    async savePlan(campaignId, plan) {
      const slots = ["appetite", "lifestyle", "offer"] as const;
      const conceptSet = plan.strategies?.length === 3
        ? {
            concepts: plan.strategies.map((item, index) => ({
              id: slots[index],
              lane: slots[index],
              title: item.title,
              hook: item.hook,
              headline: item.headline,
              supportingCopy: item.supportingCopy,
              coreMessage: item.benefit,
              audienceBenefit: item.benefit,
              creativeDirection: item.visualDirection,
              recommendedFormat: item.format,
              cta: item.cta,
            })),
            recommendedId: slots[plan.recommendedIndex] || slots[0],
            recommendationReason: "The marketing model proposed these three directions from the saved business.",
            selectedId: null,
            chosenBy: null,
          }
        : null;
      await sql(
        `update campaigns set marketing_plan = marketing_plan || $3::jsonb,
           concept_set = case when $4::jsonb is null then concept_set else $4::jsonb end,
           updated_at = now()
         where id = $1 and customer_id = $2 and business_id = $5`,
        [campaignId, customerId, JSON.stringify({ creativeBrief: plan.brief, contentCalendar: plan.calendar, modelStrategies: plan.strategies, recommendedIndex: plan.recommendedIndex }), conceptSet ? JSON.stringify(conceptSet) : null, business.id],
      );
    },
  };
}

export async function runBusinessMarketingTurn(input: {
  business: Business;
  text: string;
  language: Language;
  history: Array<{ role: string; text: string }>;
}) {
  const limited = await rateLimit(`agent:${input.business.customerId}`, 20, 60 * 60 * 1000);
  const approved = await hasPaidGenerationApproval(input.business.customerId);
  const runtime = limited.ok
    ? marketingRuntime(process.env, approved)
    : { available: false as const, model: selectMarketingModel(process.env), reason: "rate_limited" as const };
  const records = limited.ok ? await loadRecords(input.business.customerId, input.business.id) : { products: [], assets: [], campaigns: [] };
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
    writes: limited.ok ? databaseWrites(input.business.customerId, input.business) : {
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
  const approved = await hasPaidGenerationApproval(input.business.customerId);
  const runtime = marketingRuntime(process.env, approved);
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
