import type { CreativeBrief } from "../agent/brief";
import type { Campaign } from "../types";
import { type AdFormatName, type CreativeProductionSpec, type LayoutRegion, applyServerCanvas, canvasFor, validateProductionSpec } from "./spec";
import { sanitizeForDiagnostic } from "./diagnostic";

export const CREATIVE_DIRECTOR_INSTRUCTIONS = `You are the creative director for one advertisement. Use only the validated brief, the named products, the brand facts, and the reference assets in the payload. Do not invent a product shape, a price, a discount, a testimonial, or a logo. Do not apply a fixed scene for an industry. Choose one approach and one layout that fit this brief. Return one JSON object with the CreativeProductionSpec fields: concept, objective, emotionalResponse, visualStory, heroSubject, productPlacement, environment, cameraAngle, cameraDistance, lighting, materials, palette, composition, negativeSpace, visualHierarchy, typographyDirection, logoPlacement, headlinePlacement, ctaPlacement, format, productPreservation, prohibitedChanges, generationPrompt, negativeConstraints, layout, acceptance, approach, headline, supportingCopy, cta, caption, productAssetIds, logoAssetId. The generation prompt describes an empty scene when product preservation is exact. It must not ask for Arabic text, a price, a phone number, or a redrawn logo. Describe product placement, visual hierarchy, relative size, alignment, negative space, logo placement, typography direction, and composition. Any layout numbers are preferences. The server resolves pixels, margins, collisions, and aspect ratios. outputConstraint is server-controlled. mediaType "image" is the kind of file. aspectRatio such as "4:5" is the proportion. canvasFormat is feed, square, or story. Copy canvasFormat into format. Do not put "image" or an aspect ratio in format.`;

const APPROACH_CUES: Array<[RegExp, CreativeProductionSpec["approach"]]> = [
  [/editorial/i, "luxury_editorial"],
  [/lifestyle|حياة/i, "lifestyle"],
  [/minimal|بسيط/i, "minimal"],
  [/launch|إطلاق/i, "launch"],
  [/season|موسم|رمضان/i, "seasonal"],
  [/service|خدمة/i, "service"],
  [/collection|مجموعة/i, "collection"],
  [/promo|عرض|discount/i, "bold_promotional"],
  [/product|منتج/i, "premium_product"],
];

export function briefFromCampaign(campaign: Pick<Campaign, "marketingPlan" | "objective" | "offer" | "productName" | "audienceNote" | "formatPreference">): CreativeBrief {
  if (campaign.marketingPlan?.creativeBrief) return campaign.marketingPlan.creativeBrief;
  return {
    objective: campaign.objective,
    productIds: [],
    audience: campaign.audienceNote,
    insight: null,
    sellingProposition: null,
    verifiedOffer: campaign.offer,
    message: null,
    concept: null,
    artDirection: campaign.marketingPlan?.creativeDirection ?? null,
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
    format: campaign.formatPreference === "video" ? "video" : campaign.formatPreference === "both" ? "both" : "image",
    aspectRatio: null,
    channel: null,
    brandConstraints: [],
    prohibitedClaims: [],
  };
}

export function canvasFormatForBrief(brief: CreativeBrief): AdFormatName {
  if (brief.aspectRatio === "1:1") return "square";
  if (brief.aspectRatio === "9:16") return "story";
  return "feed";
}

export function directCreative(input: {
  brief: CreativeBrief;
  evidence: string;
  businessName: string;
  productName: string;
  canvasFormat?: AdFormatName;
  directorMode?: "model" | "brief";
  model?: (instructions: string, payload: unknown) => Promise<unknown>;
}): Promise<{ ok: true; spec: CreativeProductionSpec; source: "model" | "brief" } | { ok: false; error: string; diagnostic?: unknown }> {
  const canvasFormat = input.canvasFormat ?? canvasFormatForBrief(input.brief);
  if (input.directorMode === "brief") return Promise.resolve(compileFromBrief({ ...input, canvasFormat }));
  if (!input.model) {
    return Promise.resolve({
      ok: false,
      error: "The creative director model is not configured. The brief compiler was not used. Set OPENAI_API_KEY, or set ADPILOT_CREATIVE_DIRECTOR=brief to label the deterministic compiler.",
    });
  }
  const payload = {
    ...input,
    outputConstraint: { mediaType: "image", aspectRatio: canvasFor(canvasFormat).aspectRatio, canvasFormat },
  };
  return input.model(CREATIVE_DIRECTOR_INSTRUCTIONS, payload).then((raw) => {
    const parsed = validateProductionSpec(applyServerCanvas(raw, canvasFormat), input.evidence);
    if (!parsed.ok) return { ok: false as const, error: `Creative director response was rejected: ${parsed.error}`, diagnostic: sanitizeForDiagnostic(raw) };
    return { ok: true as const, spec: parsed.spec, source: "model" as const };
  }).catch((error: unknown) => ({
    ok: false as const,
    error: error instanceof Error ? error.message : "Creative director request failed.",
    diagnostic: diagnosticOf(error),
  }));
}

function diagnosticOf(error: unknown): unknown {
  if (!error || typeof error !== "object" || !("diagnostic" in error)) return undefined;
  return sanitizeForDiagnostic((error as { diagnostic?: unknown }).diagnostic);
}

function compileFromBrief(input: {
  brief: CreativeBrief;
  evidence: string;
  businessName: string;
  productName: string;
  canvasFormat: AdFormatName;
}): { ok: true; spec: CreativeProductionSpec; source: "brief" } | { ok: false; error: string } {
  const brief = input.brief;
  const direction = [brief.artDirection, brief.composition, brief.environment, brief.lighting, brief.mood].filter(Boolean).join(" ");
  if (!brief.concept && !brief.artDirection) return { ok: false, error: "The brief has no concept or art direction for this product." };
  if (!brief.environment && !brief.artDirection) return { ok: false, error: "The brief has no environment for this product." };
  const layoutKind = layoutCue(direction);
  if (!layoutKind) return { ok: false, error: "The brief does not name a composition. A live creative director call is required." };
  const format = input.canvasFormat;
  const approach = APPROACH_CUES.find(([pattern]) => pattern.test(direction))?.[1] ?? "conceptual";
  const exact = brief.productAssetIds.length > 0;
  const raw = {
    concept: brief.concept || brief.artDirection,
    objective: brief.objective || "",
    emotionalResponse: brief.mood || "",
    visualStory: brief.artDirection || brief.concept || "",
    heroSubject: input.productName || input.businessName,
    productPlacement: layoutKind,
    environment: brief.environment || brief.artDirection || "",
    cameraAngle: "Not specified in the brief",
    cameraDistance: "Not specified in the brief",
    lighting: brief.lighting || "",
    materials: "",
    palette: brief.palette,
    composition: brief.composition || layoutKind,
    negativeSpace: "Leave the text regions clear of the subject.",
    visualHierarchy: "Product first, then the verified headline, then the call to action.",
    typographyDirection: brief.language === "ar" ? "Arabic, right aligned" : "Latin, left aligned",
    logoPlacement: "Inside the safe margin",
    headlinePlacement: brief.headline ? "Dedicated text region" : "No headline",
    ctaPlacement: brief.cta ? "Dedicated text region" : "No call to action",
    format,
    productPreservation: exact ? "exact" : "none",
    prohibitedChanges: ["logo", "packaging", "label", "price", ...(brief.prohibitedClaims ?? [])].slice(0, 8),
    generationPrompt: scenePrompt(input.productName, brief, exact),
    negativeConstraints: ["no text", "no logo", "no watermark", "no extra product"],
    layout: layoutFor(format, layoutKind, Boolean(brief.headline), Boolean(brief.cta), brief.productAssetIds.length, brief.language === "ar" ? "right" : "left"),
    acceptance: ["Correct canvas", "Original product pixels when a photo exists", "No invented price"],
    approach,
    headline: brief.headline ?? "",
    supportingCopy: brief.supportingCopy ?? "",
    cta: brief.cta ?? "",
    caption: brief.caption ?? "",
    productAssetIds: brief.productAssetIds,
    logoAssetId: brief.brandAssetIds[0] ?? null,
  };
  const parsed = validateProductionSpec(raw, input.evidence);
  return parsed.ok ? { ...parsed, source: "brief" } : parsed;
}

function scenePrompt(productName: string, brief: CreativeBrief, exact: boolean): string {
  const scene = [brief.environment, brief.lighting, brief.artDirection].filter(Boolean).join(". ");
  if (exact) return `Empty commercial set for ${productName}. ${scene}. No product, no packaging, no logo, no letters, no numbers.`;
  return `Commercial photograph of ${productName}. ${scene}. No letters, no numbers, no logo.`;
}

function layoutCue(text: string): "split" | "full_bleed" | "minimal" | "collection" | "product" | null {
  if (/split|مقسوم/i.test(text)) return "split";
  if (/full[ -]?bleed|كامل/i.test(text)) return "full_bleed";
  if (/minimal|بسيط/i.test(text)) return "minimal";
  if (/collection|مجموعة/i.test(text)) return "collection";
  if (/product|منتج|hero|editorial|lifestyle|launch|service|season/i.test(text)) return "product";
  return null;
}

export function layoutFor(format: AdFormatName, kind: "split" | "full_bleed" | "minimal" | "collection" | "product", headline: boolean, cta: boolean, products: number, align: "left" | "right" = "left"): LayoutRegion[] {
  const canvas = canvasFor(format);
  const scene: LayoutRegion = { role: "scene", x: 0, y: 0, width: canvas.width, height: canvas.height, align };
  const text = (role: "headline" | "cta", x: number, y: number, width: number, height: number): LayoutRegion => ({ role, x, y, width, height, align });
  if (kind === "split") {
    return [
      scene,
      { role: "product", x: 72, y: 72, width: 936, height: Math.round(canvas.height * 0.42), align: "center" },
      { role: "logo", x: align === "right" ? canvas.width - 192 : 72, y: canvas.height - 200, width: 120, height: 96, align },
      ...(headline ? [text("headline", 72, canvas.height - 360, 936, 110)] : []),
      ...(cta ? [text("cta", 220, canvas.height - 210, 500, 72)] : []),
    ];
  }
  if (kind === "minimal") {
    return [
      scene,
      { role: "product", x: 160, y: 220, width: 760, height: Math.round(canvas.height * 0.5), align: "center" },
      { role: "logo", x: align === "right" ? 72 : canvas.width - 192, y: 72, width: 120, height: 96, align },
    ];
  }
  if (kind === "collection") {
    const count = Math.max(2, Math.min(products || 2, 3));
    const gap = 24;
    const width = Math.floor((936 - gap * (count - 1)) / count);
    return [
      scene,
      ...Array.from({ length: count }, (_, index): LayoutRegion => ({
        role: "product",
        x: 72 + index * (width + gap),
        y: 200,
        width,
        height: Math.round(canvas.height * 0.42),
        align: "center",
      })),
      { role: "logo", x: align === "right" ? canvas.width - 192 : 72, y: 72, width: 120, height: 96, align },
      ...(headline ? [text("headline", 72, canvas.height - 240, 936, 100)] : []),
    ];
  }
  return [
    scene,
    { role: "product", x: 120, y: 200, width: 840, height: Math.round(canvas.height * 0.48), align: "center" },
    { role: "logo", x: align === "right" ? canvas.width - 212 : 72, y: 72, width: 140, height: 96, align },
    ...(headline ? [text("headline", 72, canvas.height - 280, 936, 100)] : []),
    ...(cta ? [text("cta", 72, canvas.height - 150, 480, 72)] : []),
  ];
}
