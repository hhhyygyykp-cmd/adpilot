import { createHash } from "node:crypto";
import { newId } from "../crypto";
import type { ContentCalendar, CreativeBrief, StrategyDraft } from "./brief";
import type { CampaignPreferences } from "./campaign-preferences";
import { modelConcepts } from "./concepts";
import type { CatalogProduct, MarketingWrites, PastCampaign } from "./marketing-core";

type Query = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;
type BriefWrite = { id: string; storedBrief: CreativeBrief | null; revision: string };

export async function loadMarketingDraft(query: Query, customerId: string, businessId: string, campaignId?: string | null, includeConfirmed = false) {
  if (!campaignId) return null;
  const [draft] = await query<{
    id: string;
    status: string;
    marketing_plan: { creativeBrief?: CreativeBrief; contentCalendar?: ContentCalendar; campaignPreferences?: CampaignPreferences } | null;
    draft_version: string;
    product_photo_asset_id: string | null;
    product_name: string | null;
    objective: string | null;
    audience_note: string | null;
    offer: string | null;
    format_preference: string | null;
  }>(
    `select id, status, marketing_plan, updated_at::text as draft_version, product_photo_asset_id, product_name, objective, audience_note, offer, format_preference
     from campaigns where id = $1 and customer_id = $2 and business_id = $3 and (status in ('drafting','brief_ready') or ($4::boolean and status = 'confirmed'))`,
    [campaignId, customerId, businessId, includeConfirmed],
  );
  if (!draft) return null;
  const brief = draft.marketing_plan?.creativeBrief;
  return {
    id: draft.id,
    status: draft.status,
    previousBrief: brief?.verification === "catalog_context" ? brief : null,
    previousCalendar: draft.marketing_plan?.contentCalendar ?? null,
    preferences: draft.marketing_plan?.campaignPreferences,
    draftVersion: draft.draft_version,
    selectedPhotoAssetId: draft.product_photo_asset_id,
    draftFacts: { productName: draft.product_name, objective: draft.objective, audience: draft.audience_note, offer: draft.offer, format: draft.format_preference },
  };
}

// Older confirmed image briefs can have copy but no subject. Repair only the
// linked, untouched draft. Reopen review, preserving its concepts and history.
export async function recoverImageSubject(query: Query, customerId: string, businessId: string,
  conversationId: string, campaignId: string, brief: CreativeBrief, subject: NonNullable<CreativeBrief["subject"]>) {
  if (brief.verification !== "catalog_context" || brief.format !== "image" || brief.subject ||
      brief.productIds.length || brief.productAssetIds.length || !brief.headline || !brief.artDirection || !brief.cta) return false;
  const [row] = await query<{id:string}>(
    `update campaigns c set product_name=$5::text, status='brief_ready', updated_at=now(),
       marketing_plan=jsonb_set(marketing_plan,'{creativeBrief,subject}',$6::jsonb)
         || jsonb_build_object('campaignPreferences',coalesce(nullif(marketing_plan->'campaignPreferences','null'::jsonb),'{}'::jsonb)
            || jsonb_build_object('productName',$5::text))
     where c.id=$1 and c.customer_id=$2 and c.business_id=$3 and c.assistant_conversation_id=$4
       and c.status in ('brief_ready','confirmed') and c.generation_status='not_started'
       and c.product_name is null and c.product_photo_asset_id is null
       and c.marketing_plan->'creativeBrief'=$7::jsonb
       and c.marketing_plan->'campaignPreferences'->>'productName' is null
       and not exists(select 1 from campaign_creatives a where a.campaign_id=c.id)
       and exists(select 1 from assistant_conversations t where t.id=$4 and t.customer_id=$2
         and t.business_id=$3 and t.campaign_id=c.id and t.archived_at is null)
     returning c.id`, [campaignId,customerId,businessId,conversationId,subject.name,JSON.stringify(subject),JSON.stringify(brief)]);
  return Boolean(row);
}

export function campaignDraftStore(query: Query, customerId: string, businessId: string, fresh = false, conversationId?: string): MarketingWrites {
  return {
    async createDraft(prompt, startNew) {
      const lockKey = createHash("sha256").update(`${customerId}:${businessId}:${conversationId ?? ""}:${prompt}`).digest().readBigInt64BE(0);
      const rows = await query<{ id: string; created: boolean }>(
        `with locked as (
           select pg_advisory_xact_lock($5::bigint)
         ), existing as (
           select id from campaigns
           where customer_id = $1::uuid and business_id = $2::uuid and assistant_conversation_id is not distinct from $7::uuid
             and not $6::boolean and original_prompt = $3::text and status in ('drafting', 'brief_ready')
             and (select count(*) from locked) >= 0
           order by created_at desc
           limit 1
         ), inserted as (
           insert into campaigns (
             id, customer_id, business_id, status, original_prompt, conversation, interpreted_brief, marketing_plan, interpreter, concept_set, assistant_conversation_id
           )
           select $4::uuid, $1::uuid, $2::uuid, 'drafting', $3::text, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb, 'openai', '{}'::jsonb, $7::uuid
           where not exists (select 1 from existing)
           returning id
         )
         select id, false as created from existing
         union all
         select id, true as created from inserted
         limit 1`,
        [customerId, businessId, prompt, newId(), lockKey.toString(), fresh || startNew === true, conversationId ?? null],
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
      if (plan.textOverlay && plan.brief) {
        const [overlaid] = await query<BriefWrite>(
          `update campaigns set marketing_plan = coalesce(marketing_plan, '{}'::jsonb) || $3::jsonb, updated_at = now()
           where id = $1 and customer_id = $2 and business_id = $4 and status in ('confirmed', 'brief_ready')
             and generation_status <> 'generating' and ($5::timestamptz is null or updated_at = $5::timestamptz)
           returning id, marketing_plan->'creativeBrief' as "storedBrief", updated_at::text as revision`,
          [campaignId, customerId, JSON.stringify({
            creativeBrief: plan.brief,
            ...(plan.strategies ? { modelStrategies: plan.strategies, recommendedIndex: plan.recommendedIndex } : {}),
            ...(plan.preferences ? { campaignPreferences: plan.preferences } : {}),
            ...(plan.verifiedFacts ? { verifiedFacts: plan.verifiedFacts } : {}),
          }), businessId, plan.expectedVersion ?? null],
        );
        return plan.returnStoredBrief && overlaid ? overlaid : Boolean(overlaid);
      }
      const proposed = modelConcepts(plan.strategies, plan.recommendedIndex);
      const conceptSet = proposed.concepts.length ? proposed : null;
      const ready = Boolean(plan.brief?.verification === "catalog_context" && conceptSet);
      const selected = plan.preferences ?? (ready ? plan.brief : null);
      const photoId = selected?.productAssetIds.length === 1 && selected.productIds.length <= 1 ? selected.productAssetIds[0] : null;
      const [stored] = await query<BriefWrite>(
        `with photo as (
           select id from business_assets where id = any($16::uuid[]) and customer_id = $2 and business_id = $5 and kind = 'product_photo'
         )
         update campaigns set marketing_plan = coalesce(marketing_plan, '{}'::jsonb) || $3::jsonb,
           concept_set = case when $14::boolean and not $6::boolean then '{}'::jsonb else coalesce($4::jsonb, concept_set) end,
           interpreted_brief = case when $14 and not $6 then '{}'::jsonb else interpreted_brief end,
           status = case when $6 then 'brief_ready' when $14 then 'drafting' else status end,
           product_photo_asset_id = case when $15::boolean then $7::uuid else product_photo_asset_id end,
           creative_source = case when $15 and exists (select 1 from photo) then 'photo' when $15 then 'generated' else creative_source end,
           product_name = coalesce($8, product_name),
           objective = coalesce($9, objective),
           audience_note = coalesce($10, audience_note),
           format_preference = coalesce($11, format_preference),
           offer = case when $15 then $12 else offer end,
           updated_at = now()
         where id = $1 and customer_id = $2 and business_id = $5
           and generation_status <> 'generating'
           and (status in ('drafting','brief_ready') or ($17::boolean and status = 'confirmed'))
           and ($13::timestamptz is null or updated_at = $13::timestamptz)
           and (select count(*) from photo) = cardinality($16::uuid[])
         returning id, marketing_plan->'creativeBrief' as "storedBrief", updated_at::text as revision`,
        [
          campaignId,
          customerId,
          JSON.stringify({
            ...(ready || plan.invalidateBrief ? { creativeBrief: ready ? plan.brief : null, modelStrategies: plan.strategies, recommendedIndex: plan.recommendedIndex } : {}),
            ...(plan.verifiedFacts ? { verifiedFacts: plan.verifiedFacts } : {}),
            ...(plan.calendar || plan.invalidateCalendar ? { contentCalendar: plan.calendar } : {}),
            ...(plan.preferences ? { campaignPreferences: plan.preferences } : {}),
          }),
          conceptSet ? JSON.stringify(conceptSet) : null,
          businessId,
          ready,
          photoId,
          plan.preferences?.productName ?? (ready ? plan.productName ?? null : null),
          selected?.objective ?? null,
          selected?.audience ?? null,
          selected?.format ?? null,
          selected?.verifiedOffer ?? null,
          plan.expectedVersion ?? null,
          Boolean(plan.invalidateBrief),
          Boolean(selected),
          selected?.productAssetIds ?? [],
          Boolean(plan.reopenConfirmedBrief),
        ],
      );
      return plan.returnStoredBrief && stored ? stored : Boolean(stored);
    },
  };
}

export async function loadMarketingRecords(query: Query, customerId: string, businessId: string, confirmedOnly = false): Promise<{
  products: CatalogProduct[];
  assets: Array<{ id: string; kind: "logo" | "product_photo" }>;
  campaigns: PastCampaign[];
}> {
  const [products, assets, campaigns] = await Promise.all([
    query<{ id: string; name: string; description: string; created_at: string; photo_id: string | null; verified_facts: unknown }>(
      `select p.id, p.name, p.description, p.created_at, a.id as photo_id, p.verified_facts
       from business_products p
       left join business_assets a on a.id = p.product_photo_asset_id and a.business_id = p.business_id and a.customer_id = $2 and a.kind = 'product_photo'
       join businesses b on b.id = p.business_id
       where b.id = $1 and b.customer_id = $2
       order by p.created_at desc
       limit 50`,
      [businessId, customerId],
    ),
    query<{ id: string; kind: "logo" | "product_photo" }>(
      `select id, kind from business_assets where business_id = $1 and customer_id = $2 order by exists (
         select 1 from business_products where business_id = $1 and product_photo_asset_id = business_assets.id
       ) desc, created_at desc limit 60`,
      [businessId, customerId],
    ),
    query<{ id: string; product_name: string | null; offer: string | null; objective: string | null; status: string; original_prompt: string; created_at: string; concept_set: unknown; has_ad: boolean }>(
      `select c.id, c.product_name, c.offer, c.objective, c.status, c.original_prompt, c.created_at, c.concept_set,
              exists (select 1 from campaign_creatives cc where cc.campaign_id = c.id and cc.customer_id = c.customer_id) as has_ad
       from campaigns c where c.business_id = $1 and c.customer_id = $2 and (not $3::boolean or c.status = 'confirmed')
       order by c.updated_at desc limit 12`,
      [businessId, customerId, confirmedOnly],
    ),
  ]);
  return {
    products: products.map((item) => ({
      id: item.id, name: item.name, description: item.description, createdAt: new Date(item.created_at).toISOString(),
      photoAssetId: item.photo_id ?? null,
      verifiedFacts: Array.isArray(item.verified_facts) ? item.verified_facts.filter((fact): fact is string => typeof fact === "string") : [],
    })),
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
        hasAd: item.has_ad,
      };
    }),
  };
}

export type { CreativeBrief, StrategyDraft, ContentCalendar };
