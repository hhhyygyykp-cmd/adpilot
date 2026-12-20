import "server-only";

import { formImagePlan } from "../creative/reference-image";
import { realProductRequired } from "../media/brand-assets";
import { planStrategies } from "../agent/strategies";
import { proposeConcepts, conceptIntro, emptyConceptSet, isConceptSet } from "../agent/concepts";
import { relevantHistory } from "../agent/context";
import { emptyPlan, reuseFromHistory } from "../agent/orchestrator";
import { runCampaignMarketingTurn } from "../agent/marketing-server";
import { modelResponseSource, type TurnSourceReporter } from "../agent/conversation-turn";
import {
  applyFieldAnswer,
  awaitingFromFacts,
  buildBrief,
  campaignFields,
  greeting,
  interpretCampaignPrompt,
  isSkip,
  message,
} from "../conversation/engine";
import { maybeRefreshInsights, listPublicationsForCustomer } from "../instagram/publications";
import { draftInstagramCaption } from "../instagram/caption";
import { importMissingFalVideo, listCreatives, listCreativesForCustomer } from "./creatives";
import { redactFalMessage } from "../media/fal-key";
import { buildMediaQuote, falKeyConfigured } from "../media/quote";
import { emptyFacts } from "../conversation/extract";
import { newId } from "../crypto";
import { isoTimestamp } from "../db-recovery";
import { parseJson, sql } from "../db";
import { rememberConfirmedBrief } from "./memory";
import { campaignState, campaignStateReply } from "../agent/campaign-state";
import { hasPaidGenerationApproval } from "../paid-generation";
import type {
  Business,
  Campaign,
  CampaignFacts,
  CampaignStatus,
  ChatMessage,
  FormatPreference,
  HistoryItem,
  InterpretedBrief,
  Language,
  MarketingPlan,
  ConceptSet,
  ConceptId,
  GenerationStatus,
} from "../types";

type CampaignRow = {
  id: string;
  customer_id: string;
  business_id: string;
  status: CampaignStatus;
  original_prompt: string;
  creative_source: "generated" | "photo";
  product_photo_asset_id: string | null;
  product_name: string | null;
  offer: string | null;
  objective: string | null;
  format_preference: FormatPreference | null;
  existing_photos_note: string | null;
  must_appear: string | null;
  conversation: unknown;
  interpreted_brief: unknown;
  marketing_plan: unknown;
  concept_set: unknown;
  interpreter: string;
  audience_note: string | null;
  generation_status?: GenerationStatus;
  generation_note?: string;
  paid_image_count?: number;
  paid_video_count?: number;
  created_at: string;
  updated_at: string;
  business_name?: string;
  caption_category?: string;
  caption_description?: string;
  caption_products_services?: string;
  caption_language?: Language;
  has_saved_video?: boolean;
  has_saved_reference?: boolean;
};

function factsFromRow(row: CampaignRow): CampaignFacts {
  return {
    productName: row.product_name,
    offer: row.offer,
    objective: row.objective,
    formatPreference: row.format_preference,
    existingPhotosNote: row.existing_photos_note,
    mustAppear: row.must_appear,
    audienceNote: row.audience_note,
  };
}

function customerChatText(prompt: string): string {
  if (!/^Ad title:/m.test(prompt) || !/^Ad brief:/m.test(prompt)) return prompt;
  return prompt.match(/^Ad brief:\s*(.*)$/m)?.[1]?.trim() || prompt.match(/^Ad title:\s*(.*)$/m)?.[1]?.trim() || "";
}

function mapCampaign(row: CampaignRow): Campaign {
  const facts = factsFromRow(row);
  const conversation = parseJson<ChatMessage[]>(row.conversation, []);
  const brief = parseJson<InterpretedBrief | Record<string, never>>(row.interpreted_brief, {});
  const plan = parseJson<Partial<MarketingPlan>>(row.marketing_plan, {});
  const verifiedBrief = plan.creativeBrief?.verification === "catalog_context" ? plan.creativeBrief : null;
  const referenceAssetIds = Array.isArray(verifiedBrief?.productAssetIds) && verifiedBrief.productAssetIds.length
    ? verifiedBrief.productAssetIds : row.product_photo_asset_id ? [row.product_photo_asset_id] : [];
  const conceptSet = isConceptSet(parseJson(row.concept_set, {}))
    ? (parseJson(row.concept_set, {}) as ConceptSet)
    : null;
  const briefName = "businessName" in brief ? brief.businessName : "";
  const awaiting =
    row.status === "drafting"
      ? awaitingFromFacts(facts, row.original_prompt)
      : row.status === "brief_ready"
        ? "summary"
        : null;
  const paidImageCount = Number(row.paid_image_count ?? 0);
  const paidVideoCount = Number(row.paid_video_count ?? 0);
  const campaign: Campaign = {
    id: row.id,
    customerId: row.customer_id,
    businessId: row.business_id,
    businessName: row.business_name || briefName || undefined,
    status: row.status,
    originalPrompt: row.original_prompt,
    creativeSource: row.creative_source,
    productPhotoAssetId: row.product_photo_asset_id,
    referenceAssetIds,
    ...facts,
    conversation: conversation.flatMap((item) => item.role === "customer"
      ? [{ ...item, text: customerChatText(item.text) }] : item.role === "agent" ? [item] : []),
    interpretedBrief: brief,
    marketingPlan: "adContact" in plan || "framework" in plan || "verifiedFacts" in plan || "referenceRenderCopy" in plan || plan.creativeBrief?.verification === "catalog_context" ? (plan as MarketingPlan) : null,
    conceptSet,
    creatives: [],
    publications: [],
    generationStatus: row.generation_status || "not_started",
    ...(row.has_saved_reference !== undefined ? { hasSavedReference: row.has_saved_reference } : {}),
    generationNote: redactFalMessage(row.generation_note || ""),
    paidImageCount,
    paidVideoCount,
    mediaQuote: buildMediaQuote({
      campaign: {
        originalPrompt: row.original_prompt,
        formatPreference: facts.formatPreference,
        conceptSet,
        paidImageCount,
        paidVideoCount,
      },
      keyConfigured: falKeyConfigured(),
      hasReferencePhoto: referenceAssetIds.length > 0,
      referenceCount: referenceAssetIds.length,
      hasSavedVideo: row.has_saved_video,
      brief: verifiedBrief,
    }),
    interpreter: row.interpreter,
    awaiting,
    createdAt: isoTimestamp(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: isoTimestamp(row.updated_at) ?? new Date(0).toISOString(),
  };
  if (!plan.creativeBrief && campaign.creativeSource === "generated" && !referenceAssetIds.length &&
      campaign.formatPreference === "image" && !realProductRequired(campaign.existingPhotosNote, campaign.mustAppear, false)) {
    const form = formImagePlan(campaign.originalPrompt, campaign.productName);
    if (form) {
      campaign.mediaQuote.textImage = form.quote;
      campaign.mediaQuote.imageBlocker = form.quote.available ? undefined : "provider_unavailable";
    }
  }
  if (campaign.status === "confirmed" && row.business_name && row.caption_language) {
    campaign.suggestedCaption = draftInstagramCaption(campaign, {
      name: row.business_name,
      category: row.caption_category ?? "",
      description: row.caption_description ?? "",
      productsServices: row.caption_products_services ?? "",
      preferredLanguage: row.caption_language,
    });
  }
  return campaign;
}

function resolvedCampaignFacts(facts: CampaignFacts, brief: MarketingPlan["creativeBrief"], preferences?: MarketingPlan["campaignPreferences"]): CampaignFacts {
  if (brief?.verification !== "catalog_context" && !preferences) return facts;
  return {
    ...facts,
    productName: brief?.subject?.name || preferences?.productName || facts.productName,
    objective: preferences?.objective || brief?.objective || facts.objective,
    audienceNote: preferences?.audience || brief?.audience || facts.audienceNote,
    offer: preferences ? preferences.verifiedOffer : brief?.verifiedOffer ?? null,
    formatPreference: preferences?.format || brief?.format || facts.formatPreference,
  };
}

function briefPhotoId(brief: MarketingPlan["creativeBrief"]): string | null {
  return brief?.verification === "catalog_context" && brief.productIds.length <= 1 && brief.productAssetIds.length === 1
    ? brief.productAssetIds[0] : null;
}

async function persist(row: {
  id: string;
  customerId: string;
  status: CampaignStatus;
  originalPrompt: string;
  facts: CampaignFacts;
  conversation: ChatMessage[];
  brief: InterpretedBrief | Record<string, never>;
  plan: MarketingPlan | Record<string, never>;
  conceptSet?: ConceptSet | Record<string, never>;
  interpreter: string;
  campaignRevision?: boolean;
  selectedPhotoAssetId?: string;
  expectedVersion?: string | null;
  rememberContact?: boolean;
}) {
  const approvedBrief = (row.plan as Partial<MarketingPlan>).creativeBrief;
  const preferences = (row.plan as Partial<MarketingPlan>).campaignPreferences;
  const validatedPhotoId = briefPhotoId(approvedBrief);
  const candidatePhoto = preferences?.productAssetIds.length === 1 && preferences.productIds.length <= 1 ? preferences.productAssetIds[0] : null;
  const facts = resolvedCampaignFacts(row.facts, approvedBrief, preferences);
  const productName = approvedBrief?.verification === "catalog_context"
    ? approvedBrief.subject?.name || preferences?.productName || row.brief.productName || facts.productName
    : facts.productName;
  const interpreted = approvedBrief?.verification === "catalog_context" && "businessName" in row.brief
    ? { ...row.brief, productName, objective: facts.objective, offer: facts.offer,
      formatPreference: facts.formatPreference, audienceNote: facts.audienceNote ?? null }
    : row.brief;
  await sql(
    `with saved as (update campaigns set
       status = $3,
       original_prompt = $4,
       product_name = $5,
       offer = $6,
       objective = $7,
       format_preference = $8,
       existing_photos_note = $9,
       must_appear = $10,
       audience_note = $16,
       conversation = $11::jsonb,
       interpreted_brief = $12::jsonb,
       marketing_plan = $13::jsonb,
       interpreter = $14,
       concept_set = coalesce($15::jsonb, concept_set),
       product_photo_asset_id = case when $19::boolean then $17::uuid else coalesce($17::uuid, product_photo_asset_id) end,
       creative_source = case when $17::uuid is not null then 'photo' when $19::boolean then 'generated' else creative_source end,
       updated_at = now()
     where id = $1 and customer_id = $2 and (not $18::boolean or status = 'brief_ready')
       and ($3 = 'confirmed' or status <> 'confirmed') and ($20::timestamptz is null or updated_at = $20::timestamptz)
     returning business_id, customer_id, marketing_plan)
     update businesses b set assistant_preferences = b.assistant_preferences || jsonb_build_object(
       'adContact', ((saved.marketing_plan->'adContact') - 'line'::text) || '{"remember":true}'::jsonb)
     from saved where $21::boolean and b.id=saved.business_id and b.customer_id=saved.customer_id`,
    [
      row.id,
      row.customerId,
      row.status,
      row.originalPrompt,
      productName,
      facts.offer,
      facts.objective,
      facts.formatPreference,
      facts.existingPhotosNote,
      facts.mustAppear,
      JSON.stringify(row.conversation),
      JSON.stringify(interpreted),
      JSON.stringify(row.plan ?? {}),
      row.interpreter,
      row.conceptSet === undefined ? null : JSON.stringify(row.conceptSet ?? {}),
      facts.audienceNote ?? null,
      approvedBrief?.verification === "catalog_context" ? validatedPhotoId : preferences ? candidatePhoto : row.selectedPhotoAssetId ?? null,
      Boolean(row.campaignRevision),
      approvedBrief?.verification === "catalog_context" || Boolean(preferences),
      row.expectedVersion ?? null,
      row.rememberContact === true,
    ],
  );
  return loadCampaign(row.customerId, row.id);
}

const CAPTION_BUSINESS_COLUMNS = `b.name as business_name, b.category as caption_category,
    b.description as caption_description, b.products_services as caption_products_services,
    b.preferred_language as caption_language`;

async function loadCampaign(customerId: string, id: string): Promise<Campaign> {
  const rows = await sql<CampaignRow>(
    `select c.*, ${CAPTION_BUSINESS_COLUMNS}
     from campaigns c
     join businesses b on b.id = c.business_id
     where c.id = $1 and c.customer_id = $2
     limit 1`,
    [id, customerId],
  );
  const campaign = mapCampaign(rows[0]);
  attachArtwork(campaign, await listCreatives(customerId, id));
  const publications = await listPublicationsForCustomer(customerId, [id]);
  campaign.publications = await maybeRefreshInsights(publications.get(id) ?? []);
  return campaign;
}

export async function listCampaignHistory(
  customerId: string,
  businessId: string,
  excludeId?: string,
): Promise<HistoryItem[]> {
  const rows = await sql<{
    id: string;
    product_name: string | null;
    offer: string | null;
    objective: string | null;
    status: CampaignStatus;
    original_prompt: string;
    created_at: string;
  }>(
    excludeId
      ? `select id, product_name, offer, objective, status, original_prompt, created_at
         from campaigns
         where customer_id = $1 and business_id = $2 and id <> $3
         order by updated_at desc
         limit 12`
      : `select id, product_name, offer, objective, status, original_prompt, created_at
         from campaigns
         where customer_id = $1 and business_id = $2
         order by updated_at desc
         limit 12`,
    excludeId ? [customerId, businessId, excludeId] : [customerId, businessId],
  );
  return rows.map((row) => ({
    campaignId: row.id,
    productName: row.product_name,
    offer: row.offer,
    objective: row.objective,
    status: row.status,
    originalPrompt: row.original_prompt,
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

async function readyPlan(input: {
  customerId: string;
  business: Business;
  campaignId: string;
  selectedPhotoAssetId?: string | null;
  facts: CampaignFacts;
  prompt: string;
  history: HistoryItem[];
  reused: string[];
  historyNote?: string;
  language: Language;
  conversation: ChatMessage[];
  paidImageCount: number;
  paidVideoCount: number;
  reportTurn?: TurnSourceReporter;
}): Promise<{
  brief: InterpretedBrief;
  plan: MarketingPlan;
  concepts: ConceptSet;
  conversation: ChatMessage[];
  interpreter: string;
  preferencesChanged?: boolean;
  invalidateBrief?: boolean;
  invalidateCalendar?: boolean;
  expectedVersion?: string | null;
}> {
  const run = await runCampaignMarketingTurn({
    business: input.business,
    campaignId: input.campaignId,
    selectedPhotoAssetId: input.selectedPhotoAssetId,
    text: input.prompt,
    language: input.language,
    history: input.conversation.map((item) => ({ role: item.role, text: item.text })),
    facts: {
      productName: input.facts.productName,
      offer: input.facts.offer,
      objective: input.facts.objective,
      audience: input.facts.audienceNote,
      format: input.facts.formatPreference,
    },
    paidImageCount: input.paidImageCount,
    paidVideoCount: input.paidVideoCount,
  });
  const brief = buildBrief(input.business, input.facts, input.prompt, run.plan.orchestrator);
  if (run.brief?.verification === "catalog_context") {
    brief.productName = run.productNames?.join(" / ") || brief.productName;
    brief.objective = run.brief.objective;
    brief.formatPreference = run.brief.format;
    brief.offer = run.brief.verifiedOffer;
    brief.audienceNote = run.brief.audience;
    brief.mustAppear = run.brief.headline;
  }
  const responseSource = modelResponseSource(run);
  input.reportTurn?.(responseSource, run.reason ?? undefined);
  const agentResponse = { ...message("agent", run.reply), responseSource };
  const conversation = run.concepts.concepts.length >= 1
    ? [
        ...input.conversation,
        agentResponse,
        { ...message("agent", conceptIntro(input.language, run.concepts)), responseSource: "local_action" as const },
      ]
    : [...input.conversation, agentResponse];
  return {
    brief,
    plan: run.plan,
    concepts: run.concepts,
    conversation,
    interpreter: run.plan.orchestrator,
    preferencesChanged: run.preferencesChanged,
    invalidateBrief: run.invalidateBrief,
    invalidateCalendar: run.invalidateCalendar,
    expectedVersion: run.draftVersion,
  };
}

const CAMPAIGN_LIST_COLUMNS = `c.id, c.customer_id, c.business_id, c.status, c.original_prompt,
       c.creative_source, c.product_photo_asset_id, c.product_name, c.offer, c.objective,
       c.format_preference, c.existing_photos_note, c.must_appear, c.audience_note,
       c.concept_set, c.interpreter, c.generation_status, c.generation_note,
       c.paid_image_count, c.paid_video_count, c.created_at, c.updated_at`;

const SAVED_VIDEO = `(exists (
       select 1 from campaign_media_sources s
       where s.campaign_id = c.id and s.customer_id = c.customer_id and s.kind = 'video'
     ) or exists (
       select 1 from fal_generations f where f.campaign_id = c.id and f.customer_id = c.customer_id
         and f.kind = 'video' and f.status = 'completed' and f.request_id is not null
     )) as has_saved_video`;

// Earlier builds saved a decorative placeholder as a finished ad. Preserve
// its file and history while allowing the owner to complete the same brief.
function attachArtwork(campaign: Campaign, items: Campaign["creatives"]) {
  campaign.creatives = items.filter(item => item.provider !== "local");
  if (!campaign.creatives.length && items.length && campaign.generationStatus === "ready") {
    campaign.generationStatus = "not_started";
    campaign.generationNote = "";
  }
}

export async function listCampaigns(customerId: string): Promise<Campaign[]> {
  const rows = await sql<CampaignRow>(
    `select ${CAMPAIGN_LIST_COLUMNS}, b.name as business_name, ${SAVED_VIDEO}
     from campaigns c
     join businesses b on b.id = c.business_id
     where c.customer_id = $1
     order by c.updated_at desc`,
    [customerId],
  );
  const campaigns = rows.map(mapCampaign);
  const ids = campaigns.map((item) => item.id);
  const [publications, creatives] = await Promise.all([
    listPublicationsForCustomer(customerId, ids),
    listCreativesForCustomer(customerId, ids),
  ]);
  for (const campaign of campaigns) {
    campaign.publications = publications.get(campaign.id) ?? [];
    attachArtwork(campaign, creatives.get(campaign.id) ?? []);
  }
  return campaigns;
}

export async function getCampaign(customerId: string, id: string) {
  const rows = await sql<CampaignRow>(
    `select c.*, ${CAPTION_BUSINESS_COLUMNS}, ${SAVED_VIDEO},
       exists (
         select 1 from fal_generations f
         where f.campaign_id = c.id and f.customer_id = c.customer_id
           and f.kind = 'image' and f.status = 'completed'
           and (f.settings->>'assetId' = c.product_photo_asset_id::text
             or f.settings->'assetIds' = c.marketing_plan->'creativeBrief'->'productAssetIds'
             or (f.settings->>'imageMode' = 'text' and c.product_photo_asset_id is null
               and coalesce(c.marketing_plan->'creativeBrief'->'productAssetIds', '[]'::jsonb) = '[]'::jsonb))
           and f.settings ? 'rawStorageKey'
       ) as has_saved_reference
     from campaigns c
     join businesses b on b.id = c.business_id
     where c.id = $1 and c.customer_id = $2
     limit 1`,
    [id, customerId],
  );
  if (!rows[0]) return null;
  const campaign = mapCampaign(rows[0]);
  attachArtwork(campaign, await listCreatives(customerId, id));
  // A finished Reel only needs the creative rows. Importing a missing fal file or
  // refreshing Instagram here can run past the phone proxy and come back as HTML.
  if (process.env.ADPILOT_LOCAL_TEST_MODE !== "full-live" && campaign.generationStatus === "generating" && (await importMissingFalVideo(campaign))) {
    return getCampaign(customerId, id);
  }
  const publications = await listPublicationsForCustomer(customerId, [id]);
  campaign.publications = publications.get(id) ?? [];
  return campaign;
}

export async function startCampaign(input: {
  customerId: string;
  business: Business;
  prompt: string;
  language: Language;
  productPhotoAssetId?: string | null;
  reportTurn?: TurnSourceReporter;
}): Promise<Campaign> {
  const history = await listCampaignHistory(input.customerId, input.business.id);
  const interpreted = await interpretCampaignPrompt({
    prompt: input.prompt,
    business: input.business,
    language: input.language,
  });
  const { facts, reused, historyNote } = reuseFromHistory(interpreted.facts, history, input.prompt);
  const interpreter = interpreted.interpreter;
  const related = relevantHistory(history, input.prompt, facts.productName);
  const historyLine = related.length
    ? input.language === "ar"
      ? ` سأستخدم الملخص السابق لنفس المنتج: ${[related[0].productName, related[0].offer, related[0].objective].filter(Boolean).join(" · ")}.`
      : ` I’ll reuse the earlier brief for the same product: ${[related[0].productName, related[0].offer, related[0].objective].filter(Boolean).join(" · ")}.`
    : historyNote
      ? ` ${historyNote}`
      : "";
  const conversation: ChatMessage[] = [
    greeting(input.language, input.business.name || "your business", historyLine, input.prompt),
    message("customer", customerChatText(input.prompt)),
  ];
  const id = newId();
  let status: CampaignStatus = "drafting";
  let brief: InterpretedBrief | Record<string, never> = {};
  let plan: MarketingPlan | Record<string, never> = emptyPlan(
    { facts, history: related, reusedFromHistory: reused, historyNote },
    [],
  );
  let concepts: ConceptSet | Record<string, never> = emptyConceptSet();
  let nextConversation = conversation;
  let nextInterpreter = interpreter;
  const ready = await readyPlan({
    customerId: input.customerId,
    business: input.business,
    campaignId: id,
    selectedPhotoAssetId: input.productPhotoAssetId,
    facts,
    prompt: input.prompt,
    history,
    reused,
    historyNote,
    language: input.language,
    conversation,
    paidImageCount: 0,
    paidVideoCount: 0,
    reportTurn: input.reportTurn,
  });
  brief = ready.brief;
  plan = ready.plan;
  concepts = ready.concepts;
  nextConversation = ready.conversation;
  nextInterpreter = ready.interpreter;
  if (ready.concepts.concepts.length >= 1 && ready.plan.creativeBrief?.verification === "catalog_context") status = "brief_ready";
  // The structured form already supplies a title, description and format. A
  // local draft is selectable without claiming a verified catalog match.
  if (!concepts.concepts.length && facts.productName &&
      /^Ad title:[ \t]*\S.+$/mi.test(input.prompt) && /^Ad brief:[ \t]*\S.+$/mi.test(input.prompt) &&
      /^Requested format:[ \t]*(image|video|both)\s*$/mi.test(input.prompt) && !ready.plan.creativeBrief) {
    const local = planStrategies({business:input.business,facts,prompt:input.prompt,history});
    concepts = proposeConcepts({business:input.business,facts,plan:ready.plan,strategies:local.strategies});
    concepts.recommendedId = local.recommendedId;
    nextConversation = [...conversation,message("agent",conceptIntro(input.language,concepts))];
    status = "brief_ready";
  }
  const resolvedFacts = resolvedCampaignFacts(facts, ready.plan.creativeBrief, ready.plan.campaignPreferences);
  const photoId = input.productPhotoAssetId || briefPhotoId(ready.plan.creativeBrief);
  await sql(
    `insert into campaigns (
       id, customer_id, business_id, status, original_prompt,
       product_name, offer, objective, format_preference,
       existing_photos_note, must_appear, audience_note, conversation, interpreted_brief, marketing_plan, interpreter, concept_set, creative_source, product_photo_asset_id
     ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16,$17::jsonb,$18,$19)`,
    [
      id,
      input.customerId,
      input.business.id,
      status,
      input.prompt,
      ready.plan.creativeBrief?.verification === "catalog_context" ? ready.brief.productName : resolvedFacts.productName,
      resolvedFacts.offer,
      resolvedFacts.objective,
      resolvedFacts.formatPreference,
      resolvedFacts.existingPhotosNote,
      resolvedFacts.mustAppear,
      resolvedFacts.audienceNote,
      JSON.stringify(nextConversation),
      JSON.stringify(brief),
      JSON.stringify(plan),
      nextInterpreter,
      JSON.stringify(concepts),
      photoId ? "photo" : "generated",
      photoId,
    ],
  );
  return loadCampaign(input.customerId, id);
}

export async function continueCampaign(input: {
  campaign: Campaign;
  business: Business;
  text: string;
  skip: boolean;
  skipRemaining?: boolean;
  selectedPhotoAssetId?: string;
  language: Language;
  reportTurn?: TurnSourceReporter;
}): Promise<Campaign> {
  const revising = input.campaign.status === "brief_ready";
  if (!revising && input.campaign.status !== "drafting") return input.campaign;
  const facts = {
    productName: input.campaign.productName,
    offer: input.campaign.offer,
    objective: input.campaign.objective,
    formatPreference: input.campaign.formatPreference,
    existingPhotosNote: input.campaign.existingPhotosNote,
    mustAppear: input.campaign.mustAppear,
    audienceNote: input.campaign.audienceNote,
  };
  const fields = campaignFields(input.campaign.originalPrompt);
  const awaiting = awaitingFromFacts(facts, input.campaign.originalPrompt);
  const field = fields.find((item) => item.key === awaiting);
  const conversation = [...input.campaign.conversation];
  const userText = input.text.trim();

  if (!input.skip && !input.skipRemaining && userText && !isSkip(userText)) {
    if (!userText || input.skip || input.skipRemaining) return input.campaign;
    conversation.push(message("customer", userText));
    const ready = await readyPlan({
      business: input.business,
      customerId: input.campaign.customerId,
      campaignId: input.campaign.id,
      selectedPhotoAssetId: input.selectedPhotoAssetId ?? input.campaign.productPhotoAssetId,
      facts,
      prompt: userText,
      history: [],
      reused: input.campaign.marketingPlan?.reusedFromHistory ?? [],
      language: input.language,
      conversation,
      paidImageCount: input.campaign.paidImageCount,
      paidVideoCount: input.campaign.paidVideoCount,
      reportTurn: input.reportTurn,
    });
    const validated = ready.concepts.concepts.length > 0 && ready.plan.creativeBrief?.verification === "catalog_context";
    if (!validated && !ready.plan.contentCalendar && !ready.preferencesChanged && !input.selectedPhotoAssetId) {
      await sql(`update campaigns set conversation = $3::jsonb, updated_at = now()
        where id = $1 and customer_id = $2 and status in ('drafting','brief_ready')
          and ($4::timestamptz is null or updated_at = $4::timestamptz)`,
      [input.campaign.id, input.campaign.customerId, JSON.stringify(ready.conversation), ready.expectedVersion ?? null]);
      return loadCampaign(input.campaign.customerId, input.campaign.id);
    }
    return persist({
      id: input.campaign.id,
      customerId: input.campaign.customerId,
      status: validated || (revising && !ready.invalidateBrief) ? "brief_ready" : "drafting",
      originalPrompt: input.campaign.originalPrompt,
      facts,
      ...ready,
      plan: {
        ...ready.plan,
        campaignPreferences: ready.plan.campaignPreferences ?? input.campaign.marketingPlan?.campaignPreferences,
        creativeBrief: ready.plan.creativeBrief ?? (ready.invalidateBrief ? null : input.campaign.marketingPlan?.creativeBrief),
        contentCalendar: ready.plan.contentCalendar ?? (ready.invalidateCalendar ? null : input.campaign.marketingPlan?.contentCalendar),
      },
      conceptSet: validated || ready.invalidateBrief ? ready.concepts : undefined,
      campaignRevision: revising,
      selectedPhotoAssetId: input.selectedPhotoAssetId,
    });
  }

  const history = await listCampaignHistory(
    input.campaign.customerId,
    input.business.id,
    input.campaign.id,
  );

  if (input.skipRemaining && facts.productName && facts.objective) {
    conversation.push(
      message("customer", input.language === "ar" ? "تخطي الباقي" : "Skip remaining", undefined, true),
    );
    const ready = await readyPlan({
      customerId: input.campaign.customerId,
      business: input.business,
      campaignId: input.campaign.id,
      selectedPhotoAssetId: input.campaign.productPhotoAssetId,
      facts,
      prompt: input.campaign.originalPrompt,
      history,
      reused: input.campaign.marketingPlan?.reusedFromHistory ?? [],
      historyNote: input.campaign.marketingPlan?.historyNote,
      language: input.language,
      conversation,
      paidImageCount: input.campaign.paidImageCount,
      paidVideoCount: input.campaign.paidVideoCount,
      reportTurn: input.reportTurn,
    });
    return persist({
      id: input.campaign.id,
      customerId: input.campaign.customerId,
      status: ready.concepts.concepts.length >= 1 && ready.plan.creativeBrief?.verification === "catalog_context" ? "brief_ready" : "drafting",
      originalPrompt: input.campaign.originalPrompt,
      facts,
      conversation: ready.conversation,
      brief: ready.brief,
      plan: ready.plan,
      conceptSet: ready.concepts,
      interpreter: ready.interpreter,
    });
  }

  if (!field) {
    if (userText && !input.skip) conversation.push(message("customer", userText));
    const ready = await readyPlan({
      customerId: input.campaign.customerId,
      business: input.business,
      campaignId: input.campaign.id,
      selectedPhotoAssetId: input.campaign.productPhotoAssetId,
      facts,
      prompt: input.campaign.originalPrompt,
      history,
      reused: input.campaign.marketingPlan?.reusedFromHistory ?? [],
      historyNote: input.campaign.marketingPlan?.historyNote,
      language: input.language,
      conversation,
      paidImageCount: input.campaign.paidImageCount,
      paidVideoCount: input.campaign.paidVideoCount,
      reportTurn: input.reportTurn,
    });
    return persist({
      id: input.campaign.id,
      customerId: input.campaign.customerId,
      status: ready.concepts.concepts.length >= 1 && ready.plan.creativeBrief?.verification === "catalog_context" ? "brief_ready" : "drafting",
      originalPrompt: input.campaign.originalPrompt,
      facts,
      conversation: ready.conversation,
      brief: ready.brief,
      plan: ready.plan,
      conceptSet: ready.concepts,
      interpreter: ready.interpreter,
    });
  }

  conversation.push(
    message(
      "customer",
      input.skip ? (input.language === "ar" ? "تخطي" : "Skip") : userText,
      field.key,
      input.skip,
    ),
  );

  let nextFacts = facts;
  if (input.skip || isSkip(userText)) {
    if (field.required) {
      conversation.push(
        message(
          "agent",
          input.language === "ar" ? "نحتاج هذه المعلومة للمتابعة." : "We need this to continue.",
          field.key,
        ),
      );
      return persist({
        id: input.campaign.id,
        customerId: input.campaign.customerId,
        status: "drafting",
        originalPrompt: input.campaign.originalPrompt,
        facts,
        conversation,
        brief: {},
        plan: {},
        interpreter: input.campaign.interpreter,
      });
    }
  } else {
    nextFacts = applyFieldAnswer(facts, field, userText);
  }

  const ready = await readyPlan({
    customerId: input.campaign.customerId,
    business: input.business,
    campaignId: input.campaign.id,
    selectedPhotoAssetId: input.campaign.productPhotoAssetId,
    facts: nextFacts,
    prompt: userText || input.campaign.originalPrompt,
    history,
    reused: input.campaign.marketingPlan?.reusedFromHistory ?? [],
    historyNote: input.campaign.marketingPlan?.historyNote,
    language: input.language,
    conversation,
    paidImageCount: input.campaign.paidImageCount,
    paidVideoCount: input.campaign.paidVideoCount,
    reportTurn: input.reportTurn,
  });
  return persist({
    id: input.campaign.id,
    customerId: input.campaign.customerId,
    status: ready.concepts.concepts.length >= 1 && ready.plan.creativeBrief?.verification === "catalog_context" ? "brief_ready" : "drafting",
    originalPrompt: input.campaign.originalPrompt,
    facts: nextFacts,
    conversation: ready.conversation,
    brief: ready.brief,
    plan: ready.plan,
    conceptSet: ready.concepts,
    interpreter: ready.interpreter,
  });
}

export async function chooseConcept(input: {
  campaign: Campaign;
  conceptId?: string;
  useRecommended?: boolean;
  language: Language;
}): Promise<Campaign | { error: string; status: number }> {
  if (input.campaign.status !== "brief_ready") {
    return { error: "Concepts can be chosen while the brief is ready", status: 409 };
  }
  const set = input.campaign.conceptSet;
  if (!set || set.concepts.length < 1) {
    return { error: "Concepts are not ready yet", status: 409 };
  }
  const chosenBy: "customer" | "ai" = input.useRecommended ? "ai" : "customer";
  const selectedId = (
    input.useRecommended ? set.recommendedId : input.conceptId
  ) as ConceptId | "";
  const picked = set.concepts.find((item) => item.id === selectedId);
  if (!picked) return { error: "Unknown concept", status: 400 };
  const next: ConceptSet = { ...set, selectedId: picked.id, chosenBy };
  const conversation = [
    ...input.campaign.conversation,
    message(
      "customer",
      chosenBy === "ai"
        ? input.language === "ar"
          ? "استخدم الاتجاه الذي توصي به"
          : "Use the recommended concept"
        : input.language === "ar"
          ? `أختار: ${picked.title}`
          : `Use ${picked.title}`,
    ),
    message(
      "agent",
      input.language === "ar"
        ? `تم حفظ «${picked.title}». راجع الملخص ثم أكّد. لن نولّد وسائط الآن.`
        : `Saved “${picked.title}”. Review the brief, then confirm. No media will be generated yet.`,
    ),
  ];
  return persist({
    id: input.campaign.id,
    customerId: input.campaign.customerId,
    status: "brief_ready",
    originalPrompt: input.campaign.originalPrompt,
    facts: {
      productName: input.campaign.productName,
      offer: input.campaign.offer,
      objective: input.campaign.objective,
      formatPreference: input.campaign.formatPreference,
      existingPhotosNote: input.campaign.existingPhotosNote,
      mustAppear: input.campaign.mustAppear,
      audienceNote: input.campaign.audienceNote,
    },
    conversation,
    brief: input.campaign.interpretedBrief,
    plan: input.campaign.marketingPlan ?? {},
    conceptSet: next,
    interpreter: input.campaign.interpreter,
  });
}

export async function confirmCampaign(customerId: string, campaign: Campaign, business: Business, contact: import("../ad-contact").AdContact, remember: boolean) {
  const facts = {
    productName: campaign.productName,
    offer: campaign.offer,
    objective: campaign.objective,
    formatPreference: campaign.formatPreference,
    existingPhotosNote: campaign.existingPhotosNote,
    mustAppear: campaign.mustAppear,
    audienceNote: campaign.audienceNote,
  };
  if (!campaign.conceptSet?.selectedId) {
    return { error: "Pick a concept before confirming", status: 409 as const };
  }
  const history = await listCampaignHistory(customerId, business.id, campaign.id);
  const ready = campaign.marketingPlan?.framework || campaign.marketingPlan?.creativeBrief
    ? {
        brief: buildBrief(business, facts, campaign.originalPrompt, campaign.interpreter),
        plan: campaign.marketingPlan,
        interpreter: campaign.interpreter,
        concepts: campaign.conceptSet,
      }
    : await readyPlan({
        customerId,
        business,
        campaignId: campaign.id,
        facts,
        prompt: campaign.originalPrompt,
        history,
        reused: campaign.marketingPlan?.reusedFromHistory ?? [],
        language: business.preferredLanguage,
        selectedPhotoAssetId: campaign.productPhotoAssetId,
        conversation: campaign.conversation,
        paidImageCount: campaign.paidImageCount,
        paidVideoCount: campaign.paidVideoCount,
      }).then((row) => ({
        brief: row.brief,
        plan: row.plan,
        interpreter: row.interpreter,
        concepts: campaign.conceptSet ?? row.concepts,
      }));
  const picked = campaign.conceptSet.concepts.find((item) => item.id === campaign.conceptSet?.selectedId);
  const arabic = business.preferredLanguage === "ar";
  const next = campaignState({ ...campaign, status: "confirmed", marketingPlan: ready.plan }, await hasPaidGenerationApproval(customerId));
  const conversation = [
    ...campaign.conversation,
    message("customer", arabic ? "تأكيد الموجز" : "Confirm brief"),
    message("agent", `${arabic
      ? `حفظت موجز الحملة وفكرة «${picked?.title ?? "الإعلان"}».`
      : `I saved the campaign brief and the “${picked?.title ?? "selected"}” concept.`} ${campaignStateReply(next, arabic ? "ar" : "en")}`),
  ];
  const saved = await persist({
    id: campaign.id,
    customerId,
    status: "confirmed",
    originalPrompt: campaign.originalPrompt,
    facts,
    conversation,
    brief: ready.brief,
    plan: { ...ready.plan, adContact: contact },
    rememberContact: remember,
    campaignRevision: true,
    conceptSet: ready.concepts,
    interpreter: ready.interpreter,
  });
  await rememberConfirmedBrief({
    customerId,
    businessId: business.id,
    campaignId: campaign.id,
    businessName: business.name,
    productName: facts.productName,
    offer: facts.offer,
    objective: facts.objective,
    formatPreference: facts.formatPreference,
    prompt: campaign.originalPrompt,
    hypotheses: ready.plan.hypotheses ?? [],
    conceptTitle: picked?.title,
    conceptChosenBy: campaign.conceptSet.chosenBy,
  });
  return saved;
}

export { emptyFacts };
