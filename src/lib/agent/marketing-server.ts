import "server-only";

import { PAID_IMAGE_LIMIT, PAID_VIDEO_LIMIT } from "../media/quote";
import { hasPaidGenerationApproval } from "../paid-generation";
import { rateLimit } from "../rate-limit";
import { sql } from "../db";
import type { Business, Language } from "../types";
import { confirmedQuestionProduct, contextualArabicProducts, excludesOffers, isRecurringRequest, requestsBothProducts, requestsNewAd, selectedCatalogProducts } from "./marketing-contract";
import { extractOffer } from "../conversation/extract";
import type { ContentCalendar, CreativeBrief, StrategyDraft } from "./brief";
import { campaignDraftStore, loadMarketingDraft, loadMarketingRecords } from "./draft-store";
import {
  executeMarketingTool,
  runMarketingTurn,
  type MarketingSnapshot,
  type ToolContext,
  type TurnResult,
} from "./marketing-core";
import { createOpenAiMarketingModel } from "./openai-marketing";
import { conversationDailyLimit, marketingRuntime } from "./runtime";
import { ChatWaitError } from "./chat-wait";
import { AssistantUnavailableError } from "./conversation-turn";
import { fullLiveRuntime } from "./full-live-runtime";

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
    publicContact: business.publicContact,
    personalWorkspace: business.personalWorkspace,
    brandPersonality: business.brandPersonality,
    marketingGoals: business.marketingGoals,
    brandColors: business.brandColors,
    ...extra,
  };
}

function loadRecords(customerId: string, businessId: string) {
  return loadMarketingRecords(sql, customerId, businessId, true);
}

function databaseWrites(customerId: string, business: Business) {
  return campaignDraftStore(sql, customerId, business.id);
}

function currentOffer(text: string, history: Array<{ role: string; text: string }>, previous?: CreativeBrief | null): string | null {
  if (previous?.noOffers) return null;
  for (const candidate of [text, ...history.filter((message) => message.role === "customer" || message.role === "user").slice(-6).reverse().map((message) => message.text)]) {
    if (excludesOffers(candidate)) return null;
    const offer = extractOffer(candidate);
    if (offer) return offer;
  }
  return previous?.verifiedOffer ?? null;
}

/** Hosted: enable GPT-6 Luna native tools when ADPILOT_NATIVE_ASSISTANT_TOOLS=1 (no full-live ledger). */
export function nativeAssistantToolsForTurn(
  env: Record<string, string | undefined>,
  assistant: boolean,
): boolean {
  return assistant && env.ADPILOT_NATIVE_ASSISTANT_TOOLS === "1";
}

async function validateChatLimits(customerId: string) {
  const local = process.env.ADPILOT_LOCAL_TEST_MODE === "full-live" ? fullLiveRuntime().conversationBurst : null;
  if (local) {
    const burst = await rateLimit(`full-live-chat-burst:${customerId}`, local.maxTurns, local.windowMs);
    if (!burst.ok) throw new ChatWaitError(burst.retryAfterSec, "chat_burst_limit");
    return;
  }
  const hourly = await rateLimit(`agent:${customerId}`, 20, 60 * 60 * 1000);
  if (!hourly.ok) throw new ChatWaitError(hourly.retryAfterSec, "chat_hourly_limit");
  const daily = await rateLimit(`openai-conversation:${customerId}`, conversationDailyLimit(process.env), 24 * 60 * 60 * 1000);
  if (!daily.ok) throw new ChatWaitError(daily.retryAfterSec, "chat_daily_limit");
}

function modelForTurn(planning: boolean, assistant = false) {
  const runtime = marketingRuntime(process.env, planning);
  const fullLive = process.env.ADPILOT_LOCAL_TEST_MODE === "full-live";
  const guarded = fullLive ? fullLiveRuntime() : null;
  if (guarded && !guarded.ready) throw new AssistantUnavailableError("live_runtime_unavailable");
  const native = nativeAssistantToolsForTurn(process.env, assistant);
  const model = runtime.available
    ? createOpenAiMarketingModel(
        process.env.OPENAI_API_KEY?.trim() || "",
        fullLive ? guarded?.fetch : undefined,
        native,
      )
    : null;
  return { runtime, model, requireLiveReply: fullLive };
}

async function completeMarketingTurn(input: Parameters<typeof runMarketingTurn>[0]): Promise<TurnResult> {
  const result = await runMarketingTurn(input);
  if (input.requireLiveReply && result.providerFailure) {
    throw new AssistantUnavailableError(result.reason ?? "provider_error");
  }
  return result;
}

export async function runBusinessMarketingTurn(input: {
  business: Business;
  selectedPhotoAssetId?: string;
  selectedCatalogProductId?: string;
  conversationId?: string;
  customerName?: string;
  text: string;
  language: Language;
  history: Array<{ role: string; text: string }>;
  readCampaignState?: ToolContext["readCampaignState"];
  readSavedAds?: ToolContext["readSavedAds"];
  renderCopy?: ToolContext["renderCopy"];
  renderTypography?: ToolContext["renderTypography"];
  writePreference?: ToolContext["writePreference"];
  inspectReferences?: ToolContext["inspectReferences"];
  activeCampaign?: MarketingSnapshot["activeCampaign"];
}) {
  await validateChatLimits(input.business.customerId);
  const approved = await hasPaidGenerationApproval(input.business.customerId);
  const active = await loadMarketingDraft(sql, input.business.customerId, input.business.id, input.business.onboardingState.marketingDraftId, true);
  // Starting the first ad from a discussion must keep the subject and the customer's answers.
  // Only detach from earlier campaign context when there is a campaign to replace.
  const fresh = Boolean(active) && requestsNewAd(input.text);
  const current = fresh ? null : active;
  const planning = isRecurringRequest(input.text) || Boolean(current?.previousCalendar);
  const routing = modelForTurn(planning, true);
  const records = await loadRecords(input.business.customerId, input.business.id);
  const pair = fresh && requestsBothProducts(input.text)
    ? selectedCatalogProducts(snapshotFrom(input.business, {
      ...records, campaignPreferences: active?.preferences, previousBrief: active?.previousBrief,
      draftFacts: { productName: null, offer: null, objective: null, audience: null, format: null },
      paidImageCount: 0, paidVideoCount: 0, imageLimit: PAID_IMAGE_LIMIT, videoLimit: PAID_VIDEO_LIMIT, paidGenerationApproved: approved,
    }), input.text)
    : [];
  const defaults = input.business.assistantPreferences;
  const customerName = defaults?.preferredName || input.customerName;
  const pendingQuestion = fresh ? null : input.business.onboardingState.pendingQuestion;
  const fallbackFacts = {
    productName: null, offer: extractOffer(input.text), objective: null,
    audience: input.business.targetCustomers.trim() || null, format: null,
  };
  const contextualSnapshot = snapshotFrom(input.business, {
    ...records, campaignPreferences: current?.preferences, previousBrief: current?.previousBrief, pendingQuestion,
    draftFacts: current?.draftFacts ?? fallbackFacts, paidImageCount: 0, paidVideoCount: 0,
    imageLimit: PAID_IMAGE_LIMIT, videoLimit: PAID_VIDEO_LIMIT, paidGenerationApproved: approved,
  });
  const shortProductReply = /^\s*(?:[بك]?ال|لل)[\p{Script=Arabic}]{3,}[.!؟ ]*$/u.test(input.text)
    && Boolean(pendingQuestion?.about === "product" || current);
  const contextual = shortProductReply ? contextualArabicProducts(contextualSnapshot, input.text) : [];
  const acceptedProduct = confirmedQuestionProduct(contextualSnapshot, input.text);
  const selection = input.selectedCatalogProductId ?? acceptedProduct?.id ?? (contextual.length === 1 ? contextual[0].id : undefined);
  return completeMarketingTurn({
    ...routing,
    requireLiveReply: routing.requireLiveReply || Boolean(input.conversationId || input.business.personalWorkspace),
    surface: "business",
    campaignId: current?.id ?? null,
    language: input.language,
    customerText: input.text,
    history: fresh ? [] : input.history,
    trace: routing.requireLiveReply ? ({ stage, data }) => {
      if (stage === "tool_execution") console.info(JSON.stringify({ event: "assistant_tool", receipt: data }));
    } : undefined,
    readCampaignState: input.readCampaignState, readSavedAds: input.readSavedAds, renderCopy: input.renderCopy,
    writePreference: input.writePreference, inspectReferences: input.inspectReferences, renderTypography: input.renderTypography,
    snapshot: snapshotFrom(input.business, {
      ...records, customerName, persistentPreferences: defaults, pendingQuestion,
      approvedOffer: defaults?.noOffers || active?.preferences?.noOffers ? null : currentOffer(input.text, fresh ? [] : input.history, current?.previousBrief),
      customerSelection: selection || input.selectedPhotoAssetId
        ? { productId: selection, assetId: input.selectedPhotoAssetId } : undefined,
      selectedPhotoAssetId: input.selectedPhotoAssetId ?? current?.selectedPhotoAssetId,
      previousBrief: current?.previousBrief,
      previousCalendar: current?.previousCalendar,
      campaignPreferences: fresh && active?.preferences ? {
        ...active.preferences, productIds: pair.map(({ id }) => id),
        productAssetIds: pair.flatMap(({ photoAssetId }) => photoAssetId ? [photoAssetId] : []),
        productName: pair.map(({ name }) => name).join(" / ") || null, verifiedOffer: null,
        calendarRequested: false, calendarDays: undefined, calendarStartDate: undefined,
      } : current?.preferences,
      draftVersion: current?.draftVersion,
      paidImageCount: 0,
      paidVideoCount: 0,
      imageLimit: PAID_IMAGE_LIMIT,
      videoLimit: PAID_VIDEO_LIMIT,
      paidGenerationApproved: approved,
      activeCampaign: fresh ? null : input.activeCampaign ?? null,
      draftFacts: current?.draftFacts ?? fallbackFacts,
    }),
    writes: campaignDraftStore(sql, input.business.customerId, input.business.id, fresh, input.conversationId),
  });
}

export async function runCampaignMarketingTurn(input: {
  business: Business;
  campaignId: string;
  selectedPhotoAssetId?: string | null;
  text: string;
  language: Language;
  history: Array<{ role: string; text: string }>;
  facts: { productName: string | null; offer: string | null; objective: string | null; audience: string | null; format: string | null };
  paidImageCount: number;
  paidVideoCount: number;
}) {
  await validateChatLimits(input.business.customerId);
  const approved = await hasPaidGenerationApproval(input.business.customerId);
  const active = await loadMarketingDraft(sql, input.business.customerId, input.business.id, input.campaignId);
  const planning = isRecurringRequest(input.text) || Boolean(active?.previousCalendar);
  const routing = modelForTurn(planning);
  const records = await loadRecords(input.business.customerId, input.business.id);
  return completeMarketingTurn({
    ...routing,
    surface: "campaign",
    campaignId: input.campaignId,
    language: input.language,
    customerText: input.text,
    history: input.history,
    snapshot: snapshotFrom(input.business, {
      ...records,
      persistentPreferences: input.business.assistantPreferences,
      approvedOffer: input.business.assistantPreferences?.noOffers || active?.preferences?.noOffers
        ? null : currentOffer(input.text, input.history, active?.previousBrief),
      selectedPhotoAssetId: input.selectedPhotoAssetId ?? active?.selectedPhotoAssetId,
      previousBrief: active?.previousBrief,
      previousCalendar: active?.previousCalendar,
      campaignPreferences: active?.preferences,
      draftVersion: active?.draftVersion,
      paidImageCount: input.paidImageCount,
      paidVideoCount: input.paidVideoCount,
      imageLimit: PAID_IMAGE_LIMIT,
      videoLimit: PAID_VIDEO_LIMIT,
      paidGenerationApproved: approved,
      draftFacts: active?.draftFacts ?? input.facts,
    }),
    writes: databaseWrites(input.business.customerId, input.business),
  });
}

export { executeMarketingTool, type CreativeBrief, type StrategyDraft, type ContentCalendar };
