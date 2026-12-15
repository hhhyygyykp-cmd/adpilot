import sharp from "sharp";
import { renderText } from "../media/compose-still";
import { addContactShadow, separateProduct, type ProductSeparation } from "./cutout";
import type { CreativeProductionSpec, LayoutRegion } from "./spec";
import { canvasFor, validateLayout } from "./spec";

export async function renderProduction(input: {
  spec: CreativeProductionSpec;
  scene: Buffer;
  products: Buffer[];
  logo: Buffer | null;
  accent: string;
}): Promise<{ buffer: Buffer; width: number; height: number; productPixelsPreserved: boolean; logoPresent: boolean; spec: CreativeProductionSpec; separations: ProductSeparation[]; segmentationUsable: boolean }> {
  const canvas = canvasFor(input.spec.format);
  const scene = await sharp(input.scene).rotate().resize(canvas.width, canvas.height, { fit: "contain", background: "#111111" }).png().toBuffer();
  const separations: ProductSeparation[] = [];
  for (const photo of input.products) separations.push(await separateProduct(photo));
  const spec = await fitLayoutToScene(scene, input.spec);
  const layers: sharp.OverlayOptions[] = [];
  let productIndex = 0;
  let preserved = false;
  for (const region of spec.layout) {
    if (region.role === "product") {
      const separated = separations[productIndex] ?? separations[0];
      productIndex += 1;
      if (!separated || input.spec.productPreservation === "none") continue;
      const source = separated.usable && separated.method !== "original" ? await addContactShadow(separated.image) : separated.image;
      const placed = await placeImage(source, region);
      layers.push({ input: placed, left: region.x, top: region.y });
      preserved = true;
    }
  }
  let logoPresent = false;
  const logoRegion = spec.layout.find((region) => region.role === "logo");
  if (input.logo && logoRegion) {
    const placed = await placeImage(input.logo, logoRegion);
    layers.push({ input: placed, left: logoRegion.x, top: logoRegion.y });
    logoPresent = true;
  }
  const copy = [
    ["headline", input.spec.headline],
    ["support", input.spec.supportingCopy],
    ["cta", input.spec.cta],
  ] as const;
  for (const [role, value] of copy) {
    const region = spec.layout.find((item) => item.role === role);
    if (!region || !value.trim()) continue;
    const text = await renderText(value, Math.floor(region.width), Math.floor(region.height), role === "headline" ? 54 : 28, "#f7f1e6", role === "headline", role === "headline");
    if (!text) continue;
    if (text.width > region.width || text.height > region.height) throw new Error("Ad text is too long to display clearly. Shorten it and try again.");
    const left = region.align === "center" ? region.x + Math.floor((region.width - text.width) / 2) : region.align === "right" ? region.x + region.width - text.width : region.x;
    layers.push({ input: text.buffer, left: Math.max(region.x, left), top: region.y });
  }
  const buffer = await sharp(scene).composite(layers).jpeg({ quality: 92 }).toBuffer();
  const meta = await sharp(buffer).metadata();
  return {
    buffer,
    width: meta.width ?? canvas.width,
    height: meta.height ?? canvas.height,
    productPixelsPreserved: preserved,
    logoPresent,
    spec,
    separations,
    segmentationUsable: input.spec.productPreservation !== "exact" || separations.every((item) => item.usable),
  };
}

async function fitLayoutToScene(scene: Buffer, spec: CreativeProductionSpec): Promise<CreativeProductionSpec> {
  const canvas = canvasFor(spec.format);
  const layout = spec.layout.map((region) => ({ ...region }));
  for (const region of layout) {
    if (region.role !== "headline" && region.role !== "support" && region.role !== "cta") continue;
    const copy = region.role === "headline" ? spec.headline : region.role === "support" ? spec.supportingCopy : spec.cta;
    if (!copy.trim()) continue;
    const current = await tone(scene, region);
    if (current.mean <= 150) continue;
    const candidates = [72, canvas.height - region.height - 72, Math.round(canvas.height / 2 - region.height / 2)];
    const next = await firstReadable(scene, region, layout, candidates, canvas.height);
    if (!next) throw new Error("The scene has no dark area for light text. The advertisement was not finished.");
    region.y = next;
  }
  const logo = layout.find((region) => region.role === "logo");
  if (logo && spec.logoAssetId) {
    const current = await tone(scene, logo);
    if (current.stdev > 48) {
      const corners = [
        { x: 72, y: 72 },
        { x: canvas.width - logo.width - 72, y: 72 },
        { x: 72, y: canvas.height - logo.height - 72 },
        { x: canvas.width - logo.width - 72, y: canvas.height - logo.height - 72 },
      ];
      let calm: { x: number; y: number } | null = null;
      for (const corner of corners) {
        const probe = { ...logo, ...corner };
        if (overlapsAny(probe, layout.filter((item) => item !== logo && item.role !== "scene"))) continue;
        const sample = await tone(scene, probe);
        if (sample.stdev <= 40) {
          calm = corner;
          break;
        }
      }
      if (!calm) throw new Error("The logo has no calm area in the scene. The advertisement was not finished.");
      logo.x = calm.x;
      logo.y = calm.y;
    }
  }
  const error = validateLayout({ format: spec.format, layout });
  if (error) throw new Error(error);
  return { ...spec, layout };
}

async function firstReadable(scene: Buffer, region: LayoutRegion, layout: LayoutRegion[], candidates: number[], canvasHeight: number): Promise<number | null> {
  for (const y of candidates) {
    const probe = { ...region, y };
    if (probe.y < 48 || probe.y + probe.height > canvasHeight - 48) continue;
    if (overlapsAny(probe, layout.filter((item) => item !== region && item.role !== "scene"))) continue;
    const sample = await tone(scene, probe);
    if (sample.mean <= 140) return y;
  }
  return null;
}

async function tone(scene: Buffer, region: LayoutRegion): Promise<{ mean: number; stdev: number }> {
  const stats = await sharp(scene).extract({
    left: Math.round(region.x),
    top: Math.round(region.y),
    width: Math.round(region.width),
    height: Math.round(region.height),
  }).stats();
  return {
    mean: (stats.channels[0].mean + stats.channels[1].mean + stats.channels[2].mean) / 3,
    stdev: (stats.channels[0].stdev + stats.channels[1].stdev + stats.channels[2].stdev) / 3,
  };
}

function overlapsAny(region: LayoutRegion, others: LayoutRegion[]): boolean {
  return others.some((other) => region.x < other.x + other.width && region.x + region.width > other.x && region.y < other.y + other.height && region.y + region.height > other.y);
}

async function placeImage(source: Buffer, region: LayoutRegion): Promise<Buffer> {
  return sharp(source).rotate().resize(Math.floor(region.width), Math.floor(region.height), {
    fit: "inside",
    withoutEnlargement: false,
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  }).png().toBuffer();
}
