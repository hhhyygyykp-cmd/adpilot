import sharp from "sharp";
import { renderText } from "../media/compose-still";
import type { CreativeProductionSpec, LayoutRegion } from "./spec";
import { canvasFor } from "./spec";

export async function renderProduction(input: {
  spec: CreativeProductionSpec;
  scene: Buffer;
  products: Buffer[];
  logo: Buffer | null;
  accent: string;
}): Promise<{ buffer: Buffer; width: number; height: number; productPixelsPreserved: boolean; logoPresent: boolean }> {
  const canvas = canvasFor(input.spec.format);
  const scene = await sharp(input.scene).rotate().resize(canvas.width, canvas.height, { fit: "contain", background: "#111111" }).png().toBuffer();
  const layers: sharp.OverlayOptions[] = [];
  let productIndex = 0;
  let preserved = false;
  for (const region of input.spec.layout) {
    if (region.role === "product") {
      const photo = input.products[productIndex] ?? input.products[0];
      productIndex += 1;
      if (!photo || input.spec.productPreservation === "none") continue;
      const placed = await placeImage(photo, region);
      layers.push({ input: placed, left: region.x, top: region.y });
      preserved = true;
    }
  }
  let logoPresent = false;
  const logoRegion = input.spec.layout.find((region) => region.role === "logo");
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
    const region = input.spec.layout.find((item) => item.role === role);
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
  };
}

async function placeImage(source: Buffer, region: LayoutRegion): Promise<Buffer> {
  return sharp(source).rotate().resize(Math.floor(region.width), Math.floor(region.height), {
    fit: "inside",
    withoutEnlargement: false,
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  }).png().toBuffer();
}
