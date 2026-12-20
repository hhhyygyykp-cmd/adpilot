import "server-only";
import { assistantOnly } from "./ad-contact";
import sharp from "sharp";
import { loadOwnedImages } from "../media/brand-assets";

import { newId } from "../crypto";
import { isoTimestamp } from "../db-recovery";
import { parseJson, sql } from "../db";
import type {
  BrandColors,
  Business,
  BusinessAsset,
  BusinessOnboardingState,
  ChatMessage,
  AssistantPreferences,
  Language,
} from "../types";
import { recoverImageSubject } from "../agent/draft-store";
import { describedItem, asksForCampaignProgress, asksForDraftLocation, requestsAdGeneration } from "../agent/marketing-contract";
import { nativeAssistantToolsForTurn, runBusinessMarketingTurn } from "../agent/marketing-server";
import { modelResponseSource, statedPreferredName, type TurnSourceReporter } from "../agent/conversation-turn";
import type { ConversationSource, ReferencePreviewRequest } from "../types";
import { findSavedAdPreviews, generateReferencePreview } from "./creatives";
import { getCampaign } from "./campaigns";
import { campaignState, campaignStateContext, campaignStateReply, replyContradictsCampaign } from "../agent/campaign-state";
import { hasPaidGenerationApproval } from "../paid-generation";
import { ChatWaitError } from "../agent/chat-wait";
import { extractBusinessDetails, fallbackBusinessReply, isHelpRequest, isMarketingRequest, planBusinessTurn, providerNotice, recoverMissedFacts } from "../conversation/business-agent";
import { isAffirmation } from "../conversation/business-sense";
import {
  BUSINESS_FIELDS,
  isSkip,
  message,
  nextMissing,
  questionText,
} from "../conversation/engine";

type BusinessRow = {
  id: string;
  customer_id: string;
  name: string;
  category: string;
  description: string;
  products_services: string;
  target_customers: string;
  location: string;
  website: string;
  public_contact: string;
  brand_personality: string;
  marketing_goals: string;
  brand_colors: unknown;
  preferred_language: Language;
  is_active: boolean;
  onboarding_complete: boolean;
  personal_workspace: boolean;
  onboarding_state: unknown;
  assistant_preferences?: unknown;
  created_at: string;
  updated_at: string;
};

function mapBusiness(row: BusinessRow): Business {
  const state = parseJson<Partial<BusinessOnboardingState>>(row.onboarding_state, {}) ?? {};
  return {
    id: row.id,
    customerId: row.customer_id,
    name: row.name,
    category: row.category,
    description: row.description,
    productsServices: row.products_services,
    targetCustomers: row.target_customers,
    location: row.location,
    website: row.website,
    publicContact: row.public_contact,
    brandPersonality: row.brand_personality,
    marketingGoals: row.marketing_goals,
    brandColors: parseJson<BrandColors>(row.brand_colors, {}),
    preferredLanguage: row.preferred_language,
    isActive: row.is_active,
    onboardingComplete: row.onboarding_complete,
    personalWorkspace: row.personal_workspace,
    assistantPreferences: assistantOnly(parseJson<AssistantPreferences>(row.assistant_preferences, {})),
    onboardingState: {
      ...state,
      messages: Array.isArray(state.messages) ? state.messages : [],
      awaiting: state.awaiting === undefined ? (row.onboarding_complete ? null : "name") : state.awaiting,
    },
    createdAt: isoTimestamp(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: isoTimestamp(row.updated_at) ?? new Date(0).toISOString(),
  };
}

export async function listBusinesses(customerId: string): Promise<Business[]> {
  const rows = await sql<BusinessRow>(
    `select * from businesses where customer_id = $1 and personal_workspace = false order by is_active desc, updated_at desc`,
    [customerId],
  );
  const businesses = rows.map(mapBusiness);
  const counts = await sql<{ business_id: string; kind: string; n: string }>(
    `select business_id, kind, count(*)::text as n
     from business_assets where customer_id = $1
     group by business_id, kind`,
    [customerId],
  );
  const map = new Map<string, { logo: number; productPhoto: number }>();
  for (const row of counts) {
    const current = map.get(row.business_id) ?? { logo: 0, productPhoto: 0 };
    if (row.kind === "logo") current.logo = Number(row.n);
    if (row.kind === "product_photo") current.productPhoto = Number(row.n);
    map.set(row.business_id, current);
  }
  return businesses.map((business) => ({
    ...business,
    assetCounts: map.get(business.id) ?? { logo: 0, productPhoto: 0 },
  }));
}

async function withAssetCounts(business: Business): Promise<Business> {
  const counts = await sql<{ kind: string; n: string }>(
    `select kind, count(*)::text as n from business_assets where business_id = $1 group by kind`,
    [business.id],
  );
  const assetCounts = { logo: 0, productPhoto: 0 };
  for (const row of counts) {
    if (row.kind === "logo") assetCounts.logo = Number(row.n);
    if (row.kind === "product_photo") assetCounts.productPhoto = Number(row.n);
  }
  return { ...business, assetCounts };
}

export async function getBusiness(customerId: string, id: string) {
  const rows = await sql<BusinessRow>(
    `select * from businesses where id = $1 and customer_id = $2 limit 1`,
    [id, customerId],
  );
  return rows[0] ? withAssetCounts(mapBusiness(rows[0])) : null;
}

export async function getActiveBusiness(customerId: string) {
  const rows = await sql<BusinessRow>(
    `select * from businesses where customer_id = $1 and is_active = true and personal_workspace = false limit 1`,
    [customerId],
  );
  if (rows[0]) return withAssetCounts(mapBusiness(rows[0]));
  const any = await sql<BusinessRow>(
    `select * from businesses where customer_id = $1 and personal_workspace = false order by updated_at desc limit 1`,
    [customerId],
  );
  return any[0] ? withAssetCounts(mapBusiness(any[0])) : null;
}

export async function startBusiness(
  customerId: string,
  language: Language,
): Promise<Business> {
  const existing = await sql<{ n: string }>(
    `select count(*)::text as n from businesses where customer_id = $1 and personal_workspace = false`,
    [customerId],
  );
  const first = Number(existing[0]?.n ?? 0) === 0;
  const id = newId();
  const intro = {
    ar: "أخبرني عن عملك بكلماتك: ما اسمه، وماذا تقدم؟ يمكنني أيضاً مساعدتك بأفكار التسويق.",
    en: "Tell me about your business in your own words: what is it called and what do you offer? I can also help with marketing ideas.",
    zh: "请介绍一下您的业务。商家名称是什么，提供哪些产品或服务？",
    es: "Cuéntame sobre tu negocio. ¿Cómo se llama y qué ofreces?",
    fr: "Parlez-moi de votre entreprise. Comment s’appelle-t-elle et que proposez-vous ?",
    ur: "اپنے کاروبار کے بارے میں بتائیں۔ اس کا نام کیا ہے اور آپ کیا پیش کرتے ہیں؟",
  }[language];
  const state: BusinessOnboardingState = {
    messages: [message("agent", intro, "name")],
    awaiting: "name",
  };
  const rows = await sql<BusinessRow>(
    `insert into businesses (
       id, customer_id, is_active, preferred_language, onboarding_state
     ) values ($1, $2, $3, $4, $5::jsonb)
     returning *`,
    [id, customerId, first, language, JSON.stringify(state)],
  );
  if (first) {
    await sql(
      `update businesses set is_active = false where customer_id = $1 and id <> $2`,
      [customerId, id],
    );
  }
  return mapBusiness(rows[0]);
}

export async function findPersonalWorkspace(customerId: string) {
  const rows = await sql<BusinessRow>(
    `select * from businesses where customer_id = $1 and personal_workspace = true limit 1`,
    [customerId],
  );
  return rows[0] ? withAssetCounts(mapBusiness(rows[0])) : null;
}

export async function ensurePersonalWorkspace(customer: {
  id: string;
  name: string;
  preferredLanguage: Language;
}, options?: { unnamed?: boolean }) {
  const id = newId();
  const name = options?.unnamed ? "" : customer.name.trim().slice(0, 120) || "Personal";
  const rows = await sql<BusinessRow>(
    `insert into businesses (
       id, customer_id, name, preferred_language, is_active, onboarding_complete, onboarding_state, personal_workspace
     ) values ($1, $2, $3, $4, false, true, $5::jsonb, true)
     on conflict (customer_id) where personal_workspace
     do update set
       name = case when businesses.name <> '' then businesses.name else excluded.name end,
       is_active = false,
       onboarding_complete = true,
       updated_at = now()
     returning *`,
    [
      id,
      customer.id,
      name,
      customer.preferredLanguage,
      JSON.stringify({ messages: [], awaiting: null }),
    ],
  );
  return withAssetCounts(mapBusiness(rows[0]));
}

function valuesFromBusiness(business: Business): Record<string, unknown> {
  return {
    name: business.name,
    category: business.category,
    productsServices: business.productsServices,
    description: business.description,
    targetCustomers: business.targetCustomers,
    location: business.location,
    website: business.website,
    publicContact: business.publicContact,
    brandPersonality: business.brandPersonality,
    marketingGoals: business.marketingGoals,
    brandColors:
      Object.keys(business.brandColors).length > 0 ? business.brandColors : "",
    preferredLanguage: business.preferredLanguage,
  };
}

function applyBusinessAnswer(business: Business, fieldKey: string, text: string): Business {
  const next = { ...business };
  switch (fieldKey) {
    case "name":
      next.name = text.trim();
      break;
    case "category":
      next.category = text.trim();
      break;
    case "productsServices":
      next.productsServices = text.trim();
      break;
    case "description":
      next.description = text.trim();
      break;
    case "targetCustomers":
      next.targetCustomers = text.trim();
      break;
    case "location":
      next.location = text.trim();
      break;
    case "website":
      next.website = text.trim();
      break;
    case "publicContact":
      next.publicContact = text.trim();
      break;
    case "brandPersonality":
      next.brandPersonality = text.trim();
      break;
    case "marketingGoals":
      next.marketingGoals = text.trim();
      break;
    case "brandColors": {
      const hexes = text.match(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g) ?? [];
      next.brandColors = {
        primary: hexes[0],
        secondary: hexes[1],
        accent: hexes[2] ?? text.trim(),
      };
      if (!hexes.length) next.brandColors = { primary: text.trim() };
      break;
    }
    case "preferredLanguage": {
      const lower = text.toLowerCase();
      if (/中文|汉语|普通话|chinese|chinois|chino|صيني|چینی|^zh$/.test(lower)) next.preferredLanguage = "zh";
      else if (/español|spanish|espagnol|إسبان|اسپین|^es$/.test(lower)) next.preferredLanguage = "es";
      else if (/français|french|francés|فرنس|^fr$/.test(lower)) next.preferredLanguage = "fr";
      else if (/اردو|أوردو|اوردو|urdu|^ur$/.test(lower)) next.preferredLanguage = "ur";
      else if (/arab|عر|^ar$/.test(lower)) next.preferredLanguage = "ar";
      else if (/english|anglais|inglés|انجلي|إنجلي|انگریزی|^en$/.test(lower)) next.preferredLanguage = "en";
      break;
    }
    default:
      break;
  }
  return next;
}


async function loadActiveCampaign(business: Business) {
  const id = business.onboardingState.marketingDraftId;
  const campaign = id && /^[\da-f-]{36}$/i.test(id) ? await getCampaign(business.customerId, id) : null;
  return campaign?.businessId === business.id ? campaign : null;
}

export async function replyAsBusinessAgent(input: {
  business: Business;
  messages: ChatMessage[];
  text: string;
  language: Language;
  fallbackField?: string;
  conversationId?: string;
  customerName?: string;
  selectedPhotoAssetId?: string;
  selectedCatalogProductId?: string;
  reportTurn?: TurnSourceReporter;
}): Promise<Business> {
  const messages = [...input.messages, message("customer", input.text)];
  const query = input.text.trim();
  const persist = input.conversationId ? async (business: Business) => business : persistBusiness;
  const arabic = input.language === "ar";
  const fullLive = process.env.ADPILOT_LOCAL_TEST_MODE === "full-live";
  const assistant = Boolean(input.conversationId || input.business.personalWorkspace);
  const native = nativeAssistantToolsForTurn(process.env, true);
  const lastReply = input.messages.at(-1);
  const lastCustomer = input.messages.findLast(({ role }) => role === "customer")?.text ?? "";
  const activeCampaign = await loadActiveCampaign(input.business);
  const campaign = activeCampaign
    ? campaignState(activeCampaign, await hasPaidGenerationApproval(input.business.customerId))
    : null;
  const choosingNewInput = Boolean(input.selectedPhotoAssetId || input.selectedCatalogProductId);
  const replyLanguage: Language = /\p{Script=Han}/u.test(query) ? "zh"
    : /[ٹڈڑںھےپچگژ]/u.test(query) || (input.language === "ur" && /\p{Script=Arabic}/u.test(query)) ? "ur"
    : /\p{Script=Arabic}/u.test(query) ? "ar"
    : input.language === "ar" && /[a-z]/i.test(query) ? "en" : input.language;
  const shouldResume = /^(?:كم[ّ]?ل|تابع|اكمل|أكمل|continue|resume)[.؟! ]*$/iu.test(query);
  const naming = /^(?:اسمها|اسمه|اسمهم|المارك[ةه]|اسم المنتج|(?:the )?(?:brand|name) is)\s+/iu.test(query);
  const progress = asksForCampaignProgress(query);
  if (input.conversationId && activeCampaign && campaign && !choosingNewInput &&
      activeCampaign.mediaQuote.imageBlocker === "needs_subject" &&
      (shouldResume || naming || progress) && !activeCampaign.creatives.length) {
    const brief = activeCampaign.marketingPlan?.creativeBrief;
    if (brief && !brief.subject && brief.format === "image" && !activeCampaign.productName) {
      const turns = messages.filter(m=>m.role==="customer" && !m.skipped).map(m=>m.text);
      const subject = describedItem(turns,[brief.concept,brief.artDirection,brief.headline,brief.caption].join(" "));
      if (subject && (shouldResume || naming || requestsAdGeneration(query))) {
        const saved = await recoverImageSubject(sql, input.business.customerId, input.business.id,
          input.conversationId, activeCampaign.id, brief, subject);
        const updated = await getCampaign(input.business.customerId, activeCampaign.id);
        if (updated && updated.businessId === input.business.id) {
          const state = campaignState(updated, await hasPaidGenerationApproval(input.business.customerId));
          const label = saved && state.subject === subject.name
            ? replyLanguage === "ar" ? `حفظت «${subject.name}» في نفس الموجز. ` : `I saved “${subject.name}” in this brief. `
            : "";
          input.reportTurn?.("local_action", saved ? "subject_recovered" : "campaign_status");
          return persist({ ...input.business, onboardingState: {
            ...input.business.onboardingState, pendingQuestion: null,
            messages: [...messages, { ...message("agent", label + campaignStateReply(state, replyLanguage)),
              reviewCampaignId: state.id, responseSource: "local_action" }],
          } }, input.business.onboardingComplete);
        }
      }
      if (subject && progress) {
        input.reportTurn?.("local_action", "subject_review");
        const reply = replyLanguage === "ar"
          ? `الموجز محفوظ. اكتب «كمّل» لأربطه بـ«${subject.name}» وأعرضه للمراجعة قبل التوليد.`
          : `Your brief is saved. Say “continue” to add “${subject.name}” and review it before generation.`;
        return persist({ ...input.business, onboardingState: { ...input.business.onboardingState,
          messages: [...messages, { ...message("agent",reply), reviewCampaignId: campaign.id, responseSource: "local_action" }],
        } }, input.business.onboardingComplete);
      }
    }
  }
  if (campaign && campaign.stage !== "drafting" && !choosingNewInput &&
      ((!native && progress) || /^(?:وينه|وينها|فينه|فينها)[؟!? ]*$/u.test(query) || (shouldResume && campaign.stage === "review_brief"))) {
    input.reportTurn?.("local_action", "campaign_status");
    return persist({ ...input.business, onboardingState: {
      ...input.business.onboardingState, pendingQuestion: null,
      messages: [...messages, { ...message("agent", campaignStateReply(campaign, replyLanguage)), reviewCampaignId: campaign.id, responseSource: "local_action" }],
    } }, input.business.onboardingComplete);
  }
  const locateDraft = asksForDraftLocation(query) && (
    Boolean(lastReply?.reviewCampaignId) ||
    /\b(?:draft|quoted cost|review image quote)\b|مسود[ةه]|تكلف[ةه]/iu.test(lastReply?.text ?? "") &&
      (requestsAdGeneration(lastCustomer) || /\bdraft\b|مسود[ةه]/iu.test(query))
  );
  if (!native && locateDraft && !campaign) {
    input.reportTurn?.("local_action", "no_ad_draft");
    return persist({ ...input.business, onboardingState: {
      ...input.business.onboardingState, pendingQuestion: null,
      messages: [...messages, { ...message("agent", arabic
        ? "ما في مسودة إعلان محفوظة في هذه المحادثة. احكي لي شو بدك تعلن عنه حتى أجهّزها هون."
        : "There’s no saved ad draft in this conversation yet. Tell me what you’d like to advertise and I’ll prepare it here."), responseSource: "local_action" }],
    } }, input.business.onboardingComplete);
  }
  const previousAds = /^(?:(?:please )?(?:show|find|view) (?:me )?(?:my |the )?(?:previous|past|older|saved) ads|(?:اعرض|ورجيني|فرجيني|وين) (?:إعلاناتي|اعلاناتي|الإعلانات السابقة|الاعلانات السابقة|الإعلانات المحفوظة))/iu.test(query);
  const retrieveAd = /^(?:(?:please )?(?:where(?:'s| is) (?:my|the)|(?:show|find|view) (?:me )?(?:my|the|our)) (?:latest |saved |finished )?(?:ad|advertisement)\b|(?:وين|أين|اين|ورجيني|فرجيني|اعرض) (?:لي )?(?:إعلاني|اعلاني|الإعلان|الاعلان))/iu.test(query);
  const reviseSavedCopy = /^(?:(?:please )?(?:edit|change|revise|shorten) (?:the |my )?(?:headline|ad text|ad copy|typography)\b|(?:عد[ّ]?ل|غي[ّ]?ر|اختصر) (?:لي )?(?:عنوان الإعلان|نص الإعلان|خط الإعلان|تنسيق الإعلان))/iu.test(query);
  const hasActiveDraft = reviseSavedCopy && input.business.onboardingState.marketingDraftId
    ? (await sql<{ status: string }>(
      "select status from campaigns where id = $1 and customer_id = $2 and business_id = $3",
      [input.business.onboardingState.marketingDraftId, input.business.customerId, input.business.id],
    ))[0]?.status : null;
  const namesSavedAd = /\b(?:saved|finished|latest)\b|المحفوظ/iu.test(query);
  if (!native && (previousAds || retrieveAd && (!campaign || namesSavedAd) || reviseSavedCopy && (!hasActiveDraft || hasActiveDraft === "confirmed"))) {
    const business = input.business;
    const ads = await findSavedAdPreviews(business.customerId, business.id, previousAds ? 8 : 1);
    const reply = ads.length
      ? previousAds ? (arabic ? "هاي معاينات إعلاناتك المحفوظة." : "Here are your saved ad previews.")
        : reviseSavedCopy
          ? (arabic ? "افتح «تعديل النص والتنسيق» لتعديل النسخة المحفوظة." : "Open Edit text and typography to revise the saved ad.")
          : (arabic ? "هاي آخر معاينة محفوظة لإعلانك." : "Here’s your latest saved ad preview.")
      : (arabic ? "ما لقيت معاينة إعلان محفوظة يمكن فتحها لهالعمل." : "I couldn’t find a saved ad preview I can open for this workspace.");
    input.reportTurn?.("local_action", "saved_ad_lookup");
    return persist({
      ...business,
      onboardingState: { ...business.onboardingState, messages: [
        ...messages, { ...message("agent", reply), ...(ads.length ? { advertisements: ads } : {}),
          ...(!ads.length && campaign ? { reviewCampaignId: campaign.id } : {}), responseSource: "local_action" },
      ] },
    }, business.onboardingComplete);
  }
  const renderSavedAd = async (business: Business, id: string, request: Extract<ReferencePreviewRequest, { action: "render" }>) => {
    const current = await getCampaign(business.customerId, id);
    if (!current || current.businessId !== business.id || !current.hasSavedReference || current.marketingPlan?.campaignPreferences?.pendingVisualRevision) return false;
    const previous = current.creatives[0]?.id;
    if (!previous) return false;
    const result = await generateReferencePreview({ campaign: current, business, request });
    if (result.status !== "review_required") return false;
    const updated = await getCampaign(business.customerId, id);
    return Boolean(updated?.creatives[0] && updated.creatives[0].id !== previous);
  };
  const runAgent = (business: Business) => runBusinessMarketingTurn({
    business,
    conversationId: input.conversationId,
    customerName: input.customerName,
    selectedPhotoAssetId: input.selectedPhotoAssetId,
    selectedCatalogProductId: input.selectedCatalogProductId,
    text: input.text,
    language: assistant || native ? replyLanguage : input.language,
    readCampaignState: async (id) => {
      const [current, approval, version] = await Promise.all([
        getCampaign(business.customerId, id), hasPaidGenerationApproval(business.customerId),
        sql<{ revision: string }>("select updated_at::text as revision from campaigns where id = $1 and customer_id = $2 and business_id = $3",
          [id, business.customerId, business.id]),
      ]);
      return current?.businessId === business.id && version[0] ? { ...campaignState(current, approval), revision: version[0].revision } : null;
    },
    readSavedAds: () => findSavedAdPreviews(business.customerId, business.id, 8),
    inspectReferences: async (ids) => {
      const photos = await loadOwnedImages(business.customerId, business.id, ids.slice(0, 4), "product_photo");
      return Promise.all(photos.map(async (photo, index) => {
        const { width, height, format } = await sharp(photo, { limitInputPixels: 48_000_000 }).metadata();
        if (!width || !height || !format) throw new Error("invalid_reference");
        return { id: ids[index], width, height, format };
      }));
    },
    writePreference: async (field, value) => {
      const allowed = ["preferredName", "objective", "audience", "voice", "noOffers"];
      if (!allowed.includes(field) || typeof value === "string" && value.length > (field === "preferredName" ? 80 : 200)) return null;
      const [row] = await sql<{ assistant_preferences: AssistantPreferences }>(
        `update businesses set assistant_preferences = assistant_preferences || $3::jsonb
         where id = $1 and customer_id = $2 returning assistant_preferences`,
        [business.id, business.customerId, JSON.stringify({ [field]: value })],
      );
      return row?.assistant_preferences ? assistantOnly(row.assistant_preferences) : null;
    },
    renderCopy: (id, brief, fields = ["headline", "supportingCopy"]) => renderSavedAd(business, id, {
      action: "render", ...(fields.includes("headline") ? { headline: brief.headline ?? undefined } : {}),
      ...(fields.includes("supportingCopy") ? { supportingCopy: brief.supportingCopy ?? "" } : {}),
    }),
    renderTypography: (id, typography) => renderSavedAd(business, id, { action: "render", typography }),
    history: input.messages.map((item) => ({ role: item.role, text: item.text })),
    activeCampaign: campaign ? campaignStateContext(campaign) : null,
  });
  let next = { ...input.business };
  if (fullLive || assistant) {
    // A short answer names the subject of this thread, not a new workspace default.
    // Only explicit profile statements (e.g. "we sell ...") can update the workspace.
    const stated = extractBusinessDetails(query);
    delete stated.marketingGoals; // "I want an ad" is a request, not a durable marketing goal.
    if (next.productsServices && !/products?|services?|المنتجات|الخدمات/iu.test(query)) delete stated.productsServices;
    for (const [key, value] of Object.entries(stated)) next = applyBusinessAnswer(next, key, value);
    const contextual = { ...next };
    if (fullLive) {
      // Local full-live conversations don't persist profile edits between turns.
      for (const item of input.messages.slice(-20).reverse()) {
        if (item.role !== "customer") continue;
        const facts = extractBusinessDetails(item.text);
        contextual.name ||= facts.name || "";
        contextual.productsServices ||= facts.productsServices || "";
        contextual.targetCustomers ||= facts.targetCustomers || "";
      }
    }
    // Give a short answer to "Which products?" priority over stale profile data
    // for this turn only. Never save a guessed product in the account or catalog.
    if (lastReply?.role === "agent" && !stated.productsServices) {
      const answer = extractBusinessDetails(query, {
        profile: { ...next, productsServices: "" }, previousAgentText: lastReply.text,
      });
      if (answer.productsServices) contextual.productsServices = answer.productsServices;
    }
    const preferredName = input.conversationId && !native ? statedPreferredName(query) : null;
    if (preferredName) contextual.assistantPreferences = { ...next.assistantPreferences, preferredName };
    const result = await runAgent(contextual);
    const source = modelResponseSource(result);
    input.reportTurn?.(source, result.reason ?? undefined);
    if (input.conversationId && !fullLive && result.mode === "model" && Object.keys(stated).length) {
      await rememberWorkspaceFacts(next);
    }
    const claimsAvailableCard = /(?:card below|on the card|in the card|في البطاقة|على البطاقة)/i.test(result.reply);
    const resultingId = result.campaignId ?? activeCampaign?.id;
    const saved = resultingId && (result.showCampaign || result.brief || (campaign && replyContradictsCampaign(result.reply, campaign))) ? await getCampaign(input.business.customerId, resultingId) : null;
    const presented = saved?.businessId === input.business.id && (saved.status !== "drafting" || saved.marketingPlan?.contentCalendar)
      ? campaignState(saved, await hasPaidGenerationApproval(input.business.customerId))
      : !native && claimsAvailableCard && campaign && campaign.stage !== "drafting" ? campaign : null;
    if (fullLive && !native && result.revision === "text" && activeCampaign && activeCampaign.creatives.length > 0) {
      const latest = await getCampaign(input.business.customerId, activeCampaign.id) ?? activeCampaign;
      const previousStatus = latest.generationStatus;
      const { generateReferencePreview } = await import("./creatives");
      const rendered = await generateReferencePreview({ campaign: latest, business: contextual, request: { action: "render" } }).catch(() => undefined);
      if (rendered?.status === "failed" && latest.creatives.length > 0) {
        await sql(
          `update campaigns set generation_status = $3, generation_note = '' where id = $1 and customer_id = $2 and generation_status = 'failed'`,
          [latest.id, latest.customerId, previousStatus],
        );
      }
    }
    messages.push({ ...message("agent", presented && replyContradictsCampaign(result.reply, presented) ? campaignStateReply(presented, replyLanguage) : result.reply), responseSource: source,
      reviewCampaignId: presented?.id,
      ...(result.advertisements?.length ? { advertisements: result.advertisements } : {}) });
    return persist({
      ...next,
      assistantPreferences: contextual.assistantPreferences,
      onboardingState: {
        ...next.onboardingState, messages,
        marketingDraftId: result.campaignId ?? next.onboardingState.marketingDraftId,
        pendingQuestion: result.mode === "model" ? result.question : next.onboardingState.pendingQuestion,
      },
    }, next.onboardingComplete);
  }
  const recovered = recoverMissedFacts({
    profile: {
      name: next.name,
      productsServices: next.productsServices,
      targetCustomers: next.targetCustomers,
      location: next.location,
      marketingGoals: next.marketingGoals,
    },
    messages: input.messages,
  });
  for (const [key, value] of Object.entries(recovered)) {
    if (!String(next[key as keyof Business] ?? "").trim()) next = applyBusinessAnswer(next, key, value);
  }
  const previousAgentText = input.messages.findLast((item) => item.role === "agent")?.text ?? "";
  const plan = planBusinessTurn({
    text: input.text,
    profile: {
      name: next.name,
      productsServices: next.productsServices,
      targetCustomers: next.targetCustomers,
      location: next.location,
      marketingGoals: next.marketingGoals,
    },
    previousAgentText,
    language: input.language,
  });
  const updates = { ...plan.updates };
  const before = {
    name: next.name, productsServices: next.productsServices, targetCustomers: next.targetCustomers,
    location: next.location, marketingGoals: next.marketingGoals,
  };
  for (const [key, value] of Object.entries(updates)) {
    next = applyBusinessAnswer(next, key, value);
  }
  const grounded = plan.reply || (updates.productsServices && !before.productsServices.trim()
    ? (arabic ? `حفظت ما ذكرته: ${updates.productsServices}.` : `I saved what you told me: ${updates.productsServices}.`)
    : fallbackBusinessReply({ text: input.text, profile: before, updates, language: input.language }));
  let reply = grounded;
  let source: ConversationSource = "local_action";
  let sourceReason = "legacy_onboarding";
  let reviewCampaignId: string | undefined;
  let marketingDraftId = next.onboardingState.marketingDraftId;
  let pendingQuestion = next.onboardingState.pendingQuestion;
  if (input.selectedPhotoAssetId || input.selectedCatalogProductId || Boolean(pendingQuestion) || !plan.decisive || isMarketingRequest(input.text)) {
    try {
      const marketing = await runAgent(next);
      source = modelResponseSource(marketing);
      sourceReason = marketing.reason ?? "agent_reply";
      marketingDraftId = marketing.campaignId ?? marketingDraftId;
      if (marketing.mode === "model" && (marketing.question || !["conversation", "advice"].includes(marketing.intent ?? ""))) {
        pendingQuestion = marketing.question;
      }
      reply = marketing.mode === "model" || isMarketingRequest(input.text) || isHelpRequest(input.text)
        ? marketing.reply
        : grounded;
      if (marketing.showCampaign && campaign) {
        if (replyContradictsCampaign(reply, campaign)) reply = campaignStateReply(campaign, replyLanguage);
        reviewCampaignId = campaign.id;
      }
      if (marketing.mode === "degraded" && isHelpRequest(input.text)) reply = `${providerNotice(input.language)} ${grounded}`;
    } catch (error) {
      if (error instanceof ChatWaitError) throw error;
      source = "server_error";
      sourceReason = "agent_turn_failed";
      reply = `${providerNotice(input.language)} ${grounded}`;
    }
  }
  if (!next.name.trim() && source === "local_action") {
    reply += input.language === "ar" ? " ما اسم العمل؟" : " What is your business called?";
  }
  input.reportTurn?.(source, sourceReason);
  messages.push({ ...message("agent", reply), responseSource: source, ...(reviewCampaignId ? { reviewCampaignId } : {}) });
  next.onboardingComplete = Boolean(next.name.trim());
  next.onboardingState = { ...next.onboardingState, messages, awaiting: next.onboardingComplete ? null : "name", marketingDraftId, pendingQuestion };
  return persist(next, next.onboardingComplete);
}

async function rememberWorkspaceFacts(business: Business) {
  await sql(
    `update businesses set
       name = $3, category = $4, products_services = $5, description = $6,
       target_customers = $7, location = $8, marketing_goals = $9, updated_at = now()
     where id = $1 and customer_id = $2`,
    [business.id, business.customerId, business.name, business.category, business.productsServices,
      business.description, business.targetCustomers, business.location, business.marketingGoals],
  );
}

async function persistBusiness(business: Business, complete: boolean) {
  const rows = await sql<BusinessRow>(
    `update businesses set
       name = $3,
       category = $4,
       description = $5,
       products_services = $6,
       target_customers = $7,
       location = $8,
       website = $9,
       public_contact = $10,
       brand_personality = $11,
       marketing_goals = $12,
       brand_colors = $13::jsonb,
       preferred_language = $14,
       onboarding_complete = $15,
       onboarding_state = $16::jsonb,
       updated_at = now()
     where id = $1 and customer_id = $2
     returning *`,
    [
      business.id,
      business.customerId,
      business.name ?? "",
      business.category ?? "",
      business.description ?? "",
      business.productsServices ?? "",
      business.targetCustomers ?? "",
      business.location ?? "",
      business.website ?? "",
      business.publicContact ?? "",
      business.brandPersonality ?? "",
      business.marketingGoals ?? "",
      JSON.stringify(business.brandColors ?? {}),
      business.preferredLanguage ?? "en",
      complete,
      JSON.stringify(business.onboardingState),
    ],
  );
  return mapBusiness(rows[0]);
}

export async function continueBusinessOnboarding(input: {
  business: Business;
  text: string;
  selectedPhotoAssetId?: string;
  selectedCatalogProductId?: string;
  skip: boolean;
  skipRemaining: boolean;
  language: Language;
  customerName?: string;
  reportTurn?: TurnSourceReporter;
}): Promise<Business> {
  const awaiting = input.business.onboardingState.awaiting;
  const field = BUSINESS_FIELDS.find((item) => item.key === awaiting);
  let next = { ...input.business };
  const messages: ChatMessage[] = [...next.onboardingState.messages];

  if (input.skipRemaining) {
    if (!next.name.trim()) {
      messages.push(
        message(
          "agent",
          input.language === "ar"
            ? "نحتاج اسم العمل على الأقل."
            : "We still need the business name.",
          "name",
        ),
      );
      next.onboardingState = { ...next.onboardingState, messages, awaiting: "name" };
      return persistBusiness(next, false);
    }
    messages.push(
      message(
        "agent",
        input.language === "ar"
          ? "تم. يمكنك تعديل التفاصيل ورفع الشعار والصور في أي وقت."
          : "Saved. You can edit details and upload a logo or photos anytime.",
      ),
    );
    next.onboardingState = { ...next.onboardingState, messages, awaiting: null };
    next.onboardingComplete = true;
    return persistBusiness(next, true);
  }

  const spoken = input.text.trim();
  const readyToTalk =
    (next.personalWorkspace || (Boolean(next.name.trim()) && awaiting !== "name")) &&
    !input.skip &&
    !input.skipRemaining &&
    Boolean(spoken);
  const fullLiveTurn = process.env.ADPILOT_LOCAL_TEST_MODE === "full-live" && spoken && !input.skip;
  if (fullLiveTurn || readyToTalk || (!next.name.trim() && Boolean(spoken) && (spoken.length > 60 || Object.keys(extractBusinessDetails(spoken)).length > 0 || /\?|\b(?:my|our) business\b|\b(?:we sell|we offer)\b|اسم (?:العمل|المشروع)|نبيع/i.test(spoken)))) {
    return replyAsBusinessAgent({
      business: next,
      messages,
      text: spoken,
      language: input.language,
      fallbackField: field?.key,
      customerName: input.customerName,
      reportTurn: input.reportTurn,
      selectedPhotoAssetId: input.selectedPhotoAssetId,
      selectedCatalogProductId: input.selectedCatalogProductId,
    });
  }

  if (!field) {
    next.onboardingComplete = true;
    next.onboardingState = { ...next.onboardingState, messages, awaiting: null };
    return persistBusiness(next, true);
  }

  const userText = input.text.trim();
  if (!input.skip && !userText) return next;
  messages.push(message("customer", input.skip ? (input.language === "ar" ? "تخطي" : "Skip") : userText, field.key, input.skip));

  if (field.required && (input.skip || isSkip(userText))) {
    messages.push(
      message(
        "agent",
        input.language === "ar" ? "هذا الحقل مطلوب." : "This one is required.",
        field.key,
      ),
    );
    next.onboardingState = { ...next.onboardingState, messages, awaiting: field.key };
    return persistBusiness(next, false);
  }

  if (!input.skip && !isSkip(userText)) {
    next = applyBusinessAnswer(next, field.key, userText);
  }

  if (field.key === "name" && next.name.trim()) {
    messages.push(
      message(
        "agent",
        input.language === "ar"
          ? `سأحفظ ${next.name}. حدّثني عن العمل بكلامك، أو قل ماذا أغيّر. مثال: المنتجات هي هوديز، أو الموقع إلى دبي مارينا.`
          : `I'll remember ${next.name}. Tell me about the business in your own words, or say what to change. For example: products are hoodies, or location to Dubai Marina.`,
      ),
    );
    next.onboardingComplete = true;
    next.onboardingState = { ...next.onboardingState, messages, awaiting: null };
    return persistBusiness(next, true);
  }

  if (field.key === "category" && isAffirmation(userText)) {
    next.category = "";
  }

  const values = valuesFromBusiness(next);
  if (field.key === "name" && next.name) values.name = next.name;
  const remaining = BUSINESS_FIELDS.filter((item) => item.key !== field.key);
  const upcoming = nextMissing(remaining, values) ?? nextMissing(BUSINESS_FIELDS, values);

  if (!upcoming || (upcoming.key === field.key && (input.skip || next.name))) {
    const after = BUSINESS_FIELDS.find((item) => {
      const value = values[item.key];
      return !value;
    });
    if (!after || (after.key === field.key && next.name)) {
      messages.push(
        message(
          "agent",
          input.language === "ar"
            ? "ملف العمل جاهز. ارفع شعاراً أو صور منتجات إن أحببت."
            : "The profile is ready. Upload a logo or product photos if you like.",
        ),
      );
      next.onboardingState = { ...next.onboardingState, messages, awaiting: null };
      next.onboardingComplete = true;
      return persistBusiness(next, true);
    }
  }

  const nextField = BUSINESS_FIELDS.find((item) => {
    if (item.key === field.key) return false;
    const value = valuesFromBusiness(next)[item.key];
    return !value;
  });

  if (!nextField) {
    messages.push(
      message(
        "agent",
        input.language === "ar"
          ? "ملف العمل جاهز. ارفع شعاراً أو صور منتجات إن أحببت."
          : "The profile is ready. Upload a logo or product photos if you like.",
      ),
    );
    next.onboardingState = { ...next.onboardingState, messages, awaiting: null };
    next.onboardingComplete = true;
    return persistBusiness(next, true);
  }

  messages.push(message("agent", questionText(nextField, input.language), nextField.key));
  next.onboardingState = { ...next.onboardingState, messages, awaiting: nextField.key };
  next.onboardingComplete = false;
  return persistBusiness(next, false);
}

export async function updateBusiness(
  customerId: string,
  id: string,
  patch: Partial<Business>,
) {
  const current = await getBusiness(customerId, id);
  if (!current) return null;
  const cleaned = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  ) as Partial<Business>;
  const merged: Business = {
    ...current,
    ...cleaned,
    id: current.id,
    customerId: current.customerId,
    brandColors: cleaned.brandColors ?? current.brandColors,
  };
  return persistBusiness(merged, merged.onboardingComplete || Boolean(merged.name.trim()));
}

export async function setActiveBusiness(customerId: string, id: string) {
  const current = await getBusiness(customerId, id);
  if (!current) return null;
  await sql(`update businesses set is_active = false where customer_id = $1`, [customerId]);
  await sql(
    `update businesses set is_active = true, updated_at = now() where id = $1 and customer_id = $2`,
    [id, customerId],
  );
  return getBusiness(customerId, id);
}

export async function listAssets(customerId: string, businessId: string) {
  const rows = await sql<BusinessAsset & { original_name: string; mime_type: string; byte_size: number; created_at: string; business_id: string }>(
    `select id, business_id, kind, original_name, mime_type, byte_size, created_at
     from business_assets
     where customer_id = $1 and business_id = $2
     order by created_at desc`,
    [customerId, businessId],
  );
  return rows.map((row) => ({
    id: row.id,
    businessId: row.business_id,
    kind: row.kind as BusinessAsset["kind"],
    originalName: row.original_name,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

export async function insertAsset(input: {
  customerId: string;
  businessId: string;
  kind: "logo" | "product_photo";
  originalName: string;
  mimeType: string;
  byteSize: number;
  storageKey: string;
}) {
  const id = newId();
  await sql(
    `insert into business_assets (
       id, customer_id, business_id, kind, original_name, mime_type, byte_size, storage_key
     ) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      id,
      input.customerId,
      input.businessId,
      input.kind,
      input.originalName.slice(0, 180),
      input.mimeType,
      input.byteSize,
      input.storageKey,
    ],
  );
  return id;
}

export async function getOwnedAsset(customerId: string, assetId: string, asAdmin: boolean) {
  if (asAdmin) {
    const rows = await sql<{
      id: string;
      storage_key: string;
      mime_type: string;
      original_name: string;
    }>(
      `select id, storage_key, mime_type, original_name from business_assets where id = $1 limit 1`,
      [assetId],
    );
    return rows[0] ?? null;
  }
  const rows = await sql<{
    id: string;
    storage_key: string;
    mime_type: string;
    original_name: string;
  }>(
    `select id, storage_key, mime_type, original_name
     from business_assets where id = $1 and customer_id = $2 limit 1`,
    [assetId, customerId],
  );
  return rows[0] ?? null;
}

export async function deleteAsset(customerId: string, assetId: string) {
  const rows = await sql<{ id: string }>(
    `delete from business_assets where id = $1 and customer_id = $2 returning id`,
    [assetId, customerId],
  );
  return rows[0] ?? null;
}
