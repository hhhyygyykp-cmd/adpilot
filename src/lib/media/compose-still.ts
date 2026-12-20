import { printCopy } from "../creative/print-copy";
import path from "node:path";
import sharp from "sharp";
import { ensureBundledFonts } from "./fontconfig";
import type { OverlayOptions } from "sharp";
import { PANEL_SHEET_SIZE, PANEL_SIZE } from "./image-layout";

const WIDTH = 1080;
const HEIGHT = 1350;
const MARGIN = 84;
const COLUMN = WIDTH - MARGIN * 2;

export type AdLayout = {
  photo: Buffer;
  logo?: Buffer | null;
  businessName: string;
  headline: string;
  supportingCopy: string;
  offer: string | null;
  cta: string;
  accentColor?: string;
};

export async function packImagePanels(first: Buffer, second: Buffer): Promise<Buffer> {
  const panels = await Promise.all([first, second].map((photo) =>
    sharp(photo).rotate().resize(PANEL_SIZE.width, PANEL_SIZE.height, { fit: "cover", position: "attention" }).jpeg({ quality: 95 }).toBuffer(),
  ));
  return sharp({ create: { ...PANEL_SHEET_SIZE, channels: 3, background: "#14110e" } })
    .composite(panels.map((input, index) => ({ input, top: 0, left: index * PANEL_SIZE.width })))
    .jpeg({ quality: 95 }).toBuffer();
}

export async function isPanelSource(photo: Buffer): Promise<boolean> {
  const metadata = await sharp(photo).metadata();
  return metadata.width === PANEL_SHEET_SIZE.width && metadata.height === PANEL_SHEET_SIZE.height;
}

export async function composePanelAd(input: AdLayout): Promise<Buffer> {
  input = { ...input, ...printCopy(input) };
  const ink = "#14110e";
  const paper = "#faf2e4";
  const accent = adAccent(input.accentColor);
  const rtl = isArabic(input.headline);
  const leading = (width: number, offset = 0) => rtl ? WIDTH - MARGIN - offset - width : MARGIN + offset;
  const layers: OverlayOptions[] = [];
  const tileWidth = (COLUMN - 22) / 2;
  const tiles = await Promise.all([0, PANEL_SIZE.width].map((left) =>
    sharp(input.photo).extract({ left, top: 0, ...PANEL_SIZE }).resize(tileWidth, 565, { fit: "cover" }).jpeg({ quality: 94 }).toBuffer(),
  ));
  for (const [index, tile] of tiles.entries()) {
    layers.push({ input: tile, top: 540, left: leading(tileWidth, index * (tileWidth + 22)) });
  }
  if (input.logo) {
    const mask = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><circle cx="36" cy="36" r="35" fill="white"/></svg>');
    const logo = await sharp(input.logo).resize(72, 72, { fit: "contain", background: "transparent" }).ensureAlpha()
      .composite([{ input: mask, blend: "dest-in" }]).png().toBuffer();
    layers.push({ input: logo, top: 67, left: leading(72) });
  }
  const [brand, headline, details, action] = await Promise.all([
    renderText(input.businessName, COLUMN - (input.logo ? 92 : 0), 56, 34, paper, true),
    renderText(input.headline, COLUMN, 215, 110, paper, false, true),
    renderText([input.offer, input.supportingCopy].filter(Boolean).join(" · "), COLUMN, 89, 37, paper, false),
    renderText(input.cta, COLUMN - 64, 54, 35, "#ffffff", true),
  ]);
  if (brand) layers.push({ input: brand.buffer, top: 103 - Math.floor(brand.height / 2), left: leading(brand.width, input.logo ? 92 : 0) });
  if (headline) layers.push({ input: headline.buffer, top: 186, left: leading(headline.width) });
  if (details) layers.push({ input: details.buffer, top: 186 + (headline?.height ?? 0) + 30, left: leading(details.width) });
  if (action) {
    const rule = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="8" height="52"><rect width="8" height="52" rx="4" fill="${accent}"/></svg>`);
    layers.push({ input: rule, top: 1185, left: leading(8) });
    layers.push({ input: action.buffer, top: 1211 - Math.floor(action.height / 2), left: leading(action.width, 29) });
  }
  return sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: ink } }).composite(layers).jpeg({ quality: 94 }).toBuffer();
}

export function fitProductPhoto(photo: Buffer, width: number, height: number) {
  return sharp(photo).rotate().resize({ width, height, fit: "inside" }).png().toBuffer({ resolveWithObject: true });
}

export async function composeProductPhotoAd(input: AdLayout): Promise<Buffer> {
  input = { ...input, ...printCopy(input) };
  const ink = "#171411";
  const paper = "#faf2e4";
  const rtl = isArabic(input.headline);
  const leading = (width: number, offset = 0) => rtl ? WIDTH - MARGIN - offset - width : MARGIN + offset;
  const logoSize = 58;
  const brandName = input.businessName.trim().toLowerCase() !== input.headline.trim().toLowerCase()
    ? input.businessName : "";
  const photoTop = 154;
  const photoHeight = 704;
  const [photo, logo, brand, headline, details, action] = await Promise.all([
    fitProductPhoto(input.photo, COLUMN, photoHeight),
    input.logo ? sharp(input.logo).rotate().resize(logoSize, logoSize, { fit: "contain", background: "transparent" }).png().toBuffer() : null,
    renderText(brandName, COLUMN - (input.logo ? 80 : 0), 46, 31, paper, true),
    renderText(input.headline, COLUMN, 165, 85, paper, false, true),
    renderText([input.offer, input.supportingCopy].filter(Boolean).join(" · "), COLUMN, 92, 34, "#ded3c4", false),
    renderText(input.cta, COLUMN - 29, 50, 32, paper, true),
  ]);
  const layers: OverlayOptions[] = [{
    input: photo.data,
    top: photoTop + Math.floor((photoHeight - photo.info.height) / 2),
    left: Math.floor((WIDTH - photo.info.width) / 2),
  }];
  if (logo) layers.push({ input: logo, top: 52, left: leading(logoSize) });
  if (brand) layers.push({ input: brand.buffer, top: 81 - Math.floor(brand.height / 2), left: leading(brand.width, logo ? 80 : 0) });

  let top = 925;
  if (headline) {
    layers.push({ input: headline.buffer, top, left: leading(headline.width) });
    top += headline.height + 22;
  }
  if (details) layers.push({ input: details.buffer, top, left: leading(details.width) });
  if (action) {
    const rule = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="6" height="42"><rect width="6" height="42" rx="3" fill="${adAccent(input.accentColor)}"/></svg>`);
    layers.push({ input: rule, top: 1240, left: leading(6) });
    layers.push({ input: action.buffer, top: 1261 - Math.floor(action.height / 2), left: leading(action.width, 29) });
  }
  return sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: ink } }).composite(layers)
    .jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
}

/** Composite real text using bundled fonts; image models are not reliable typesetters. */
export async function composeStillAd(input: AdLayout): Promise<Buffer> {
  input = { ...input, ...printCopy(input) };
  const photo = await sharp(input.photo).rotate().resize(WIDTH, HEIGHT, { fit: "cover", position: "attention" }).toBuffer();
  const accent = adAccent(input.accentColor);
  const rtl = isArabic(input.headline);
  const scrim = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
    <defs><linearGradient id="scrim" x2="0" y2="1">
      <stop offset="0" stop-color="#070b12" stop-opacity=".55"/>
      <stop offset=".25" stop-color="#070b12" stop-opacity="0"/>
      <stop offset=".48" stop-color="#070b12" stop-opacity="0"/>
      <stop offset=".70" stop-color="#070b12" stop-opacity=".64"/>
      <stop offset="1" stop-color="#070b12" stop-opacity=".96"/>
    </linearGradient></defs>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#scrim)"/>
  </svg>`);
  const layers: OverlayOptions[] = [{ input: scrim, top: 0, left: 0 }];
  const leading = (width: number, offset = 0) => rtl ? WIDTH - MARGIN - offset - width : MARGIN + offset;
  if (input.logo) {
    const logo = await sharp(input.logo).resize(96, 96, { fit: "contain", background: "transparent" }).png().toBuffer();
    layers.push({ input: logo, top: 64, left: leading(96) });
  }
  const [name, offer, headline, support, cta] = await Promise.all([
    renderText(input.businessName, input.logo ? COLUMN - 122 : COLUMN, 58, 29, "#ffffff", true),
    renderText(input.offer ?? "", COLUMN, 90, 47, "#ffffff", true),
    renderText(input.headline, COLUMN, 174, 88, "#ffffff", false, true),
    renderText(input.supportingCopy, COLUMN, 76, 33, "#e5e7eb", false),
    renderText(input.cta, COLUMN - 32, 56, 34, "#ffffff", true),
  ]);
  if (name && input.businessName.trim().toLowerCase() !== input.headline.trim().toLowerCase()) {
    layers.push({ input: name.buffer, top: 112 - Math.floor(name.height / 2), left: leading(name.width, input.logo ? 122 : 0) });
  }
  const copy = [offer, headline, support].filter((layer) => layer !== null);
  const copyHeight = copy.reduce((height, layer) => height + layer.height, 0) + Math.max(0, copy.length - 1) * 19;
  let y = (cta ? 1175 : 1250) - copyHeight;
  for (const layer of copy) {
    layers.push({ input: layer.buffer, top: y, left: leading(layer.width) });
    y += layer.height + 19;
  }
  if (cta) {
    const top = 1225 + Math.floor((44 - cta.height) / 2);
    const rule = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="6" height="44"><rect width="6" height="44" rx="3" fill="${accent}"/></svg>`);
    layers.push({ input: rule, top: 1225, left: leading(6) });
    layers.push({ input: cta.buffer, top, left: leading(cta.width, 25) });
  }
  return sharp(photo).composite(layers).jpeg({ quality: 92 }).toBuffer();
}

export function adAccent(value?: string): string {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value : "#e6c27a";
}

export function isArabic(value: string): boolean {
  return /\p{Script=Arabic}/u.test(value);
}

export async function measureAdText(value: string, width: number, size: number, bold: boolean, editorial = false): Promise<{ width: number; height: number } | null> {
  ensureBundledFonts();
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!clean || [...clean].length > 250) return null;
  const arabic = isArabic(clean);
  const family = arabic ? "Noto Sans Arabic" : editorial ? "Instrument Serif" : "Noto Sans";
  const fontfile = path.join(process.cwd(), "assets", "fonts", arabic ? "NotoSansArabic.ttf" : editorial ? "InstrumentSerif-Regular.ttf" : "NotoSans.ttf");
  const markup = `<span foreground="#ffffff">${escapeXml(clean)}</span>`;
  const rendered = await sharp({ text: { text: markup, font: `${family} ${bold ? "Bold" : "Regular"} ${size}`, fontfile, width, dpi: 72, rgba: true, wrap: "word-char", align: arabic ? "right" : "left" } }).png().toBuffer({ resolveWithObject: true });
  if (!rendered.info.width || !rendered.info.height) return null;
  return { width: rendered.info.width, height: rendered.info.height };
}

export async function renderText(value: string, width: number, height: number, size: number, color: string, bold: boolean, editorial = false, alignment?: "left" | "right" | "center") {
  ensureBundledFonts();
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  if ([...clean].length > 250) throw new Error("Ad text is too long to display clearly. Shorten it and try again.");
  const arabic = isArabic(clean);
  const family = arabic ? (editorial ? "Noto Naskh Arabic" : "Noto Sans Arabic") : editorial ? "Instrument Serif" : "Noto Sans";
  const fontfile = path.join(process.cwd(), "assets", "fonts", arabic ? (editorial ? "NotoNaskhArabic.ttf" : "NotoSansArabic.ttf") : editorial ? "InstrumentSerif-Regular.ttf" : "NotoSans.ttf");
  const markup = `<span foreground="${color}">${escapeXml(clean)}</span>`;
  // Wrap at a known size, then only shrink when necessary; short copy must not be enlarged.
  const rendered = await sharp({ text: { text: markup, font: `${family} ${bold ? "Bold" : "Regular"} ${size}`, fontfile, width, dpi: 72, rgba: true, wrap: "word-char", align: alignment ?? (arabic ? "right" : "left") } }).png().toBuffer({ resolveWithObject: true });
  if (rendered.info.height > height * 2) throw new Error("Ad text is too long to display clearly. Shorten it and try again.");
  const { data, info } = rendered.info.height > height
    ? await sharp(rendered.data).resize({ height, withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true })
    : rendered;
  if (!info.width || !info.height) throw new Error("Ad text could not be rendered. Check the ad fonts and try again.");
  return { buffer: data, width: info.width, height: info.height };
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
