export const adSubjectKinds = [
  "business", "service", "app", "digital_product", "brand", "product", "vehicle", "real_estate", "food", "event", "person",
] as const;
export type AdSubjectKind = typeof adSubjectKinds[number];
/** Without the customer's own photo, an image of these subjects can only be illustrative. */
export const likenessSubjectKinds: readonly AdSubjectKind[] = ["product", "vehicle", "real_estate", "food"];

export type CreativeBrief = {
  subject?: { name: string; kind: AdSubjectKind };
  verification?: "catalog_context";
  objective: string | null;
  productIds: string[];
  audience: string | null;
  insight: string | null;
  insightBasis?: string | null;
  noOffers?: boolean;
  sellingProposition: string | null;
  verifiedOffer: string | null;
  message: string | null;
  concept: string | null;
  artDirection: string | null;
  composition: string | null;
  lighting: string | null;
  environment: string | null;
  cameraDirection?: string | null;
  mood: string | null;
  palette: string[];
  productAssetIds: string[];
  brandAssetIds: string[];
  headline: string | null;
  supportingCopy: string | null;
  cta: string | null;
  caption: string | null;
  language: "en" | "ar" | null;
  format: "image" | "video" | "both" | null;
  aspectRatio: "4:5" | "9:16" | "1:1" | null;
  channel: string | null;
  destinationUrl?: string | null;
  brandConstraints: string[];
  prohibitedClaims: string[];
};

export type StrategyDraft = {
  title: string;
  hook: string;
  headline: string;
  supportingCopy: string;
  benefit: string;
  visualDirection: string;
  cta: string;
  format: "image" | "video";
};

export type CalendarEntry = {
  date: string;
  products: string[];
  objective: string;
  format: "image" | "video";
  concept: string;
  theme?: string;
  composition?: string;
  lighting?: string;
  cameraDirection?: string;
  message?: string;
  copyDirection: string;
  visualDirection: string;
  requiredAssets: string[];
  approvalStatus: "draft";
};

export type ContentCalendar = {
  strategyTitle: string;
  executionRevision?: number;
  durationDays: number;
  frequency: string;
  imageQuotaNote: string;
  videoQuotaNote: string;
  generatesMedia: false;
  proposedImageCount: number;
  proposedVideoCount: number;
  purchasedEntitlement: null;
  generationQuota: { imageRemaining: number; videoRemaining: number; limitsPlanning: false };
  consumedGeneration: { image: number; video: number };
  entries: CalendarEntry[];
};

const PRICE_SOURCE = "(?:\\b\\d+(?:\\.\\d+)?\\s*%|\\bAED\\s*\\d+(?:\\.\\d+)?|\\$\\s*\\d+(?:\\.\\d+)?|\\b\\d+(?:\\.\\d+)?\\s*(?:AED|Dhs|Dh)\\b)";
const UNSUPPORTED_SOURCE = "\\b(?:testimonial|customers love|as seen on|guaranteed|best-selling|went viral|ROI|impressions|5-star)\\b";

export function evidenceText(parts: string[]): string {
  return parts.filter(Boolean).join("\n").toLowerCase();
}

export function unsupportedClaims(text: string, evidence: string): string[] {
  const problems: string[] = [];
  const prices = text.match(new RegExp(PRICE_SOURCE, "gi")) ?? [];
  for (const price of prices) {
    const token = price.toLowerCase().replace(/\s+/g, " ");
    if (!evidence.includes(token) && !evidence.includes(token.replace(/\s/g, ""))) problems.push(price);
  }
  if (new RegExp(UNSUPPORTED_SOURCE, "i").test(text)) problems.push("unsupported performance or testimonial claim");
  return problems;
}

function text(value: unknown, max = 400): string | null {
  if (typeof value !== "string") return null;
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  return clean.slice(0, max);
}

function list(value: unknown, allowed?: Set<string>): string[] {
  if (!Array.isArray(value)) return [];
  const items = value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean);
  return allowed ? items.filter((item) => allowed.has(item)) : items.slice(0, 12);
}

export function emptyBrief(): CreativeBrief {
  return {
    objective: null,
    productIds: [],
    audience: null,
    insight: null,
    sellingProposition: null,
    verifiedOffer: null,
    message: null,
    concept: null,
    artDirection: null,
    composition: null,
    lighting: null,
    environment: null,
    mood: null,
    palette: [],
    productAssetIds: [],
    brandAssetIds: [],
    headline: null,
    supportingCopy: null,
    cta: null,
    caption: null,
    language: null,
    format: null,
    aspectRatio: null,
    channel: null,
    brandConstraints: [],
    prohibitedClaims: [
      "Do not invent prices, offers, testimonials, or performance.",
    ],
  };
}

export function validateBrief(
  raw: unknown,
  input: { evidence: string; productIds: Set<string>; assetIds: Set<string> },
): { ok: true; brief: CreativeBrief } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Brief must be an object." };
  const data = raw as Record<string, unknown>;
  const brief = emptyBrief();
  brief.objective = text(data.objective);
  brief.productIds = list(data.productIds, input.productIds);
  brief.audience = text(data.audience);
  brief.insight = text(data.insight);
  brief.sellingProposition = text(data.sellingProposition);
  brief.message = text(data.message);
  brief.concept = text(data.concept);
  brief.artDirection = text(data.artDirection, 800);
  brief.composition = text(data.composition);
  brief.lighting = text(data.lighting);
  brief.environment = text(data.environment);
  if (typeof data.cameraDirection === "string") brief.cameraDirection = text(data.cameraDirection);
  brief.mood = text(data.mood);
  brief.palette = list(data.palette).slice(0, 6);
  brief.productAssetIds = list(data.productAssetIds, input.assetIds);
  brief.brandAssetIds = list(data.brandAssetIds, input.assetIds);
  brief.headline = text(data.headline, 120);
  brief.supportingCopy = text(data.supportingCopy, 200);
  brief.cta = text(data.cta, 80) || text(data.callToAction, 80);
  brief.caption = text(data.caption, 500);
  brief.language = data.language === "ar" || data.language === "en" ? data.language : null;
  brief.format = data.format === "image" || data.format === "video" || data.format === "both" ? data.format : null;
  brief.aspectRatio = data.aspectRatio === "4:5" || data.aspectRatio === "9:16" || data.aspectRatio === "1:1" ? data.aspectRatio : null;
  brief.channel = text(data.channel, 40);
  brief.brandConstraints = list(data.brandConstraints);
  const offer = text(data.verifiedOffer, 80);
  const joined = Object.values(brief).filter((item) => typeof item === "string").join(" ");
  const problems = unsupportedClaims(`${joined} ${offer ?? ""}`, input.evidence);
  if (offer && unsupportedClaims(offer, input.evidence).length) {
    return { ok: false, error: "The offer is not in the saved facts." };
  }
  if (problems.length) return { ok: false, error: `Unsupported claim: ${problems[0]}` };
  brief.verifiedOffer = offer;
  if (Array.isArray(data.productIds) && brief.productIds.length !== data.productIds.filter((id) => typeof id === "string" && id.trim()).length) {
    return { ok: false, error: "A product id is not in this business catalog." };
  }
  return { ok: true, brief };
}

export function validateStrategies(
  raw: unknown,
  evidence: string,
): { ok: true; strategies: StrategyDraft[]; recommendedIndex: number } | { ok: false; error: string } {
  const data = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const rows = Array.isArray(data?.strategies) ? data.strategies : Array.isArray(raw) ? raw : null;
  if (!rows || rows.length < 1 || rows.length > 3) return { ok: false, error: "Provide one, two, or three strategies. Do not pad the list." };
  const strategies = rows.map((row) => {
    const item = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
    const format = item.format === "video" ? "video" : "image";
    return {
      title: text(item.title, 80) || "",
      hook: text(item.hook, 160) || "",
      headline: text(item.headline, 80) || "",
      supportingCopy: text(item.supportingCopy, 180) || "",
      benefit: text(item.benefit, 180) || "",
      visualDirection: text(item.visualDirection, 500) || "",
      cta: text(item.cta, 80) || "",
      format,
    } satisfies StrategyDraft;
  });
  if (strategies.some((item) => !item.title || !item.visualDirection)) {
    return { ok: false, error: "Each strategy needs a title and visual direction." };
  }
  const titles = new Set(strategies.map((item) => item.title.toLowerCase()));
  if (titles.size < strategies.length) return { ok: false, error: "Each strategy must be different." };
  const problems = unsupportedClaims(strategies.map((item) => Object.values(item).join(" ")).join("\n"), evidence);
  if (problems.length) return { ok: false, error: `Unsupported claim: ${problems[0]}` };
  const recommended = Number(data?.recommendedIndex);
  const recommendedIndex = Number.isInteger(recommended) && recommended >= 0 && recommended < strategies.length ? recommended : 0;
  return { ok: true, strategies, recommendedIndex };
}

export function validateCalendar(
  raw: unknown,
  input: { strategyTitles: string[]; allowedConcepts?: string[]; evidence: string; imageRemaining: number; videoRemaining: number; consumedImage?: number; consumedVideo?: number; distinctExecutions?: boolean },
): { ok: true; calendar: ContentCalendar } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Calendar must be an object." };
  const data = raw as Record<string, unknown>;
  const strategyTitle = text(data.strategyTitle, 80) || "";
  if (!input.strategyTitles.includes(strategyTitle)) {
    return { ok: false, error: "The calendar must use one of the saved strategies." };
  }
  const durationDays = Number(data.durationDays);
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 90) {
    return { ok: false, error: "Duration must be a whole number of days from 1 to 90." };
  }
  const frequency = text(data.frequency, 80) || "";
  if (!frequency) return { ok: false, error: "Frequency is required." };
  if (!Array.isArray(data.entries) || data.entries.length < 1 || data.entries.length > 31) {
    return { ok: false, error: "A proposed calendar needs 1 to 31 entries. This does not buy the ads." };
  }
  const entries: CalendarEntry[] = [];
  for (const row of data.entries) {
    if (!row || typeof row !== "object") return { ok: false, error: "Each calendar entry must be an object." };
    const item = row as Record<string, unknown>;
    const date = text(item.date, 20) || "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
      return { ok: false, error: "Each entry needs an ISO date." };
    }
    const concept = text(item.concept, 80) || "";
    if (concept !== strategyTitle && !input.allowedConcepts?.includes(concept)) {
      return { ok: false, error: "The entry has no approved creative direction." };
    }
    const format = item.format === "video" ? "video" : item.format === "image" ? "image" : null;
    if (!format) return { ok: false, error: "Each entry format is image or video." };
    const entry: CalendarEntry = {
      date,
      products: list(item.products),
      objective: text(item.objective) || "",
      format,
      concept,
      theme: text(item.theme, 80) ?? undefined,
      composition: text(item.composition) ?? undefined,
      lighting: text(item.lighting) ?? undefined,
      cameraDirection: text(item.cameraDirection) ?? undefined,
      message: text(item.message) ?? undefined,
      copyDirection: text(item.copyDirection) || "",
      visualDirection: text(item.visualDirection, input.distinctExecutions ? 760 : 400) || "",
      requiredAssets: list(item.requiredAssets),
      approvalStatus: "draft",
    };
    if (!entry.objective || !entry.visualDirection) return { ok: false, error: "Each entry needs an objective and visual direction." };
    const problems = unsupportedClaims(`${entry.copyDirection} ${entry.visualDirection} ${entry.objective}`, input.evidence);
    if (problems.length) return { ok: false, error: `Unsupported claim: ${problems[0]}` };
    entries.push(entry);
  }
  if (input.distinctExecutions && (entries.length !== durationDays || new Set(entries.map((entry) => entry.date)).size !== entries.length
      || (["concept", "visualDirection", "copyDirection"] as const).some((key) =>
        new Set(entries.map((entry) => entry[key].toLowerCase())).size !== entries.length)
      || entries.some((entry) => !entry.composition || !entry.lighting || !entry.cameraDirection || !entry.message || !entry.copyDirection))) {
    return { ok: false, error: "Each day needs a distinct execution with a complete direction." };
  }
  const images = entries.filter((item) => item.format === "image").length;
  const videos = entries.filter((item) => item.format === "video").length;
  return {
    ok: true,
    calendar: {
      strategyTitle,
      durationDays,
      frequency,
      imageQuotaNote: `${images} image entries proposed. Paid stills remaining for actual generation: ${input.imageRemaining}. A proposal is not a purchase.`,
      videoQuotaNote: `${videos} video entries proposed. Paid videos remaining for actual generation: ${input.videoRemaining}. A proposal is not a purchase.`,
      generatesMedia: false,
      proposedImageCount: images,
      proposedVideoCount: videos,
      purchasedEntitlement: null,
      generationQuota: { imageRemaining: input.imageRemaining, videoRemaining: input.videoRemaining, limitsPlanning: false },
      consumedGeneration: { image: input.consumedImage ?? 0, video: input.consumedVideo ?? 0 },
      entries,
    },
  };
}
