import { createHash } from "node:crypto";
import { newId } from "../crypto";
import type { ContentCalendar, CreativeBrief, StrategyDraft } from "./brief";
import type { CatalogProduct, MarketingWrites, PastCampaign } from "./marketing-core";

type Query = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;

const SLOTS = ["appetite", "lifestyle", "offer"] as const;

export function campaignDraftStore(query: Query, customerId: string, businessId: string): MarketingWrites {
  return {
    async createDraft(prompt) {
      const lockKey = createHash("sha256").update(`${customerId}:${businessId}:${prompt}`).digest().readBigInt64BE(0);
      const rows = await query<{ id: string; created: boolean }>(
        `with locked as (
           select pg_advisory_xact_lock($5::bigint)
         ), existing as (
           select id from campaigns
           where customer_id = $1::uuid and business_id = $2::uuid and original_prompt = $3::text and status = 'drafting'
             and (select count(*) from locked) >= 0
           order by created_at desc
           limit 1
         ), inserted as (
           insert into campaigns (
             id, customer_id, business_id, status, original_prompt, conversation, interpreted_brief, marketing_plan, interpreter, concept_set
           )
           select $4::uuid, $1::uuid, $2::uuid, 'drafting', $3::text, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb, 'openai', '{}'::jsonb
           where not exists (select 1 from existing)
           returning id
         )
         select id, false as created from existing
         union all
         select id, true as created from inserted
         limit 1`,
        [customerId, businessId, prompt, newId(), lockKey.toString()],
      );
      const row = rows[0];
      if (!row) return { id: "", created: false };
      return { id: row.id, created: row.created === true || String(row.created) === "true" };
    },
    async updateDraft(campaignId, patch) {
      const rows = await query<{ id: string }>(
        `update campaigns set
           product_name = coalesce($3, product_name),
           offer = coalesce($4, offer),
           objective = coalesce($5, objective),
           audience_note = coalesce($6, audience_note),
           format_preference = coalesce($7, format_preference),
           updated_at = now()
         where id = $1 and customer_id = $2 and business_id = $8 and status in ('drafting', 'brief_ready')
         returning id`,
        [campaignId, customerId, patch.productName ?? null, patch.offer ?? null, patch.objective ?? null, patch.audience ?? null, patch.format ?? null, businessId],
      );
      return rows[0] ? { ok: true as const } : { ok: false as const, error: "Draft not found for this business." };
    },
    async savePlan(campaignId, plan) {
      const conceptSet = plan.strategies && plan.strategies.length >= 1
        ? {
            concepts: plan.strategies.slice(0, 3).map((item, index) => ({
              id: SLOTS[index],
              lane: SLOTS[index],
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
            recommendedId: SLOTS[Math.min(plan.recommendedIndex, plan.strategies.length - 1)] || SLOTS[0],
            recommendationReason: "The marketing model proposed these directions from the saved business.",
            selectedId: null,
            chosenBy: null,
          }
        : null;
      await query(
        `update campaigns set marketing_plan = coalesce(marketing_plan, '{}'::jsonb) || $3::jsonb,
           concept_set = case when $4::jsonb is null then concept_set else $4::jsonb end,
           updated_at = now()
         where id = $1 and customer_id = $2 and business_id = $5`,
        [
          campaignId,
          customerId,
          JSON.stringify({
            creativeBrief: plan.brief,
            contentCalendar: plan.calendar,
            modelStrategies: plan.strategies,
            recommendedIndex: plan.recommendedIndex,
          }),
          conceptSet ? JSON.stringify(conceptSet) : null,
          businessId,
        ],
      );
    },
  };
}

export async function loadMarketingRecords(query: Query, customerId: string, businessId: string): Promise<{
  products: CatalogProduct[];
  assets: Array<{ id: string; kind: "logo" | "product_photo" }>;
  campaigns: PastCampaign[];
}> {
  const [products, assets, campaigns] = await Promise.all([
    query<{ id: string; name: string; description: string; created_at: string }>(
      `select p.id, p.name, p.description, p.created_at
       from business_products p
       join businesses b on b.id = p.business_id
       where b.id = $1 and b.customer_id = $2
       order by p.created_at desc
       limit 20`,
      [businessId, customerId],
    ),
    query<{ id: string; kind: "logo" | "product_photo" }>(
      `select id, kind from business_assets where business_id = $1 and customer_id = $2 order by created_at desc limit 40`,
      [businessId, customerId],
    ),
    query<{ id: string; product_name: string | null; offer: string | null; objective: string | null; status: string; original_prompt: string; created_at: string; concept_set: unknown }>(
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
      const concepts = item.concept_set && typeof item.concept_set === "object"
        ? (item.concept_set as { concepts?: Array<{ id?: string; title?: string }>; selectedId?: string })
        : null;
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
      };
    }),
  };
}

export type { CreativeBrief, StrategyDraft, ContentCalendar };
