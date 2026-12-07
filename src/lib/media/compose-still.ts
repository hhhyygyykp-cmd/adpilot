import path from "node:path";
import sharp from "sharp";
import type { OverlayOptions } from "sharp";

const WIDTH = 1080;
const HEIGHT = 1350;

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
  const accent = /^#[0-9a-f]{6}$/i.test(input.accentColor ?? "") ? input.accentColor! : "#e6c27a";
  const panel = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05070b" stop-opacity="0.18"/><stop offset="0.45" stop-color="#05070b" stop-opacity="0"/><stop offset="0.68" stop-color="#05070b" stop-opacity="0.78"/><stop offset="1" stop-color="#05070b" stop-opacity="0.97"/></linearGradient></defs><rect width="1080" height="1350" fill="url(#g)"/><rect x="64" y="1216" width="952" height="92" rx="46" fill="${accent}"/></svg>`);
  const layers: OverlayOptions[] = [{ input: panel, top: 0, left: 0 }];
  if (input.logo) {
    const logo = await sharp(input.logo).resize(148, 148, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    layers.push({ input: logo, top: 48, left: 48 });
  }
  const name = await renderText(input.businessName, input.logo ? 790 : 940, 75, 32, "#ffffff", true);
  if (name) layers.push({ input: name.buffer, top: 64, left: input.logo ? 220 : 64 });
  // The offer and headline occupy separate, bounded areas and never overlap the CTA.
  const offer = await renderText(input.offer ?? "", 952, 110, 74, "#ffffff", true);
  const headline = await renderText(input.headline, 952, input.offer ? 145 : 205, 72, "#ffffff", true);
  const support = await renderText(input.supportingCopy, 952, 74, 32, "#f3f3f3", false);
  let y = input.offer ? 825 : 855;
  for (const layer of [offer, headline, support]) {
    if (!layer) continue;
    layers.push({ input: layer.buffer, top: y, left: 64 });
    y += layer.height + 20;
  }
  const cta = await renderText(input.cta, 850, 65, 38, "#111111", true);
  if (cta) layers.push({ input: cta.buffer, top: 1216 + Math.floor((92 - cta.height) / 2), left: Math.floor((WIDTH - cta.width) / 2) });
  return sharp(photo).composite(layers).jpeg({ quality: 92 }).toBuffer();
}

export async function renderText(value: string, width: number, height: number, size: number, color: string, bold: boolean) {
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  if ([...clean].length > 250) throw new Error("Ad text is too long to display clearly. Shorten it and try again.");
  const arabic = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/u.test(clean);
  const family = arabic ? "Noto Sans Arabic" : "Noto Sans";
  const fontfile = path.join(process.cwd(), "assets", "fonts", arabic ? "NotoSansArabic.ttf" : "NotoSans.ttf");
  const markup = `<span foreground="${color}">${escapeXml(clean)}</span>`;
  // Wrap at a known size, then only shrink when necessary; short copy must not be enlarged.
  const rendered = await sharp({ text: { text: markup, font: `${family} ${bold ? "Bold" : "Regular"} ${size}`, fontfile, width, dpi: 72, rgba: true, wrap: "word-char" } }).png().toBuffer({ resolveWithObject: true });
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
