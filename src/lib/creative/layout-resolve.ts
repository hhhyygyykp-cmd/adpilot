import sharp from "sharp";
import { measureAdText } from "../media/compose-still";
import { sniff } from "../media/sniff";
import { separateProduct } from "./cutout";
import type { CreativeProductionSpec, LayoutRegion, RegionRole } from "./spec";
import { canvasFor, validateLayout } from "./spec";

const MARGIN = 48;

type Anchor = "left" | "center" | "right";
type Band = "top" | "middle" | "bottom";

/** Turns creative intent and optional pixel hints into a margin-safe layout. Does not call a model. */
export async function prepareCreativeLayout(spec: CreativeProductionSpec, input: {
  products: Buffer[];
  logo: Buffer | null;
}): Promise<{ ok: true; spec: CreativeProductionSpec } | { ok: false; error: string }> {
  for (const product of input.products) {
    if (!sniff(product)?.startsWith("image/")) return { ok: false, error: "A product file is not a jpeg, png, or webp. No image was requested." };
  }
  if (input.logo && !sniff(input.logo)?.startsWith("image/")) return { ok: false, error: "The logo file is not a jpeg, png, or webp. No image was requested." };
  if (spec.logoAssetId && !input.logo) return { ok: false, error: "The logo was required and was not loaded. No image was requested." };
  const products = [];
  for (const product of input.products) {
    const meta = await sharp(product).metadata();
    if (!meta.width || !meta.height) return { ok: false, error: "A product photograph has no dimensions. No image was requested." };
    products.push({ width: meta.width, height: meta.height });
  }
  let logo: { width: number; height: number } | null = null;
  if (input.logo) {
    const meta = await sharp(input.logo).metadata();
    if (!meta.width || !meta.height) return { ok: false, error: "The logo has no dimensions. No image was requested." };
    logo = { width: meta.width, height: meta.height };
  }
  if (spec.productPreservation === "exact") {
    if (input.products.length === 0) return { ok: false, error: "Exact product fidelity was requested, but no authorized product photograph was loaded. No image was requested." };
    for (const product of input.products) {
      const separated = await separateProduct(product);
      if (!separated.usable) return { ok: false, error: `${separated.reason} No image was requested.` };
    }
  }
  const layout = await resolveBoxes(spec, products, logo);
  if (!layout.ok) return layout;
  const error = validateLayout({ format: spec.format, layout: layout.layout });
  if (error) return { ok: false, error: `${error} The layout could not be resolved.` };
  const resolved = { ...spec, layout: layout.layout };
  if (resolved.productPreservation === "exact") resolved.generationPrompt = emptyScenePrompt(resolved);
  return { ok: true, spec: resolved };
}

/** Exact product pixels are composited later. The scene model must not draw a second bottle. */
export function emptyScenePrompt(spec: Pick<CreativeProductionSpec, "environment" | "lighting" | "cameraAngle" | "cameraDistance">): string {
  const scene = [spec.environment, spec.lighting, spec.cameraAngle, spec.cameraDistance]
    .map(stripProductWords)
    .filter(Boolean)
    .join(". ");
  return `Empty commercial set. ${scene}. No product, no bottle, no packaging, no label, no cap, no logo, no letters, no numbers.`.replace(/\s+/g, " ").trim();
}

function stripProductWords(value: string): string {
  return value
    .replace(/\b(perfumes?|bottles?|packaging|labels?|logos?|caps?|products?|amber[\s-]?oud|crystal|to emphasize the)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.])/g, "$1")
    .trim();
}

async function resolveBoxes(spec: CreativeProductionSpec, products: Array<{ width: number; height: number }>, logo: { width: number; height: number } | null): Promise<{ ok: true; layout: LayoutRegion[] } | { ok: false; error: string }> {
  const canvas = canvasFor(spec.format);
  const safe = { x: MARGIN, y: MARGIN, width: canvas.width - MARGIN * 2, height: canvas.height - MARGIN * 2 };
  const hints = scaleNormalizedHints(spec.layout.filter((region) => region.role !== "scene"), canvas);
  const align = textAlign(spec);
  const gap = /generous|ample|واسع/i.test(spec.negativeSpace) ? 28 : /tight|ضيق/i.test(spec.negativeSpace) ? 12 : 16;
  const split = /split|مقسوم/i.test(`${spec.composition} ${spec.productPlacement}`);
  const fullTextWidth = Math.round(/generous|ample|واسع/i.test(spec.negativeSpace) ? safe.width * 0.78 : safe.width);
  const textWidth = split ? Math.max(160, Math.round(safe.width * 0.42)) : fullTextWidth;
  const textX = align === "right" ? safe.x + safe.width - textWidth : align === "center" ? safe.x + Math.round((safe.width - textWidth) / 2) : safe.x;
  const productCount = Math.max(products.length > 0 || spec.productPreservation !== "none" || hints.some((region) => region.role === "product") ? 1 : 0, Math.min(3, Math.max(products.length, hints.filter((region) => region.role === "product").length)));
  const copies = [
    spec.headline.trim() ? { role: "headline" as const, text: spec.headline, start: 54, bold: true } : null,
    spec.supportingCopy.trim() ? { role: "support" as const, text: spec.supportingCopy, start: 28, bold: false } : null,
    spec.cta.trim() ? { role: "cta" as const, text: spec.cta, start: 28, bold: false } : null,
  ].filter((item): item is { role: "headline" | "support" | "cta"; text: string; start: number; bold: boolean } => Boolean(item));
  const logoTop = !/bottom|below|أسفل|lower|تحت/i.test(spec.logoPlacement);
  const logoSize = logo ? fitAspect(logo, 120, 84) : null;
  if (logo && !logoSize) return { ok: false, error: "The logo cannot keep its aspect ratio inside the safe margin. No image was requested." };
  let content = { x: safe.x, y: safe.y, width: safe.width, height: safe.height };
  if (logoSize) {
    content = logoTop
      ? { ...content, y: content.y + logoSize.height + gap, height: content.height - logoSize.height - gap }
      : { ...content, height: content.height - logoSize.height - gap };
  }
  const fitted = await fitStack(copies, textWidth, Math.round(content.height * 0.46), gap);
  if (!fitted) return { ok: false, error: "The copy does not fit the canvas at a readable size. No image was requested." };
  const textStack = fitted.reduce((sum, item) => sum + item.height, 0) + gap * Math.max(0, fitted.length - 1);
  const productAnchor = anchorFrom(spec.productPlacement, hintBias(hints, "product", canvas)?.x);
  const scene: LayoutRegion = { role: "scene", x: 0, y: 0, width: canvas.width, height: canvas.height, align };
  const layout: LayoutRegion[] = [scene];
  if (logoSize) {
    layout.push({
      role: "logo",
      x: align === "right" ? safe.x : safe.x + safe.width - logoSize.width,
      y: logoTop ? safe.y : safe.y + safe.height - logoSize.height,
      width: logoSize.width,
      height: logoSize.height,
      align: "center",
    });
  }
  const headlineAbove = fitted.filter((item) => item.role === "headline" && /above|أعلى|over|top/i.test(spec.headlinePlacement));
  const lowerCopy = headlineAbove.length ? fitted.filter((item) => !headlineAbove.includes(item)) : fitted;
  const upperStack = headlineAbove.reduce((sum, item) => sum + item.height, 0) + gap * Math.max(0, headlineAbove.length - 1);
  const lowerStack = lowerCopy.reduce((sum, item) => sum + item.height, 0) + gap * Math.max(0, lowerCopy.length - 1);
  let productBand = {
    x: content.x,
    y: content.y + (headlineAbove.length ? upperStack + gap : 0),
    width: content.width,
    height: Math.max(0, content.height - upperStack - lowerStack - (headlineAbove.length ? gap : 0) - (lowerCopy.length ? gap : 0)),
  };
  const textTop = content.y + content.height - lowerStack;
  if (split && productCount > 0) {
    const productWidth = Math.round(content.width * 0.52);
    const textColumn = content.width - productWidth - gap;
    productBand = {
      x: productAnchor === "right" ? content.x + content.width - productWidth : content.x,
      y: content.y,
      width: productWidth,
      height: content.height,
    };
    const columnX = productAnchor === "right" ? content.x : content.x + productWidth + gap;
    placeText(layout, fitted, columnX, content.y, textColumn, gap, align);
  } else if (headlineAbove.length) {
    placeText(layout, headlineAbove, textX, content.y, textWidth, gap, align);
    if (lowerCopy.length) placeText(layout, lowerCopy, textX, textTop, textWidth, gap, align);
  } else if (/headline first|text first|العنوان أولا/i.test(spec.visualHierarchy)) {
    placeText(layout, fitted, textX, content.y, textWidth, gap, align);
    productBand = { x: content.x, y: content.y + textStack + (fitted.length ? gap : 0), width: content.width, height: Math.max(0, content.height - textStack - (fitted.length ? gap : 0)) };
  } else {
    placeText(layout, fitted, textX, textTop, textWidth, gap, align);
  }
  if (productCount > 0) {
    const placed = placeProducts(productBand, productCount, products, productAnchor, gap);
    if (!placed) return { ok: false, error: "The product photograph cannot keep its aspect ratio and leave room for the copy. No image was requested." };
    layout.push(...placed);
  }
  return { ok: true, layout };
}

function placeText(layout: LayoutRegion[], fitted: Array<{ role: "headline" | "support" | "cta"; height: number; size: number }>, x: number, y: number, width: number, gap: number, align: Anchor) {
  let cursor = y;
  for (const item of fitted) {
    layout.push({ role: item.role, x, y: cursor, width, height: item.height, align, fontSize: item.size });
    cursor += item.height + gap;
  }
}

function placeProducts(band: { x: number; y: number; width: number; height: number }, count: number, sources: Array<{ width: number; height: number }>, anchor: Anchor, gap: number): LayoutRegion[] | null {
  if (band.width < 80 || band.height < 80) return null;
  const boxWidth = Math.floor((band.width - gap * (count - 1)) / count);
  const regions: LayoutRegion[] = [];
  for (let index = 0; index < count; index += 1) {
    const source = sources[index] ?? sources[0] ?? { width: 3, height: 4 };
    const fitted = fitAspect(source, boxWidth, band.height);
    if (!fitted) return null;
    const slotX = band.x + index * (boxWidth + gap);
    const x = anchor === "left" ? slotX : anchor === "right" ? slotX + boxWidth - fitted.width : slotX + Math.round((boxWidth - fitted.width) / 2);
    const y = band.y + Math.round((band.height - fitted.height) / 2);
    regions.push({ role: "product", x, y, width: fitted.width, height: fitted.height, align: "center" });
  }
  return regions;
}

async function fitStack(copies: Array<{ role: "headline" | "support" | "cta"; text: string; start: number; bold: boolean }>, width: number, maxStack: number, gap: number) {
  if (copies.length === 0) return [];
  for (let drop = 0; drop <= 8; drop += 1) {
    const fitted = [];
    let valid = true;
    for (const copy of copies) {
      const size = Math.max(22, copy.start - drop * 4);
      const measured = await measureAdText(copy.text, width, size, copy.bold, copy.role === "headline");
      if (!measured || measured.height < 8) {
        valid = false;
        break;
      }
      fitted.push({ role: copy.role, size, height: Math.max(24, measured.height) });
    }
    if (!valid) continue;
    const stack = fitted.reduce((sum, item) => sum + item.height, 0) + gap * Math.max(0, fitted.length - 1);
    if (stack <= maxStack) return fitted;
  }
  return null;
}

function fitAspect(source: { width: number; height: number }, maxWidth: number, maxHeight: number): { width: number; height: number } | null {
  if (source.width < 1 || source.height < 1 || maxWidth < 64 || maxHeight < 64) return null;
  const scale = Math.min(maxWidth / source.width, maxHeight / source.height);
  const width = Math.floor(source.width * scale);
  const height = Math.floor(source.height * scale);
  if (width < 64 || height < 64) return null;
  return { width, height };
}

function textAlign(spec: CreativeProductionSpec): Anchor {
  if (/\p{Script=Arabic}/u.test(spec.headline) || /arabic|rtl|عربي|يمين/i.test(spec.typographyDirection)) return "right";
  if (/center|وسط/i.test(spec.typographyDirection)) return "center";
  return "left";
}

function anchorFrom(placement: string, hint: Anchor | undefined): Anchor {
  if (hint) return hint;
  if (/right|يمين/i.test(placement)) return "right";
  if (/left|يسار/i.test(placement)) return "left";
  return "center";
}

function scaleNormalizedHints(hints: LayoutRegion[], canvas: { width: number; height: number }): LayoutRegion[] {
  const finite = hints.filter((region) => [region.x, region.y, region.width, region.height].every((value) => Number.isFinite(value)));
  if (!finite.length || canvas.width <= 100 || canvas.height <= 100) return hints;
  const max = Math.max(...finite.flatMap((region) => [region.x, region.y, region.width, region.height, region.x + region.width, region.y + region.height]));
  if (max > 100) return hints;
  return hints.map((region) => ({
    ...region,
    x: (region.x / 100) * canvas.width,
    y: (region.y / 100) * canvas.height,
    width: (region.width / 100) * canvas.width,
    height: (region.height / 100) * canvas.height,
  }));
}

function hintBias(hints: LayoutRegion[], role: RegionRole, canvas: { width: number; height: number }): { x: Anchor; y: Band } | null {
  const hint = hints.find((region) => region.role === role);
  if (!hint || ![hint.x, hint.y, hint.width, hint.height].every((value) => Number.isFinite(value))) return null;
  const cx = hint.x + hint.width / 2;
  const cy = hint.y + hint.height / 2;
  return {
    x: cx < canvas.width * 0.34 ? "left" : cx > canvas.width * 0.66 ? "right" : "center",
    y: cy < canvas.height * 0.34 ? "top" : cy > canvas.height * 0.66 ? "bottom" : "middle",
  };
}

