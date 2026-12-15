export const AD_CANVASES = {
  feed: { width: 1080, height: 1350, aspectRatio: "4:5" },
  square: { width: 1080, height: 1080, aspectRatio: "1:1" },
  story: { width: 1080, height: 1920, aspectRatio: "9:16" },
} as const;

export type AdFormatName = keyof typeof AD_CANVASES;
export type CreativeApproach =
  | "premium_product"
  | "luxury_editorial"
  | "lifestyle"
  | "minimal"
  | "bold_promotional"
  | "conceptual"
  | "launch"
  | "collection"
  | "service"
  | "seasonal";

export type RegionRole = "scene" | "product" | "logo" | "headline" | "support" | "offer" | "cta";

export type LayoutRegion = {
  role: RegionRole;
  x: number;
  y: number;
  width: number;
  height: number;
  align: "left" | "right" | "center";
  fontSize?: number;
};

export type CreativeProductionSpec = {
  concept: string;
  objective: string;
  emotionalResponse: string;
  visualStory: string;
  heroSubject: string;
  productPlacement: string;
  environment: string;
  cameraAngle: string;
  cameraDistance: string;
  lighting: string;
  materials: string;
  palette: string[];
  composition: string;
  negativeSpace: string;
  visualHierarchy: string;
  typographyDirection: string;
  logoPlacement: string;
  headlinePlacement: string;
  ctaPlacement: string;
  format: AdFormatName;
  productPreservation: "exact" | "flexible" | "none";
  prohibitedChanges: string[];
  generationPrompt: string;
  negativeConstraints: string[];
  layout: LayoutRegion[];
  acceptance: string[];
  approach: CreativeApproach;
  headline: string;
  supportingCopy: string;
  cta: string;
  caption: string;
  productAssetIds: string[];
  logoAssetId: string | null;
};

const APPROACHES = new Set<CreativeApproach>([
  "premium_product", "luxury_editorial", "lifestyle", "minimal", "bold_promotional",
  "conceptual", "launch", "collection", "service", "seasonal",
]);

export function canvasFor(format: AdFormatName) {
  return AD_CANVASES[format];
}

export const PRODUCTION_SPEC_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "concept", "objective", "emotionalResponse", "visualStory", "heroSubject", "productPlacement",
    "environment", "cameraAngle", "cameraDistance", "lighting", "materials", "palette", "composition",
    "negativeSpace", "visualHierarchy", "typographyDirection", "logoPlacement", "headlinePlacement",
    "ctaPlacement", "format", "productPreservation", "prohibitedChanges", "generationPrompt",
    "negativeConstraints", "layout", "acceptance", "approach", "headline", "supportingCopy", "cta",
    "caption", "productAssetIds", "logoAssetId",
  ],
  properties: {
    concept: { type: "string" },
    objective: { type: "string" },
    emotionalResponse: { type: "string" },
    visualStory: { type: "string" },
    heroSubject: { type: "string" },
    productPlacement: { type: "string" },
    environment: { type: "string" },
    cameraAngle: { type: "string" },
    cameraDistance: { type: "string" },
    lighting: { type: "string" },
    materials: { type: "string" },
    palette: { type: "array", items: { type: "string" } },
    composition: { type: "string" },
    negativeSpace: { type: "string" },
    visualHierarchy: { type: "string" },
    typographyDirection: { type: "string" },
    logoPlacement: { type: "string" },
    headlinePlacement: { type: "string" },
    ctaPlacement: { type: "string" },
    format: { type: "string", enum: ["feed", "square", "story"] },
    productPreservation: { type: "string", enum: ["exact", "flexible", "none"] },
    prohibitedChanges: { type: "array", items: { type: "string" } },
    generationPrompt: { type: "string" },
    negativeConstraints: { type: "array", items: { type: "string" } },
    layout: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["role", "x", "y", "width", "height", "align"],
        properties: {
          role: { type: "string", enum: ["scene", "product", "logo", "headline", "support", "offer", "cta"] },
          x: { type: "number" },
          y: { type: "number" },
          width: { type: "number" },
          height: { type: "number" },
          align: { type: "string", enum: ["left", "right", "center"] },
        },
      },
    },
    acceptance: { type: "array", items: { type: "string" } },
    approach: {
      type: "string",
      enum: ["premium_product", "luxury_editorial", "lifestyle", "minimal", "bold_promotional", "conceptual", "launch", "collection", "service", "seasonal"],
    },
    headline: { type: "string" },
    supportingCopy: { type: "string" },
    cta: { type: "string" },
    caption: { type: "string" },
    productAssetIds: { type: "array", items: { type: "string" } },
    logoAssetId: { type: ["string", "null"] },
  },
} as const;

/** The canvas name is chosen by the server. Media type "image" and aspect "4:5" are not canvas names. */
export function applyServerCanvas(raw: unknown, canvasFormat: AdFormatName): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const data = { ...(raw as Record<string, unknown>) };
  data.format = canvasFormat;
  if (typeof data.approach === "string") data.approach = data.approach.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (typeof data.productPreservation === "string") data.productPreservation = data.productPreservation.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (Array.isArray(data.layout)) {
    data.layout = data.layout.map((region) => {
      if (!region || typeof region !== "object" || Array.isArray(region)) return region;
      const row = { ...(region as Record<string, unknown>) };
      if (row.align === "rtl") row.align = "right";
      if (row.align === "ltr") row.align = "left";
      return row;
    });
  }
  return data;
}

function text(value: unknown, max = 400): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function validateProductionSpec(raw: unknown, evidence: string): { ok: true; spec: CreativeProductionSpec } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Creative spec must be an object." };
  const data = raw as Record<string, unknown>;
  const format = data.format === "square" || data.format === "story" || data.format === "feed" ? data.format : null;
  if (!format) return { ok: false, error: "Format must be feed, square, or story." };
  const approach = typeof data.approach === "string" && APPROACHES.has(data.approach as CreativeApproach) ? data.approach as CreativeApproach : null;
  if (!approach) return { ok: false, error: "Approach is not one of the supported capabilities." };
  const preservation = data.productPreservation === "exact" || data.productPreservation === "flexible" || data.productPreservation === "none"
    ? data.productPreservation : null;
  if (!preservation) return { ok: false, error: "Product preservation must be exact, flexible, or none." };
  const layout = Array.isArray(data.layout) ? data.layout.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const role = row.role;
    if (role !== "scene" && role !== "product" && role !== "logo" && role !== "headline" && role !== "support" && role !== "offer" && role !== "cta") return [];
    const region: LayoutRegion = {
      role,
      x: Number(row.x),
      y: Number(row.y),
      width: Number(row.width),
      height: Number(row.height),
      align: row.align === "right" || row.align === "center" ? row.align : "left",
    };
    return [region];
  }) : [];
  const spec: CreativeProductionSpec = {
    concept: text(data.concept, 180),
    objective: text(data.objective),
    emotionalResponse: text(data.emotionalResponse),
    visualStory: text(data.visualStory, 600),
    heroSubject: text(data.heroSubject, 120),
    productPlacement: text(data.productPlacement),
    environment: text(data.environment),
    cameraAngle: text(data.cameraAngle, 80),
    cameraDistance: text(data.cameraDistance, 80),
    lighting: text(data.lighting),
    materials: text(data.materials),
    palette: Array.isArray(data.palette) ? data.palette.filter((item): item is string => typeof item === "string").slice(0, 6) : [],
    composition: text(data.composition),
    negativeSpace: text(data.negativeSpace),
    visualHierarchy: text(data.visualHierarchy),
    typographyDirection: text(data.typographyDirection),
    logoPlacement: text(data.logoPlacement),
    headlinePlacement: text(data.headlinePlacement),
    ctaPlacement: text(data.ctaPlacement),
    format,
    productPreservation: preservation,
    prohibitedChanges: Array.isArray(data.prohibitedChanges) ? data.prohibitedChanges.filter((item): item is string => typeof item === "string").slice(0, 8) : [],
    generationPrompt: text(data.generationPrompt, 1200),
    negativeConstraints: Array.isArray(data.negativeConstraints) ? data.negativeConstraints.filter((item): item is string => typeof item === "string").slice(0, 8) : [],
    layout,
    acceptance: Array.isArray(data.acceptance) ? data.acceptance.filter((item): item is string => typeof item === "string").slice(0, 8) : [],
    approach,
    headline: text(data.headline, 80),
    supportingCopy: text(data.supportingCopy, 160),
    cta: text(data.cta, 40),
    caption: text(data.caption, 500),
    productAssetIds: Array.isArray(data.productAssetIds) ? data.productAssetIds.filter((item): item is string => typeof item === "string") : [],
    logoAssetId: typeof data.logoAssetId === "string" ? data.logoAssetId : null,
  };
  if (!spec.concept || !spec.heroSubject || !spec.generationPrompt) return { ok: false, error: "Concept, hero subject, and generation prompt are required." };
  // Pixel boxes from the model are preferences. prepareCreativeLayout resolves them before an image is requested.
  const claims = `${spec.headline} ${spec.supportingCopy} ${spec.cta} ${spec.caption}`;
  const prices = claims.match(/\b\d+(?:\.\d+)?\s*%|\bAED\s*\d+(?:\.\d+)?/gi) ?? [];
  for (const price of prices) {
    const token = price.toLowerCase().replace(/\s+/g, " ");
    if (!evidence.toLowerCase().includes(token) && !evidence.toLowerCase().includes(token.replace(/\s/g, ""))) {
      return { ok: false, error: "The spec includes a price or discount that is not in the saved facts." };
    }
  }
  return { ok: true, spec };
}

export function validateLayout(spec: Pick<CreativeProductionSpec, "format" | "layout">): string | null {
  const canvas = canvasFor(spec.format);
  const margin = 48;
  const boxes = spec.layout.map((region) => ({
    ...region,
    x: region.x,
    y: region.y,
    width: region.width,
    height: region.height,
  }));
  for (const box of boxes) {
    if (![box.x, box.y, box.width, box.height].every((value) => Number.isFinite(value) && value >= 0)) return "A layout region is not a positive box.";
    if (box.width < 24 || box.height < 24) return "A layout region is too small to read.";
    if (box.x + box.width > canvas.width || box.y + box.height > canvas.height) return "A layout region leaves the canvas.";
    if (box.role === "scene") continue;
    if (box.x < margin || box.y < margin || box.x + box.width > canvas.width - margin || box.y + box.height > canvas.height - margin) {
      return "A layout region leaves the safe margin.";
    }
  }
  const textRoles = new Set<RegionRole>(["headline", "support", "offer", "cta", "logo", "product"]);
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      if (!textRoles.has(boxes[i].role) || !textRoles.has(boxes[j].role)) continue;
      if (overlaps(boxes[i], boxes[j])) return "Text or logo regions overlap.";
    }
  }
  return null;
}

function overlaps(a: LayoutRegion, b: LayoutRegion): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}
