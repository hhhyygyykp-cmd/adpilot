import { maxSunburstReferences } from "../creative/reference-cost";
import { calendarExecution } from "./calendar-executions";
import { evidenceText, unsupportedClaims, validateBrief, validateCalendar, validateStrategies, adSubjectKinds, type CreativeBrief, type AdSubjectKind } from "./brief";
import type { CatalogProduct, MarketingSnapshot } from "./marketing-core";

const currentIntents = ["conversation", "advice", "clarification", "update_preferences", "create_ad", "revise_ad", "create_calendar", "revise_calendar", "request_production"];
export const MARKETING_INTENTS = [...currentIntents, "casual", "onboarding", "profile_update", "consultation", "single_ad", "launch", "campaign", "subscription_series", "revision"];
const string = { type: "string" };
const integer = { type: "integer" };
const choices = (...values: string[]) => ({ type: "string", enum: values });
const list = (items: Record<string, unknown>) => ({ type: "array", items });
const optional = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: "null" }] });
const object = (properties: Record<string, unknown>) => ({
  type: "object", additionalProperties: false, properties, required: Object.keys(properties),
});

export const MARKETING_RESPONSE_SCHEMA = object({
  reply: string,
  intent: choices(...currentIntents),
  question: optional(object({ about: choices("product", "offer", "audience", "format", "objective", "assets", "duration"), text: string })),
  strategies: list(object({
    title: string, hook: string, headline: string, supportingCopy: string, benefit: string,
    visualDirection: string, cta: string, format: choices("image", "video"),
  })),
  brief: optional(object({
    subject: optional(object({ name: string, kind: choices(...adSubjectKinds), sourceName: optional(string) })),
    products: list(string), objective: string, audience: string, concept: string, artDirection: string,
    composition: string, lighting: string, environment: string, headline: string, supportingCopy: string,
    cta: string, caption: string,
    insight: optional(string), insightBasis: optional(string), sellingProposition: optional(string),
    message: optional(string), mood: optional(string), palette: list(string),
    format: choices("image", "video", "both"),
    aspectRatio: choices("4:5", "1:1", "9:16"), channel: string, destinationUrl: optional(string),
  })),
  adEdit: optional(object({
    headline: optional(string), supportingCopy: optional(string), caption: optional(string), cta: optional(string),
    artDirection: optional(string), composition: optional(string), lighting: optional(string),
  })),
  preferences: optional(object({
    products: list(string), audience: optional(string), objective: optional(string),
    format: optional(choices("image", "video", "both")), channel: optional(string),
    aspectRatio: optional(choices("4:5", "1:1", "9:16")), mood: optional(string), noOffers: optional({ type: "boolean" }),
  })),
  calendar: optional(object({
    title: string, products: list(string), format: choices("image", "video", "both"),
    days: integer, startDate: optional(string), frequency: choices("daily"),
    themes: list(object({
      concept: string, objective: string, format: choices("image", "video"), copyDirection: string, visualDirection: string,
    })),
  })),
  revision: choices("none", "text", "new_image"),
  action: choices("none", "save_draft", "show_campaign"),
  status: choices("working", "complete", "question", "approval"),
  tool: choices("none", "inspect_workspace", "inspect_campaign", "save_brief", "prepare_image_quote", "revise_copy", "request_visual_revision", "read_generation_status", "list_saved_ads", "plan_month"),
});

export function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
export const norm = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[\u064b-\u065f\u0670ـ]/g, "")
  .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const mentions = (haystack: string, needle: string) => Boolean(norm(needle)) && ` ${norm(haystack)} `.includes(` ${norm(needle)} `);
const DIGITS = /[٠-٩۰-۹]/g;
const digits = (value: string) => value.replace(DIGITS, (char) => String(char.charCodeAt(0) & 15));

export function excludesOffers(value: string): boolean {
  return /\b(?:no|without)\s+(?:any\s+)?(?:discounts?|offers?|prices?|promotions?)\b|(?:بدون|دون|بلا|ولا تضف|لا تضف|لا تستخدم|ما بدي|ما أبي|ما أبغى|مش عايز|لا أريد)\s+(?:أي\s+|ا[لي]\s+)?(?:ال)?(?:خصم|خصومات|عروض|عرض|أسعار|سعر|تخفيض)/iu.test(value);
}

const EFFECT = /\b(?:brighten\w*|lighten\w*|hydrat\w*|even(?:s|ing)? (?:skin )?tone|reduc\w* (?:acne|spots|wrinkles|pigmentation)|guarantee\w*|clinically proven|cures?|treats?|heals?)\b|(?:يعز[زّ]|تعز[زّ]|تعزيز|يمنح|يمنحها|منحها)[^.،。]{0,35}(?:إشراق|اشراق|مظهراً? صحياً?|البشرة)|(?:إشراقة بشرتك|تألق ببشرتك|يفت[حّ]|تفتيح|يرط[بّ]|ترطيب|يوحد لون|إزالة التجاعيد|يعالج|نتائج مضمونة)/iu;
const OFFER = /(?:\d+(?:[.,]\d+)?\s*[%٪]|(?:AED|USD|\$|درهم|ريال|دولار)\s*\d|\d+\s*(?:AED|USD|درهم|ريال|دولار)|\b(?:discount|% off|sale price|limited.time offer|free shipping)\b|خصم|تخفيض|عرض حصري|شحن مجاني)/iu;

function withoutStatedPrices(copy: string, stated: string): string {
  return (stated.match(/\d{2,}/g) ?? []).reduce((output, amount) => output.replace(
    new RegExp(`(?:(?:aed|usd|\\$|درهم|ريال|دولار)\\s*)?${amount}(?:\\s*(?:aed|usd|\\$|درهم|ريال|دولار|km|كم))?`, "giu"),
    " ",
  ), copy);
}

export function safeProposedCopy(copy: string, approvedOffer: string | null, facts: string[], noOffers: boolean, stated = ""): boolean {
  const promotionalCopy = copy.replace(/(?:without|no)\s+(?:any\s+)?(?:discounts?|offers?|prices?|promotions?)\b|(?:بدون|دون|بلا|ما بدي|ما أبي|ما أبغى|مش عايز|لا أريد)\s+(?:أي\s+)?(?:خصومات?|خصم|عروض|عرض|أسعار|سعر|تخفيضات?)/giu, "");
  const normalized = withoutStatedPrices(digits(promotionalCopy), digits(stated));
  if (OFFER.test(normalized)) {
    if (noOffers || !approvedOffer) return false;
    const approved = digits(approvedOffer).toLowerCase();
    // Only the exact approved offer may carry a price or promotional promise.
    const remainder = normalized.toLowerCase().split(approved).join("");
    if (remainder === normalized.toLowerCase() || OFFER.test(remainder)) return false;
  }
  const evidence = evidenceText([digits(approvedOffer ?? "")]);
  if (unsupportedClaims(normalized, evidence).length) return false;
  const rest = facts.reduce((output, fact) => fact.trim() ? output.split(fact).join("") : output, copy);
  return !EFFECT.test(rest);
}

export function approvedOfferFor(snapshot: MarketingSnapshot): string | null {
  return snapshot.approvedOffer === undefined ? snapshot.draftFacts.offer : snapshot.approvedOffer;
}

function sortedProducts(snapshot: MarketingSnapshot): CatalogProduct[] {
  return [...snapshot.products].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function contextualArabicProducts(snapshot: MarketingSnapshot, request: string): CatalogProduct[] {
  const terms = norm(request).split(" ").flatMap((word) => {
    const noun = word.match(/^(?:[وف]?[بك]?ال|[وف]?لل)([\p{Script=Arabic}]{3,})$/u)?.[1];
    return noun ? [noun] : [];
  });
  if (!terms.length) return [];
  const candidates = snapshot.products.filter(({ name }) => norm(name).split(" ")
    .some((word) => terms.includes(word.replace(/^ال/, ""))));
  if (candidates.length < 2) return candidates;
  const selected = snapshot.campaignPreferences?.productIds ?? snapshot.previousBrief?.productIds ?? [];
  const inContext = candidates.filter(({ id }) => selected.includes(id));
  return inContext.length === 1 ? inContext : candidates;
}

export const isContextAcknowledgement = (text: string) =>
  /^(?:آه|آه نعم|اه|إي|اي|تمام|نعم|أيوه|ايوه|اوكي|أوكي|yes|yep|okay|ok|sure)[!?.؟ ]*$/iu.test(text.trim());

export function confirmedQuestionProduct(snapshot: MarketingSnapshot, answer: string) {
  const question = snapshot.pendingQuestion;
  if (question?.about !== "product" || !isContextAcknowledgement(answer)) return null;
  // A bare confirmation can select a product only when the question proposes one named option.
  if (!/\b(?:use|feature|choose|focus on)\b|نستخدم|نختار|نركّز|نعرض/iu.test(question.text)
      || /\b(?:or|not|no)\b|(?:^|\s)(?:أو|او|بدون|ما)(?:\s|$)/iu.test(question.text)) return null;
  const products = snapshot.products.filter(({ name }) => mentions(question.text, name));
  return products.length === 1 ? products[0] : null;
}

export const requestsBothProducts = (request: string) =>
  /(?:المنتجين|المنتجان|كليهما)|\bboth (?:of )?(?:the )?(?:selected )?(?:products|items)\b/iu.test(request);

export const requestsNewAd = (request: string) =>
  /(?:بدي|أريد|اريد|اعمل|اعملي|صمّم|صمم|جهّز|جهز)[^.!؟]{0,25}(?:إعلان|اعلان)\s+(?:جديد|ثاني|تان[يٍ])|\b(?:create|make|start|want|need|prepare|draft) (?:me )?(?:(?:a |an |the )?(?:new|separate) ad|another ad)\b/iu.test(request);

export function selectedCatalogProducts(snapshot: MarketingSnapshot, request: string, proposed: unknown = []): CatalogProduct[] {
  const catalog = sortedProducts(snapshot);
  const explicit = catalog.find(({ id }) => id === snapshot.customerSelection?.productId);
  if (explicit) return [explicit];
  const named = catalog.filter((product) => mentions(request, product.name));
  if (named.length) {
    // A shorter product name inside a longer matched name is not itself a separate selection.
    return named.filter((product) => {
      const longer = named.filter((other) => other !== product && mentions(other.name, product.name));
      const remainder = longer.reduce((value, other) => value.split(norm(other.name)).join(" "), norm(request));
      return mentions(remainder, product.name);
    });
  }
  if (requestsBothProducts(request)) {
    const confirmedIds = snapshot.campaignPreferences?.productIds ?? snapshot.previousBrief?.productIds ?? [];
    const pair = catalog.filter((product) => confirmedIds.includes(product.id));
    return pair.length === 2 ? pair : catalog.length === 2 ? catalog : [];
  }
  const contextual = contextualArabicProducts(snapshot, request);
  if (contextual.length === 1) return contextual;
  if (/\b(?:new (?:items|products)|new arrivals)\b|(?:منتجات جديدة|المنتجات الجديدة|تشكيلة جديدة)/iu.test(request)) return catalog.slice(0, 2);
  const confirmed = snapshot.campaignPreferences?.productIds ?? snapshot.previousBrief?.productIds ?? [];
  if (confirmed.length) {
    const retained = catalog.filter((product) => confirmed.includes(product.id));
    if (retained.length) return retained;
  }
  const saved = catalog.filter((product) => norm(product.name) === norm(snapshot.draftFacts.productName ?? ""));
  if (saved.length === 1) return saved;
  if (/\b(?:newest|latest|most recent)\b|(?:أحدث|احدث|آخر منتج|اخر منتج)/iu.test(request)) return catalog.slice(0, 1);
  if (/\b(?:all|every)\s+(?:\w+\s+)?(?:products?|catalog)\b|(?:كل|جميع)\s+(?:ال)?منتجات/iu.test(request)) return catalog.slice(0, 20);
  const choices = Array.isArray(proposed) ? proposed.map(text).filter(Boolean) : [];
  if (/\b(?:choose|pick|select|recommend|rotate)\b|اختار|اختر|اقترح|نو[ّع]/iu.test(request) && choices.length) {
    const matched = catalog.filter((product) => choices.some((name) => norm(name) === norm(product.name)));
    if (matched.length === new Set(choices.map(norm)).size) return matched;
  }
  return catalog.length === 1 && !snapshot.draftFacts.productName ? catalog : [];
}

export function compactMarketingContext(snapshot: MarketingSnapshot, request: string) {
  const selected = selectedCatalogProducts(snapshot, request);
  const hasPhoto = (product: CatalogProduct) => snapshot.assets.some((asset) => asset.id === product.photoAssetId && asset.kind === "product_photo");
  const workspaceAudienceOnly = !snapshot.previousBrief && !snapshot.campaignPreferences
    && norm(snapshot.draftFacts.audience ?? "") === norm(snapshot.targetCustomers);
  return {
    customer: { name: snapshot.customerName, preferences: snapshot.persistentPreferences },
    pendingQuestion: snapshot.pendingQuestion ?? null,
    business: {
      name: snapshot.name, category: snapshot.category, description: snapshot.description.slice(0, 500),
      services: snapshot.productsServices.slice(0, 300), audience: snapshot.targetCustomers.slice(0, 250),
      location: snapshot.location, goals: snapshot.marketingGoals.slice(0, 250),
      website: snapshot.website, contact: snapshot.publicContact?.slice(0, 250) || null,
    },
    brand: { personality: snapshot.brandPersonality.slice(0, 250), colors: snapshot.brandColors, hasLogo: snapshot.assets.some((asset) => asset.kind === "logo") },
    products: [...selected, ...sortedProducts(snapshot).filter((product) => !selected.includes(product))].slice(0, 20).map((product) => ({
      name: product.name, description: product.description.slice(0, 180), facts: (product.verifiedFacts ?? []).slice(0, 8), photo: hasPhoto(product),
    })),
    selectedProducts: selected.map((product) => product.name),
    workspace: snapshot.personalWorkspace ? "individual" : "business",
    selectedPhoto: Boolean(snapshot.selectedPhotoAssetId && snapshot.assets.some((asset) => asset.id === snapshot.selectedPhotoAssetId && asset.kind === "product_photo")),
    confirmedDirection: snapshot.campaignPreferences ? {
      objective: snapshot.campaignPreferences.objective, audience: snapshot.campaignPreferences.audience,
      format: snapshot.campaignPreferences.format, aspectRatio: snapshot.campaignPreferences.aspectRatio,
      channel: snapshot.campaignPreferences.channel, mood: snapshot.campaignPreferences.mood,
      products: snapshot.campaignPreferences.productName, noOffers: snapshot.campaignPreferences.noOffers,
      calendarRequested: snapshot.campaignPreferences.calendarRequested,
    } : null,
    previousAd: snapshot.previousBrief ? {
      subject: snapshot.previousBrief.subject ?? null,
      concept: snapshot.previousBrief.concept, headline: snapshot.previousBrief.headline, caption: snapshot.previousBrief.caption,
      cta: snapshot.previousBrief.cta, artDirection: snapshot.previousBrief.artDirection,
      composition: snapshot.previousBrief.composition, lighting: snapshot.previousBrief.lighting,
      environment: snapshot.previousBrief.environment, cameraDirection: snapshot.previousBrief.cameraDirection,
      palette: snapshot.previousBrief.palette,
    } : null,
    activeCampaign: snapshot.activeCampaign ?? null,
    currentCalendar: snapshot.previousCalendar ? {
      days: snapshot.previousCalendar.durationDays, startDate: snapshot.previousCalendar.entries[0]?.date,
      themes: [...new Set(snapshot.previousCalendar.entries.map((entry) => entry.concept))].slice(0, 8),
    } : null,
    customerPreferences: {
      ...snapshot.draftFacts,
      audience: workspaceAudienceOnly ? null : snapshot.draftFacts.audience,
      offer: excludesOffers(request) ? null : approvedOfferFor(snapshot),
    },
    history: snapshot.campaigns.slice(0, 5).map(({ productName, objective, status, conceptTitle, hasAd }) => ({ productName, objective, status, conceptTitle, hasAd })),
    noOffers: snapshot.persistentPreferences?.noOffers === true || excludesOffers(request),
    date: new Date().toISOString().slice(0, 10),
  };
}

export function formatFrom(request: string): CreativeBrief["format"] {
  const declared = request.toLowerCase().match(/(?:^|\n)requested format:\s*(image|video|both)\b/)?.[1];
  if (declared === "image" || declared === "video" || declared === "both") return declared;
  const value = norm(request);
  if (/\b(?:images?|photos?|stills?)\s+(?:and|plus)\s+(?:videos?|reels?)\b|صور[ة]? وفيديو|فيديو وصور[ة]?/.test(value)) return "both";
  if (/\b(?:video|reel) (?:ad|for)\b|(?:اعلان فيديو|فيديو للمنتج|ريل للمنتج)/.test(value)) return "video";
  if (/\b(?:video|reel)\b|(?:فيديو|ريلز?)/.test(value)) return "video";
  if (/\b(?:images?|stills?|photos?)\s+(?:ads?|posts?|for)\b|\b(?:make|create)\s+(?:it\s+)?(?:an?\s+)?(?:image|still|photo)\b|(?:اعلان صوره|اعلان صورة|بوستر)/.test(value)) return "image";
  if (/\b(?:format to|switch to|use an?)\s+(?:image|photo)\b|(?:خليها|خليه) (?:صورة|صوره)/.test(value)) return "image";
  return null;
}

export function channelFrom(request: string): string | null {
  const value = norm(request);
  if (/instagram|انست[غقج]رام/.test(value)) return "instagram";
  if (/facebook|فيس بوك|فيسبوك/.test(value)) return "facebook";
  if (/tiktok|تيك توك/.test(value)) return "tiktok";
  if (/linkedin|لينكد ان/.test(value)) return "linkedin";
  if (/youtube|يوتيوب/.test(value)) return "youtube";
  if (/whatsapp|واتساب|واتس اب/.test(value)) return "whatsapp";
  return null;
}

const allowedChannels = new Set(["instagram", "facebook", "tiktok", "whatsapp", "website", "linkedin", "youtube"]);
const allowedAspects = new Set(["4:5", "1:1", "9:16"]);
const allowedFormats = new Set(["image", "video", "both"]);

export function isRecurringRequest(text: string): boolean {
  return /\b(?:every day|daily|content calendar|for (?:a|one) month)\b|كل يوم|يومي|تقويم|لمدة شهر/iu.test(text);
}

export function normalizeChannel(value: unknown): string | null {
  const name = text(value).split(/https?:\/\/|[;؛،,|\n]/iu, 1)[0].replace(/\s+$/, "").replace(/:\s*$/, "");
  const normalized = norm(name);
  if (allowedChannels.has(normalized)) return normalized;
  if (normalized === "ig") return "instagram";
  if (/^(?:انست[غقج]رام|فيس ?بوك|تيك توك|واتس ?اب|لينكد ان|يوتيوب)$/.test(normalized)) return channelFrom(name);
  const platform = normalized.match(/^(instagram|facebook|tiktok|linkedin|youtube) (?:feed|reels?|stories|shorts|posts?)$/)?.[1];
  return platform ?? null;
}

function urls(value: string) {
  return (value.match(/https?:\/\/[^\s<>،؛]+/giu) ?? []).map((url) => url.replace(/[.,!?،؛]+$/, ""));
}

function normalizeDestination(value: string): string | null {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function knownDestinations(snapshot: MarketingSnapshot): Set<string> {
  return new Set(urls(`${snapshot.website} ${snapshot.publicContact ?? ""}`).map(normalizeDestination).filter((url): url is string => Boolean(url)));
}

export function requestedCalendarDates(request: string) {
  const value = digits(request);
  const duration = value.match(/(?:for\s+|لمدة\s+)(\d{1,2})\s*(?:days?|يوم)|\b(\d{1,2})\s+(?:daily\s+)?(?:posts?|ads?)\b/iu);
  const days = duration ? Number(duration[1] ?? duration[2]) : /لمدة شهر|for (?:a|one) month/iu.test(value) ? 30 : null;
  const start = value.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] ?? null;
  return { days, start };
}

const revisionCues = {
  objective: /\b(?:change|switch|update|revise|shift|set)\s+(?:(?:the|our|my)\s+)?(?:objective|goal)\b|\b(?:optimi[zs]e for|instead (?:aim|focus) for)\b|(?:غي[ّ]?ر|بد[ّ]?ل) (?:الهدف|الغرض)|بدل الوعي/iu,
  audience: /\b(?:change|switch|update|revise|shift|set)\s+(?:(?:the|our|my)\s+)?(?:audience|target)\b|\b(?:target|instead reach) (?!audience\b)|(?:غي[ّ]?ر|بد[ّ]?ل) (?:الجمهور|الفئة)|استهدف|استهدفي|للناس بدل/iu,
  artDirection: /\b(?:mood|palette|tone|visual approach|(?:make|keep) (?:it|them) (?:more )?(?:elegant|luxurious|playful|premium|simple))\b|(?:خلي|خلّي|خليهم)[^.!؟]{0,24}(?:فخم|بسيط|هادئ|مرح)|(?:غي[ّ]?ر|بد[ّ]?ل) (?:الألوان|الأسلوب|الطابع)/iu,
};

export function supportedCTA(action: string, objective: string, snapshot: MarketingSnapshot, channel: string): boolean {
  const contact = snapshot.publicContact ?? "";
  const verified = `${snapshot.website} ${contact}`.toLowerCase();
  const trusted = knownDestinations(snapshot);
  for (const url of urls(action)) {
    if (!trusted.has(normalizeDestination(url) ?? "")) return false;
  }
  if (/whatsapp|واتساب|واتس اب/iu.test(action) && !/whatsapp|واتساب|واتس اب|wa\.me/iu.test(verified)) return false;
  if (/\b(?:on (?:our|the) (?:website|site)|order online|website)\b|عبر الموقع|الموقع الإلكتروني/iu.test(action) && !snapshot.website) return false;
  if (/\b(?:call (?:us|me|to))\b|اتصل/iu.test(action) && !/\d[\s()+-]*\d/.test(contact)) return false;
  if (/\b(?:dm|message)\b|راسل/iu.test(action) && !["instagram", "facebook", "tiktok", "linkedin", "whatsapp"].includes(channel) && !contact) return false;
  if (/\b(?:website (?:purchases|orders|sales|visits))\b|(?:شراء|طلبات|زيارات) (?:عبر|من) الموقع/iu.test(objective)) {
    return Boolean(snapshot.website && /\b(?:shop|order|buy|visit|website|site|browse)\b|تسوق|تسوّق|اطلب|تصفح|الموقع/iu.test(action));
  }
  if (/\b(?:book|booking|appointment|reserve)\b|حجز|موعد/iu.test(objective)) {
    return /\b(?:book|reserve|message|call|ask|contact|visit|dm)\b|احجز|الحجز|موعد|تواصل|راسل|استفسر/iu.test(action);
  }
  return true;
}

const selfPromotion = /\b(?:advertise|promote|market) (?:for )?(?:yourself|your (?:own )?app)\b|(?:اعلن|سوق|اعمل اعلان) (?:عن نفسك|لنفسك|لتطبيقك)/iu;

/** The subject name must come from what the customer or profile actually said, not from the model. */
function groundedName(name: string, said: string): boolean {
  const source = new Set(norm(digits(said)).split(" "));
  const words = norm(digits(name)).split(" ");
  return words.some((word) => /\p{L}/u.test(word)) && words.every((word) => source.has(word));
}

const subjectName = (value: unknown) => text(value).replace(/\s+/g, " ");
const sourceText = (value: string) => norm(digits(value));
const usableSubjectName = (value: string) => value.length >= 2 && value.length <= 100 && /\p{L}/u.test(value) && !/https?:|[<>]/iu.test(value);
const workspaceSubjectContext = (snapshot: MarketingSnapshot) =>
  [snapshot.name, snapshot.category, snapshot.description, snapshot.productsServices].join(" ");

/** The customer asked for the brief now, delegated the direction, or named the exact ad to prepare. */
export function customerWantsDraftNow(value: string): boolean {
  if (requestsNewAd(value) || requestsAdGeneration(value)) return true;
  const said = norm(value);
  if (/^(?:do (?:the |an )?ad|make it|go ahead|prepare it)$/u.test(said)) return true;
  if (/\b(?:you decide|your call|up to you)\b|(?:انت|أنت) (?:قرر|تقرر)|على ذوقك/iu.test(value)) return true;
  if (/\b(?:prepare|draft|write|create|make) (?:the|my) (?:ad|advertisement|brief)\b/iu.test(value)) return true;
  if (/\b(?:make|create|prepare|write|draft|design) (?:me )?(?:an?|the|my) (?:ad|advertisement|brief)\b[^.?\n]{0,80}\b(?:for|about|of|selling)\b/iu.test(value)) return true;
  return /(?:اعملي|اعمل|صمم|جهز|جهّز|بدي|اريد|أريد)[^.؟\n]{0,40}(?:إعلان|اعلان)[^.؟\n]{0,40}(?:ل|عن|بيع)/u.test(value);
}

/** Facts the customer can add at any point without being asked to start over. */
export function addsAdvertisedDetail(value: string): boolean {
  return /\b(?:mileage|kilomet(?:er|re)s?|km|year|model year|price|asking|color|colour|owners?|condition|service history|photos?|pictures?|headline)\b|\d{3,}|كم|ممشى|كيلو|سعر|ثمن|درهم|ريال|لون|موديل|صور[ةه]|حاله|حالة|عنوان/iu.test(value);
}

export function requestsAdGeneration(value: string): boolean {
  return /^(?:please )?(?:generate|render) (?:it|this|(?:(?:the|my|our|an?) )?(?:ad|advertisement|image|creative))(?: (?:now|please))?$|^(?:ولد|انشئ|جهز|طلع|اعمل|صمم) (?:لي )?(?:ال)?(?:اعلان|صور[ةه])(?: (?:هلا|الان))?$/u.test(norm(value));
}

export function asksForDraftLocation(value: string): boolean {
  return /^(?:where|where (?:is|can i (?:find|see|review)) (?:it|(?:the|my) (?:draft|ad|quote))|where s (?:the|my) draft|where (?:do|can) i approve(?: it| the ad)?|وين|اين|(?:وين|اين) (?:المسود[ةه]|التكلف[ةه]|الاعلان)|وين (?:براجع|بلاقي) (?:الاعلان|المسود[ةه]))$/u.test(norm(value));
}

/** A question about the conversation's current ad: where it is, whether it is ready, or what happens next. */
export function asksForCampaignProgress(value: string): boolean {
  const said = norm(value).replace(/^(?:ok(?:ay)? |so |and |well |طيب |اوك |و )/u, "");
  return asksForDraftLocation(said) || requestsAdGeneration(said) || /^(?:وينه|وينها|فينه|فينها|اينه|اينها)$/u.test(said)
    || /^(?:where(?: s| is)?(?: (?:the|my|our))? (?:ad|advert|advertisement|image|picture|design|creative|draft|quote|preview)(?: now)?|(?:show|open|send|give)(?: me)? (?:it|(?:the|my) (?:ad|advert|advertisement|image|design|draft|quote|preview))|(?:is|was) (?:it|the ad|my ad) (?:ready|done|finished)|(?:did|have) you (?:make|made|create|created|generate|generated|finish|finished) (?:it|the ad|my ad)|when (?:will|is) (?:it|the ad|my ad) (?:be )?ready|what(?: s| is)? next|what now|(?:what s|what is) the (?:status|next step)|status|(?:the )?ad)$/u.test(said)
    || /^(?:(?:وين|اين|فين) (?:صار |راح )?(?:ال)?(?:اعلان|صور[ةه]|تصميم|مسود[ةه]|تكلف[ةه]|معاين[ةه])(?: تبعي| حقي| الحين| هلا)?|(?:وريني|ورجيني|فرجيني|اعرض(?: لي)?|افتح|ابعت(?: لي)?) (?:ال)?(?:اعلان|صور[ةه]|تصميم|مسود[ةه]|تكلف[ةه])|(?:شو|ايش|وش|ماذا) (?:صار|الخطو[ةه] (?:الجاي[ةه]|التالي[ةه])|بعدين|بعد هيك)|(?:خلص|جهز|صار جاهز) (?:ال)?(?:اعلان|تصميم)|متى (?:يجهز|يخلص|بيجهز)(?: (?:ال)?اعلان)?|(?:ال)?اعلان)$/u.test(said);
}

export function draftReviewReply(language: import("../types").Language, status: "brief_ready" | "confirmed" | "preview"): string {
  if (status === "preview") return language === "ar" ? "افتح بطاقة معاينة الإعلان في هذه المحادثة." : "Open the ad preview card in this conversation.";
  return status === "confirmed"
    ? language === "ar" ? "افتح بطاقة الإعلان هنا واضغط «راجع تكلفة الصورة» لمراجعة السعر قبل الموافقة." : "Open the ad card here and tap Review image quote to see the cost before you approve."
    : language === "ar" ? "مسودة الإعلان موجودة هنا في المحادثة. افتح بطاقة الإعلان، واختَر كيف تحب يتواصلوا معك أو اختَر بدون معلومات تواصل، ثم اضغط «اعتماد الموجز»." : "Your ad draft is in this conversation. Open the ad card, review the brief, choose a contact method or no contact details, and tap Approve brief.";
}

// Recover a product only from customer turns in this ad. Creative copy can
// corroborate a noun, but it can never supply a brand, variant or model number.
export function describedItem(turns: string[], creative: string) {
  const words = (s: string) => norm(s).split(" ").map(w=>w.replace(/^ال(?=.{3})/u,"").replace(/ة$/u,"ه"));
  const evidence = new Set(words(creative));
  const clean = (s:string) => s.normalize("NFKC").replace(/[\u064b-\u065fـ]/gu,"").trim().replace(/[.!؟،,]+$/u,"");
  const safe = (s:string) => /^[\p{L}\p{N}][\p{L}\p{N} ’'-]{1,60}$/u.test(s) && s.split(/\s+/).length<=6 &&
    !/[\p{N}]{5}|ignore|instructions?|password|https?|تعليمات|تجاهل|سعر|درهم|للتواصل|خصم|عرض|كلمة مرور/iu.test(s);
  let item = "", extra = "", brand = "";
  for (const turn of turns.slice(-12)) {
    const line = clean(turn);
    const lead = line.match(/^(?:(?:بدي|اريد|أريد|اعمل(?:لي|ي)?|صمم|جهز|لو سمحت|لي)\s+)*(?:ال)?(?:إعلان|اعلان|صورة|صوره)\s+(?:عن\s+|ل\s*)(.+)$/u)
      ?? line.match(/^(?:(?:i want|please|make|create|an?|the|new|me)\s+)*(?:ad|advertisement|image)\s+(?:for|of|about)\s+(?:(?:my|our|the|a|an)\s+)?(.+)$/iu);
    if (lead || requestsNewAd(line)) {
      item = extra = brand = "";
      if (!lead || !safe(lead[1])) continue;
      if (/^(?:بيع|تسويق|ترويج|selling|sale|myself|yourself|booking|خدم[ةه])(?:\s|$)/iu.test(lead[1])) continue;
      const candidate = lead[1].replace(/^ال(?=.{3})/u,"");
      const root = candidate.replace(/ي$/u,"");
      const subject = candidate.endsWith("ي") && root.length>=3 && evidence.has(norm(root)) ? root : candidate;
      if (!words(subject).some(w=>w.length>=3 && evidence.has(w)) ||
          /^(?:هذا|هالمنتج|شي|شيء|منتج|it|this|something|product|my product)$/iu.test(subject)) continue;
      item = subject;
      continue;
    }
    if (!item) continue;
    const named = line.match(/^(?:اسمها|اسمه|اسمهم|الماركة|الماركه|اسم المنتج|(?:it['’]s|its name is|it is|they are|they['’]re) called|(?:the )?(?:brand|name) is)\s*[:：]?\s+(.+)$/iu);
    if (named && safe(named[1])) {
      if (!/^(?:مش|مو|لا|not|unknown|what|شو|ايش|غير)(?:\s|$)/iu.test(named[1])) brand = named[1];
      continue;
    }
    if (!extra && !brand && safe(line) && line.split(/\s+/).length<=2 &&
        !/^(?:وين|اين|كيف|ليش|نعم|لا|تمام|موافق|اعمل|جهز|بدي|خلص|ok|yes|no|where|make|generate)/iu.test(line)) {
      if (/^(شمسي|طبي)[ةه]$/u.test(line) && item === "نظارات") extra = line.slice(0,-1) + "ة";
      else if (/^glasses$/iu.test(item) && /^sunglasses$/iu.test(line)) item=line;
      else if (words(line).every(w=>w.length>=3 && evidence.has(w)) && !mentions(item,line)) extra=line;
    }
  }
  if (!item) return;
  const base = [item, extra].filter(Boolean).join(" ");
  const name = brand && !mentions(base,brand) ? base + " " + brand : base;
  return usableSubjectName(name) ? { name, kind: "product" as const } : undefined;
}

function verifiedSubject(data: Record<string, unknown>, snapshot: MarketingSnapshot, requests: string[]): CreativeBrief["subject"] {
  const source = norm(requests.join("\n"));
  const candidate = record(data.subject);
  const kind = text(candidate?.kind) as AdSubjectKind;
  const name = subjectName(candidate?.name);
  if ((!name || norm(name) === "adpilot" || norm(name) === "ad pilot" || mentions(requests[0], "yourself")) && selfPromotion.test(source)) {
    return { name: "AdPilot", kind: "app" };
  }
  if (!usableSubjectName(name) || !adSubjectKinds.includes(kind)) return;
  const quotedName = subjectName(candidate?.sourceName);
  const prior = snapshot.previousBrief?.subject;
  const matchingPrior = prior?.kind === kind && [name, quotedName].some((value) => sourceText(value) === sourceText(prior.name)) ? prior : null;
  const details = [requests.join("\n"), matchingPrior?.name, workspaceSubjectContext(snapshot)].join(" ");
  const numericDetails = new Set(sourceText(details).split(" "));
  if (sourceText(name).split(" ").some((word) => /^\d+$/.test(word) && !numericDetails.has(word))) return;
  if (matchingPrior) return matchingPrior;
  const isCatalogName = (value: string) => snapshot.products.some((product) => sourceText(product.name) === sourceText(value));
  if (groundedName(name, details) && !isCatalogName(name)) return { name, kind };
  // A localized name may not match the customer's script. Store the quoted customer wording, not the unverified translation.
  if (usableSubjectName(quotedName) && !isCatalogName(quotedName) &&
      [...requests, workspaceSubjectContext(snapshot)].some((request) => mentions(digits(request), digits(quotedName)))) {
    return { name: quotedName, kind };
  }
}

export function validateCampaignProposal(raw: unknown, snapshot: MarketingSnapshot, request: string, language: import("../types").Language, previousRequests: string[] = [], subjectContext: string[] = [], changedFields: ReadonlySet<string> = new Set(), native = false) {
  const data = record(raw);
  if (requestsBothProducts(request) && selectedCatalogProducts(snapshot, request).length !== 2) return { error: "ambiguous_product" } as const;
  if (!data) return { error: "missing_brief" } as const;
  const previous = snapshot.previousBrief;
  const confirmed = snapshot.campaignPreferences;
  const requests = [request, ...previousRequests];
  const verified = verifiedSubject(data, snapshot, [...requests, ...subjectContext]);
  const canRecover = !previous?.subject && !previous?.productIds.length && !snapshot.customerSelection &&
    !snapshot.selectedPhotoAssetId && !(Array.isArray(data.products) && data.products.length) &&
    !snapshot.products.some(p => requests.some(turn => mentions(turn, p.name))) &&
    (data.format === "image" || !data.format);
  const inferred = canRecover ? describedItem([...previousRequests].reverse().concat(request),
    [data.concept, data.artDirection, data.headline, data.caption].map(text).join(" ")) : undefined;
  const proposedSubject = record(data.subject);
  // Never replace a rejected, unrelated proposal with a guessed product.
  const matchesCustomer = inferred && proposedSubject?.kind === "product" &&
    sourceText(text(proposedSubject.name)).replace(/ة/gu,"ه") === sourceText(inferred.name).replace(/ة/gu,"ه");
  const subject = matchesCustomer ? inferred : verified ?? (!proposedSubject ? inferred : undefined);
  const requestedProducts = Array.isArray(data.products) ? data.products.map(text).filter(Boolean) : [];
  const keepProducts = native && previous && !changedFields.has("subject") && !changedFields.has("productIds");
  const typedProducts = keepProducts ? previous.productIds
    : native && changedFields.has("productIds") && Array.isArray(data.productIds) ? data.productIds : null;
  const typedSelection = typedProducts?.map((id) => snapshot.products.find((item) => item.id === id));
  if (typedSelection?.some((item) => !item) || typedProducts && new Set(typedProducts).size !== typedProducts.length) {
    return { error: "unverified_products", field: "productIds" } as const;
  }
  const catalogSelection = typedProducts ? typedProducts.length > 0 : Boolean(snapshot.customerSelection?.productId)
    || requestsBothProducts(request) || snapshot.products.some(({ name }) => mentions(request, name));
  const useSubject = subject && !catalogSelection &&
    (!previous?.productIds.length || changedFields.has("subject") || groundedName(subject.name, request));
  // A model's suggestion is not customer authorization to replace an independent subject with a catalog item.
  if (record(data.subject) && (native ? !useSubject : !subject && !catalogSelection && snapshot.products.length)) {
    return { error: "unverified_subject", ...(native ? { field: "subject" as const } : {}) } as const;
  }
  const products = useSubject ? [] : typedSelection?.filter((item): item is CatalogProduct => Boolean(item))
    ?? requests.map((turn) => selectedCatalogProducts(snapshot, turn, data.products)).find((list) => list.length) ?? [];
  const allConstraints = requests.join("\n");
  if (snapshot.products.length && !products.length && !useSubject) return { error: "ambiguous_product" } as const;
  const proposedNames = requestedProducts;
  if (products.length && proposedNames.some((name) => !products.some((product) => norm(product.name) === norm(name)))) {
    return { error: "product_mismatch" } as const;
  }
  const subjectChanged = useSubject && previous?.subject && norm(previous.subject.name) !== norm(subject.name);
  const selectedPhoto = subjectChanged && !snapshot.customerSelection?.assetId ? null : snapshot.selectedPhotoAssetId;
  const linked = products.map((product) => product.photoAssetId);
  const changingProduct = previous?.productAssetIds.includes(selectedPhoto ?? "")
    && products.some((product) => !previous.productIds.includes(product.id) && mentions(request, product.name));
  if (selectedPhoto && linked.length === 1 && linked[0] && linked[0] !== selectedPhoto && !changingProduct) return { error: "photo_conflict" } as const;
  const photoIds = linked.length === 1 && !linked[0] && selectedPhoto ? [selectedPhoto]
    : linked.length ? linked : selectedPhoto ? [selectedPhoto] : [];
  const ownedPhotoIds = new Set(snapshot.assets.filter((asset) => asset.kind === "product_photo").map((asset) => asset.id));
  if (products.length > maxSunburstReferences) return { error: "too_many_products" } as const;
  if (products.length > 1 && (new Set(photoIds).size !== products.length || photoIds.some((id) => !id || !ownedPhotoIds.has(id)))) {
    return { error: "missing_photo" } as const;
  }
  const wantCatalogPhoto = /(?:catalog(?:ue)? (?:photo|image)|(?:photo|image) from (?:the )?catalog|صور[ةه] (?:المنتج من )?(?:الكتالوج|الدليل))/iu.test(allConstraints);
  if (wantCatalogPhoto && (!linked.length || linked.some((id) => !id || !ownedPhotoIds.has(id)))) return { error: "missing_photo" } as const;
  const wantsUploadedPhoto = /(?:use (?:the |my )?(?:photo|picture)(?: I (?:just )?uploaded)?|استخدم (?:صورتي|الصورة المرفوعة|الصورة اللي رفعتها))/iu.test(allConstraints);
  if (wantsUploadedPhoto && (!photoIds.length || photoIds.some((id) => !id || !ownedPhotoIds.has(id)))) return { error: "missing_photo" } as const;
  if (native && !useSubject && !products.length && !photoIds.some((id) => id && ownedPhotoIds.has(id))) {
    return { error: "missing_subject", field: "subject" } as const;
  }
  const format = (changedFields.has("format") ? text(data.format) : formatFrom(request)) ?? confirmed?.format ?? previous?.format ?? (allowedFormats.has(snapshot.draftFacts.format ?? "")
    ? snapshot.draftFacts.format : previousRequests.map(formatFrom).find(Boolean) ?? (text(data.format) || (useSubject ? "image" : "")));
  const readAspect = (value: string) => digits(value).match(/(?:4\s*:\s*5|1\s*:\s*1|9\s*:\s*16)/)?.[0].replace(/\s/g, "");
  const aspectRatio = (changedFields.has("aspectRatio") ? text(data.aspectRatio) : readAspect(request)) ?? confirmed?.aspectRatio ?? previous?.aspectRatio ?? readAspect(allConstraints) ?? (text(data.aspectRatio) || (useSubject ? (format === "video" ? "9:16" : "4:5") : ""));
  const channelChange = /\b(?:channel|platform|publish (?:on|to)|post (?:on|to)|switch to)\b|(?:غير المنصة|غيّر المنصة|انشر على|بدل انستغرام)/iu.test(request);
  const channel = (changedFields.has("channel") ? normalizeChannel(data.channel) : !previous || channelChange ? channelFrom(request) : null)
    ?? normalizeChannel(confirmed?.channel) ?? normalizeChannel(previous?.channel) ?? requests.map(channelFrom).find(Boolean) ?? normalizeChannel(data.channel) ?? (useSubject && !text(data.channel) ? "instagram" : null);
  const invalidSetting = !allowedFormats.has(format ?? "") ? "format" : !allowedAspects.has(aspectRatio) ? "aspectRatio"
    : !channel || !allowedChannels.has(channel) ? "channel" : null;
  if (invalidSetting || !channel) return { error: "incomplete_brief", field: invalidSetting } as const;
  const trusted = knownDestinations(snapshot);
  const proposedDestination = changedFields.has("destinationUrl") ? text(data.destinationUrl)
    : text(data.destinationUrl) || urls(text(data.channel))[0] || confirmed?.destinationUrl || previous?.destinationUrl;
  const destinationUrl = proposedDestination ? normalizeDestination(proposedDestination) : null;
  if (proposedDestination && (!destinationUrl || !trusted.has(destinationUrl))) return { error: "unsupported_destination" } as const;
  const facts = products.flatMap((product) => product.verifiedFacts ?? []);
  const noOffers = Boolean(snapshot.persistentPreferences?.noOffers || confirmed?.noOffers || previous?.noOffers) || excludesOffers(allConstraints);
  const offer = noOffers ? null : approvedOfferFor(snapshot);
  const independentDirection = useSubject && !groundedName(subject.name, workspaceSubjectContext(snapshot))
    && !(previous?.subject?.kind === subject.kind && sourceText(previous.subject.name) === sourceText(subject.name));
  const direction = (field: "objective" | "audience", profileDefault: string) => {
    const proposed = text(data[field]);
    if ((changedFields.has(field) || revisionCues[field].test(request)) && proposed) return proposed;
    const inherited = [confirmed?.[field], previous?.[field], snapshot.draftFacts[field]];
    const workspaceDefaults = [snapshot.persistentPreferences?.[field], profileDefault];
    if (!independentDirection) return inherited.find(Boolean) || proposed || workspaceDefaults.find(Boolean);
    // Keep a direction the customer named for this ad, but don't silently reuse another subject's audience or goal.
    const inheritedExact = [...inherited, ...workspaceDefaults].some((value) => value && norm(value) === norm(proposed));
    if (inheritedExact && !(field === "audience" && /^(everyone|الجميع)$/iu.test(proposed)) && !requests.some((turn) => mentions(turn, proposed))) return "";
    return proposed;
  };
  const fields: Record<string, unknown> = {
    ...data,
    objective: direction("objective", snapshot.marketingGoals),
    audience: direction("audience", snapshot.targetCustomers),
    cta: text(data.cta) || text(data.callToAction),
    productIds: products.map((product) => product.id),
    productAssetIds: [...new Set(photoIds.filter((id): id is string => typeof id === "string" && ownedPhotoIds.has(id)))],
    brandAssetIds: snapshot.assets.filter((asset) => asset.kind === "logo").slice(0, 1).map((asset) => asset.id),
    verifiedOffer: offer,
    language, format, aspectRatio, channel,
  };
  for (const key of ["objective", "audience", "cta", "concept", "artDirection", "composition", "lighting", "headline", "caption"] as const) {
    if (!text(fields[key])) return { error: "incomplete_brief", field: key } as const;
  }
  if (norm(text(fields.headline)) === norm(text(fields.caption))) return { error: "incomplete_brief" } as const;
  const adCopy = [fields.headline, fields.supportingCopy, fields.cta, fields.caption, fields.artDirection].map(text).join(" ");
  if (urls(adCopy).some((url) => !trusted.has(normalizeDestination(url) ?? ""))) return { error: "unsupported_destination" } as const;
  if ((useSubject || products.length) && snapshot.products.some((product) => !products.includes(product) && mentions(adCopy, product.name)
      && !products.some((allowed) => mentions(allowed.name, product.name))
      && !(useSubject && mentions(subject.name, product.name)))) return { error: "product_mismatch" } as const;
  if (!safeProposedCopy([fields.headline, fields.supportingCopy, fields.cta, fields.caption, fields.artDirection, fields.concept, fields.composition, fields.lighting, fields.environment, fields.cameraDirection].map(text).join("\n"), offer, facts, noOffers, allConstraints)) {
    return { error: "unsupported_claim" } as const;
  }
  if (!supportedCTA(text(fields.cta), text(fields.objective), snapshot, channel)) return { error: "unsupported_cta" } as const;
  const sameProducts = previous?.productIds.join() === products.map(({ id }) => id).join();
  const strategyInsight = text(data.insight) || (sameProducts ? previous?.insight : "") || "";
  const insightBasis = facts.find((fact) => norm(fact) === norm(text(data.insightBasis))) || facts[0] || snapshot.description;
  const canUseInsight = Boolean(insightBasis && /\b(?:may|might|could|hypothes\w*|test whether)\b|قد|ربما|نفترض|نجرب/iu.test(strategyInsight))
    && safeProposedCopy(strategyInsight, offer, facts, noOffers);
  fields.insight = canUseInsight ? strategyInsight : null;
  fields.sellingProposition = facts.find((fact) => norm(fact) === norm(text(data.sellingProposition) || previous?.sellingProposition || "")) ?? null;
  const message = text(data.message) || (sameProducts ? previous?.message : "") || "";
  const revisingArt = ["artDirection", "composition", "lighting", "cameraDirection", "environment", "mood", "palette"]
    .some((field) => changedFields.has(field)) || Boolean(subjectChanged) || revisionCues.artDirection.test(request);
  const mood = (!revisingArt && (confirmed?.mood || previous?.mood)) || text(data.mood) || confirmed?.mood || previous?.mood || "";
  fields.message = safeProposedCopy(message, offer, facts, noOffers) ? message : "";
  fields.mood = safeProposedCopy(mood, offer, facts, noOffers) ? mood : "";
  const priorPalette = previous?.palette?.length ? previous.palette : null;
  const proposedPalette = Array.isArray(data.palette) && data.palette.length ? data.palette : null;
  fields.palette = ((!revisingArt ? priorPalette : null) ?? proposedPalette ?? priorPalette ?? Object.values(snapshot.brandColors))
    .filter((color) => typeof color === "string" && /^#[a-f0-9]{6}$/i.test(color)).slice(0, 6);
  const checked = validateBrief(fields, {
    productIds: new Set(products.map(({ id }) => id)),
    assetIds: new Set(snapshot.assets.map(({ id }) => id)),
    evidence: evidenceText([offer ?? "", ...facts, allConstraints]),
  });
  if (!checked.ok) return { error: "unsupported_claim" } as const;
  return {
    brief: { ...checked.brief, ...(useSubject ? { subject } : {}), verification: "catalog_context" as const, noOffers, destinationUrl, insightBasis: canUseInsight ? insightBasis : null },
    products, facts, offer, noOffers,
  };
}

export function approvedStrategies(raw: unknown, proposal: { brief: CreativeBrief; facts: string[]; offer: string | null; noOffers: boolean }, single: boolean) {
  const rows = Array.isArray(raw) ? raw : [];
  const strategies = rows.slice(0, single ? 1 : 3).map((item) => {
    const row = record(item);
    return row ? { ...row, cta: text(row.cta) || text(row.callToAction) } : item;
  });
  const accepted = validateStrategies(strategies, evidenceText([proposal.offer ?? "", ...proposal.facts]));
  if (!accepted.ok || accepted.strategies.some((item) => !safeProposedCopy(Object.values(item).join(" "), proposal.offer, proposal.facts, proposal.noOffers))) return null;
  const primary = proposal.brief;
  if (single) {
    accepted.strategies[0] = {
      ...accepted.strategies[0], headline: primary.headline!, cta: primary.cta!,
      supportingCopy: primary.supportingCopy || "", visualDirection: primary.artDirection!,
      format: primary.format === "video" ? "video" : "image",
    };
  }
  return accepted.strategies;
}

type CalendarDirection = Pick<CreativeBrief, "verifiedOffer" | "productAssetIds" | "format" | "objective" | "noOffers"> &
  Partial<Pick<CreativeBrief, "language" | "mood">> & { reviseVisuals?: boolean };

export function dailyCalendar(raw: unknown, request: string, direction: CalendarDirection, products: CatalogProduct[], strategyTitle: string, snapshot: MarketingSnapshot) {
  const plan = record(raw);
  const confirmed = snapshot.campaignPreferences;
  const timing = requestedCalendarDates(request);
  const days = timing.days ?? confirmed?.calendarDays ?? snapshot.previousCalendar?.durationDays ?? plan?.days;
  if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 31) return null;
  const start = timing.start ?? confirmed?.calendarStartDate ?? snapshot.previousCalendar?.entries[0]?.date
    ?? (text(plan?.startDate) || new Date().toISOString().slice(0, 10));
  const first = Date.parse(start + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(first) || new Date(first).toISOString().slice(0, 10) !== start) return null;
  const evidence = evidenceText([direction.verifiedOffer ?? "", ...products.flatMap((product) => product.verifiedFacts ?? [])]);
  const prior = snapshot.previousCalendar;
  const language = direction.language === "ar" ? "ar" : "en";
  const ar = language === "ar";
  const offered = Array.isArray(plan?.themes) && plan.themes.length ? plan.themes : prior?.entries ?? [];
  const goals = [...new Set(offered.flatMap((value) => {
    const goal = text(record(value)?.objective).slice(0, 80);
    return goal && safeProposedCopy(goal, direction.verifiedOffer, [], Boolean(direction.noOffers)) ? [goal] : [];
  }))];
  const profileGoal = direction.objective && safeProposedCopy(direction.objective, direction.verifiedOffer, [], Boolean(direction.noOffers))
    ? direction.objective : ar ? "التعريف" : "Awareness";
  const websiteGoal = snapshot.website ? ar ? "زيارات الموقع" : "Website visits" : ar ? "الاهتمام" : "Consideration";
  const revision = (prior?.executionRevision ?? 0) + (prior && direction.reviseVisuals ? 1 : 0);
  const preferOriginalGoals = Boolean(prior) && !revisionCues.objective.test(request.split("\n", 1)[0]);
  const owned = new Set(snapshot.assets.filter(({ kind }) => kind === "product_photo").map(({ id }) => id));
  const brandColors = Object.values(snapshot.brandColors).filter((color) => /^#[0-9a-f]{6}$/i.test(color));
  const mood = direction.mood && safeProposedCopy(direction.mood, null, [], true) ? direction.mood : "";
  const entries = Array.from({ length: days }, (_, index) => {
    const execution = calendarExecution(index, revision, language);
    const product = products.length ? products[index % products.length] : null;
    const name = product?.name ?? snapshot.name;
    const fitsProduct = (goal: string) => snapshot.products.every((item) =>
      item.id === product?.id || !norm(goal).includes(norm(item.name)));
    const eligibleGoals = goals.filter(fitsProduct);
    const objectiveChoices = eligibleGoals.length > 1 ? eligibleGoals : [...new Set([eligibleGoals[0] ?? profileGoal, websiteGoal])];
    const old = prior?.entries[index];
    const oldGoal = preferOriginalGoals && old?.products.join() === (product?.name ?? "") && fitsProduct(old.objective) ? old.objective : null;
    const phaseGoal = objectiveChoices[(index + Math.floor(index / Math.max(products.length, 1))) % objectiveChoices.length];
    const format = direction.format === "both" ? (index + Math.floor(index / Math.max(products.length, 2))) % 2 === 0 ? "image" : "video"
      : direction.format === "video" ? "video" : "image";
    const photo = product?.photoAssetId;
    const requiredAssets = photo && owned.has(photo) && direction.productAssetIds.includes(photo) ? [photo]
      : !product ? direction.productAssetIds.filter((id) => owned.has(id)) : [];
    const visualDirection = [
      requiredAssets.length ? (ar ? `استخدم المرجع الأصلي لـ ${name}.` : `Use the original reference for ${name}.`)
        : (ar ? "اعتمد على النص والمشهد دون اختلاق عبوة أو صورة منتج." : "Use typography and setting without inventing a product image or package."),
      execution.composition, execution.lighting, execution.cameraDirection,
      mood, brandColors.length ? (ar ? `ألوان الهوية ${brandColors.join("، ")}` : `Brand colors ${brandColors.join(", ")}`) : "",
    ].filter(Boolean).join(" · ");
    return {
      ...execution, date: new Date(first + index * 86400000).toISOString().slice(0, 10),
      products: product ? [product.name] : [], objective: oldGoal || phaseGoal, format,
      copyDirection: `${name} · ${execution.message}`, visualDirection, requiredAssets,
    };
  });
  const checked = validateCalendar({ strategyTitle, durationDays: days, frequency: "daily", entries }, {
    strategyTitles: [strategyTitle], allowedConcepts: entries.map((entry) => entry.concept), evidence, distinctExecutions: true,
    imageRemaining: Math.max(0, snapshot.imageLimit - snapshot.paidImageCount),
    videoRemaining: Math.max(0, snapshot.videoLimit - snapshot.paidVideoCount),
    consumedImage: snapshot.paidImageCount, consumedVideo: snapshot.paidVideoCount,
  });
  return checked.ok ? { ...checked.calendar, executionRevision: revision } : null;
}
