import type { CreativeBrief } from "./brief";
import { approvedOfferFor, channelFrom, contextualArabicProducts, excludesOffers, formatFrom, norm, record, requestsBothProducts, requestedCalendarDates, safeProposedCopy, selectedCatalogProducts, text } from "./marketing-contract";
import type { MarketingSnapshot } from "./marketing-core";

export type CampaignPreferences = {
  productIds: string[];
  productAssetIds: string[];
  productName: string | null;
  audience: string | null;
  objective: string | null;
  format: CreativeBrief["format"];
  channel: string | null;
  destinationUrl?: string | null;
  aspectRatio: string | null;
  mood: string | null;
  noOffers: boolean;
  verifiedOffer: string | null;
  calendarRequested?: boolean;
  calendarDays?: number;
  calendarStartDate?: string;
  pendingVisualRevision?: boolean;
};

export function confirmedPreferences(snapshot: MarketingSnapshot): CampaignPreferences {
  const brief = snapshot.previousBrief;
  return snapshot.campaignPreferences ?? {
    productIds: brief?.productIds ?? [],
    productAssetIds: brief?.productAssetIds ?? [],
    productName: snapshot.draftFacts.productName,
    audience: brief?.audience ?? snapshot.draftFacts.audience,
    objective: brief?.objective ?? snapshot.draftFacts.objective,
    format: brief?.format ?? (snapshot.draftFacts.format === "image" || snapshot.draftFacts.format === "video" || snapshot.draftFacts.format === "both" ? snapshot.draftFacts.format : null),
    channel: brief?.channel ?? null,
    destinationUrl: brief?.destinationUrl ?? null,
    aspectRatio: brief?.aspectRatio ?? null,
    mood: brief?.mood ?? null,
    noOffers: Boolean(brief?.noOffers),
    verifiedOffer: approvedOfferFor(snapshot),
  };
}

export function preferencesForBrief(prior: CampaignPreferences, brief: CreativeBrief, names: string[]): CampaignPreferences {
  return {
    ...prior, productIds: brief.productIds, productAssetIds: brief.productAssetIds,
    productName: brief.subject?.name ?? (names.join(" / ") || prior.productName), audience: brief.audience,
    objective: brief.objective, format: brief.format, channel: brief.channel,
    destinationUrl: brief.destinationUrl ?? null,
    aspectRatio: brief.aspectRatio, mood: brief.mood, noOffers: Boolean(brief.noOffers),
    verifiedOffer: brief.verifiedOffer,
  };
}

const AUDIENCE = /(?:change|switch|update|set) (?:the |our |my )?(?:audience|target) to\s+([^.!؟،;]+)|(?:غي[ّ]?ر|بد[ّ]?ل) (?:الجمهور|الفئة) (?:إلى|الى|لـ?)[ ]*([^.!؟،;]+)/iu;
const OBJECTIVE = /(?:change|switch|update|set) (?:the |our |my )?(?:objective|goal) to\s+([^.!؟،;]+)|(?:غي[ّ]?ر|بد[ّ]?ل) (?:الهدف|الغرض) (?:إلى|الى|لـ?)[ ]*([^.!؟،;]+)/iu;
const PRODUCT_EDIT = /\b(?:switch|change|replace|update|instead|use)\b|غي[ّ]?ر|بد[ّ]?ل|استبدل|بدل|استخدم|اختار|خل[ّ]?ينا/iu;
const ART_EDIT = /\b(?:mood|palette|tone|wording|copy|caption|headline|visual approach|shorter|simpler|luxurious|elegant)\b|فخم|نوعل|غي[ّ]?ر الأسلوب|اختصر|بسيط/iu;
const FORMAT_EDIT = /\b(?:make|switch|change|format|turn it into|use)\b|خلي|خلّي|حو[ّ]?ل|غي[ّ]?ر/iu;
const CHANNEL_EDIT = /\b(?:channel|platform|post (?:on|to)|switch to|change to)\b|المنصة|انشر على/iu;

export function extractPreferences(snapshot: MarketingSnapshot, request: string, proposed: unknown, calendar: boolean) {
  const before = confirmedPreferences(snapshot);
  const next = { ...before };
  const patch = record(proposed);
  const owned = new Set(snapshot.assets.filter((asset) => asset.kind === "product_photo").map((asset) => asset.id));
  const chosen = snapshot.products.find(({ id }) => id === snapshot.customerSelection?.productId);
  const selected = chosen ? [chosen] : selectedCatalogProducts(snapshot, request, patch?.products);
  const contextual = contextualArabicProducts(snapshot, request);
  const namesInRequest = selected.filter(({ name, id }) => ` ${norm(request)} `.includes(` ${norm(name)} `)
    || (contextual.length === 1 && contextual[0].id === id));
  const calendarSelection = /\b(?:add|remove|replace|switch) .*(?:product|item)|\b(?:only (?:use|feature)|switch (?:the product )?to|instead of)\b|(?:بد[ّ]?ل|استبدل|احذف|أضف) المنتج/iu.test(request);
  const choosingProducts = namesInRequest.length > 0 && (calendar ? !before.productIds.length || calendarSelection : PRODUCT_EDIT.test(request));
  const selectedPhoto = snapshot.selectedPhotoAssetId;
  if (chosen || choosingProducts || (!calendar && requestsBothProducts(request) && selected.length === 2) || (calendar && !before.productIds.length && selected.length)) {
    next.productIds = selected.map(({ id }) => id);
    next.productName = selected.map(({ name }) => name).join(" / ");
    next.productAssetIds = selected.flatMap(({ photoAssetId }) => photoAssetId && owned.has(photoAssetId) ? [photoAssetId] : []);
  }
  if (!snapshot.products.length && selectedPhoto && owned.has(selectedPhoto)) next.productAssetIds = [selectedPhoto];
  const audience = request.match(AUDIENCE);
  const objective = request.match(OBJECTIVE);
  if (audience) next.audience = (audience[1] || audience[2]).trim().slice(0, 200);
  if (objective) next.objective = (objective[1] || objective[2]).trim().slice(0, 200);
  if (FORMAT_EDIT.test(request) || calendar) next.format = formatFrom(request) ?? next.format;
  if (CHANNEL_EDIT.test(request) || calendar) next.channel = channelFrom(request) ?? next.channel;
  next.aspectRatio = request.match(/\b(?:4\s*:\s*5|1\s*:\s*1|9\s*:\s*16)\b/)?.[0].replace(/\s/g, "") ?? next.aspectRatio;
  const mood = text(patch?.mood);
  if (ART_EDIT.test(request) && mood && safeProposedCopy(mood, null, [], true)) next.mood = mood.slice(0, 120);
  if (/فخم/iu.test(request)) next.mood = "فخم";
  if (excludesOffers(request)) {
    next.noOffers = true;
    next.verifiedOffer = null;
  }
  if (calendar) {
    next.calendarRequested = true;
    const { days, start } = requestedCalendarDates(request);
    if (days && days >= 1 && days <= 31) next.calendarDays = days;
    if (start) {
      const date = new Date(start + "T00:00:00Z");
      if (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === start) next.calendarStartDate = start;
    }
  }
  const productChanged = next.productIds.join() !== before.productIds.join();
  const changed = JSON.stringify(next) !== JSON.stringify(before);
  return { before, next, changed, productChanged, artChange: ART_EDIT.test(request) };
}
