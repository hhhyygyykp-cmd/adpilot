import path from "node:path";
import sharp from "sharp";
import type { OverlayOptions } from "sharp";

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

/** Composite real text using bundled fonts; image models are not reliable typesetters. */
export async function composeStillAd(input: AdLayout): Promise<Buffer> {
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
    renderText(input.headline, COLUMN, 174, 83, "#ffffff", true),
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

export async function renderText(value: string, width: number, height: number, size: number, color: string, bold: boolean) {
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  if ([...clean].length > 250) throw new Error("Ad text is too long to display clearly. Shorten it and try again.");
  const arabic = isArabic(clean);
  const family = arabic ? "Noto Sans Arabic" : "Noto Sans";
  const fontfile = path.join(process.cwd(), "assets", "fonts", arabic ? "NotoSansArabic.ttf" : "NotoSans.ttf");
  const markup = `<span foreground="${color}">${escapeXml(clean)}</span>`;
  // Wrap at a known size, then only shrink when necessary; short copy must not be enlarged.
  const rendered = await sharp({ text: { text: markup, font: `${family} ${bold ? "Bold" : "Regular"} ${size}`, fontfile, width, dpi: 72, rgba: true, wrap: "word-char", align: arabic ? "right" : "left" } }).png().toBuffer({ resolveWithObject: true });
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
