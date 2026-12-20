import { inspectLettering } from "./lettering";
import { printCopy, words } from "./print-copy";
import sharp, { type OverlayOptions } from "sharp";
import { isArabic, renderText } from "../media/compose-still";
import type { ReferenceTypography } from "../types";
import type { CreativeProductionSpec, LayoutRegion } from "./spec";
import { canvasFor } from "./spec";

type Box = { x: number; y: number; width: number; height: number };
type CopyRole = "headline" | "support" | "cta";
type Placement = Box & {
  role: CopyRole;
  color: string;
  family: "sans" | "editorial";
  weight: "regular" | "bold";
  align: LayoutRegion["align"];
  size: number;
  contrast: number;
};

const SAMPLE_WIDTH = 144;
const MIN_CONTRAST = 4.5;
const SAMPLE_CONTRAST = 4.75;
const LIGHT = "#fff5e6";
const DARK = "#150e0a";

function linear(value: number): number {
  const srgb = value / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function intersects(a: Box, b: Box, gap = 0): boolean {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x
    && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
}

/** Estimate foreground against the actual scene, retaining the product interior as a protected label area. */
async function sceneMap(scene: Buffer) {
  const { data, info } = await sharp(scene).resize({ width: SAMPLE_WIDTH }).removeAlpha()
    .toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const luma = new Float32Array(width * height);
  const foreground = new Uint8Array(width * height);
  const edge = Math.round(width * 0.055);
  const rows: Array<{ left: number; right: number } | null> = [];
  for (let y = 0; y < height; y += 1) {
    const bands = [0, 1, 2].map((channel) => {
      let left = 0;
      let right = 0;
      for (let x = 0; x < edge; x += 1) {
        left += data[(y * width + x) * 3 + channel];
        right += data[(y * width + width - 1 - x) * 3 + channel];
      }
      return [left / edge, right / edge];
    });
    const salient: number[] = [];
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const p = i * 3;
      luma[i] = luminance(data[p], data[p + 1], data[p + 2]);
      if (x < edge || x >= width - edge) continue;
      const t = (x - edge) / (width - 2 * edge);
      const difference = Math.max(...bands.map(([a, b], k) => Math.abs(data[p + k] - (a + (b - a) * t))));
      const horizontalEdge = Math.max(...bands.map((_, k) => Math.abs(data[p - 3 + k] - data[p + 3 + k])));
      if (difference > 34 && difference + horizontalEdge > 48) salient.push(x);
    }
    // Interpolate across transparent interiors, gaps and label lettering. Sparse edge noise stays out.
    if (salient.length >= width * 0.065) {
      const trim = Math.floor(salient.length * 0.065);
      rows.push({ left: salient[trim], right: salient[salient.length - trim - 1] });
    } else {
      rows.push(null);
    }
  }
  let top = height;
  let bottom = -1;
  let left = width;
  let right = -1;
  for (let y = 0; y < height; y += 1) {
    const neighbors = rows.slice(Math.max(0, y - 3), y + 4).filter((r) => r !== null);
    if (neighbors.length < 4) continue;
    const start = Math.max(0, Math.min(...neighbors.map((r) => r.left)) - 3);
    const end = Math.min(width - 1, Math.max(...neighbors.map((r) => r.right)) + 3);
    foreground.fill(1, y * width + start, y * width + end + 1);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    left = Math.min(left, start);
    right = Math.max(right, end);
  }
  return { width, height, luma, foreground, bounds: bottom < top ? null : { left, right, top, bottom } };
}

function cropSample(box: Box, map: Awaited<ReturnType<typeof sceneMap>>, canvas: { width: number; height: number }, adjacentBackdrop = false) {
  const left = Math.floor(box.x * map.width / canvas.width);
  const top = Math.floor(box.y * map.height / canvas.height);
  const right = Math.min(map.width, Math.ceil((box.x + box.width) * map.width / canvas.width));
  const bottom = Math.min(map.height, Math.ceil((box.y + box.height) * map.height / canvas.height));
  let low = 1;
  let high = 0;
  let total = 0;
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const index = y * map.width + x;
      if (map.foreground[index] && !adjacentBackdrop) return null;
      const value = map.luma[index];
      low = Math.min(low, value);
      high = Math.max(high, value);
      total += value;
    }
  }
  if (adjacentBackdrop && high - low > 0.065) return null;
  return { low, high, average: total / ((right - left) * (bottom - top)) };
}

function contrast(lum: number, low: number, high: number): number {
  if (lum >= high) return (lum + 0.05) / (high + 0.05);
  if (lum <= low) return (low + 0.05) / (lum + 0.05);
  return 1;
}

export async function renderSceneTypography(input: {
  scene: Buffer;
  spec: Pick<CreativeProductionSpec, "format" | "headline" | "supportingCopy" | "cta" | "layout">;
  styles?: ReferenceTypography;
  protectedRegions?: Box[];
  logo?: Buffer | null;
  backing?: string;
  brandName?: string;
  subjectName?: string;
  reference?: boolean;
}): Promise<{ buffer: Buffer; placements: Placement[]; productBounds: Box }> {
  const { spec } = input;
  const canvas = canvasFor(spec.format);
  const image = sharp(input.scene).rotate();
  const { width, height, orientation } = await image.metadata();
  const ratio = orientation && orientation >= 5 ? height! / width! : width! / height!;
  // Reframing a saved scene must not crop packaging, wheels or printed marks.
  const reframe = Math.abs(ratio - canvas.width / canvas.height) > 0.025;
  const scene = input.backing
    ? await sharp({create:{width:canvas.width,height:canvas.height,channels:3,background:input.backing}})
        .composite([{input:await image.clone().resize(Math.floor(canvas.width*.9),Math.floor(canvas.height*(spec.supportingCopy ? .60 : .68)),
          {fit:"inside"}).png().toBuffer(),gravity:"centre"}]).png().toBuffer()
    : reframe
    ? await image.clone().resize(canvas.width, canvas.height, {fit:"cover"}).blur(36)
        .modulate({brightness:0.52}).composite([{input:await image.clone()
          .resize(canvas.width,canvas.height,{fit:"inside"}).png().toBuffer(),gravity:"centre"}]).png().toBuffer()
    : await image.resize(canvas.width, canvas.height, { fit: "cover" }).png().toBuffer();
  const map = await sceneMap(scene);
  if (!map.bounds && input.reference) throw new Error("The subject boundary could not be located. This image needs layout review.");
  const { left, top, right, bottom } = map.bounds ?? { left: 0, top: 0, right: -1, bottom: -1 };
  const productBounds = {
    x: Math.floor(left * canvas.width / map.width), y: Math.floor(top * canvas.height / map.height),
    width: Math.ceil((right - left + 1) * canvas.width / map.width),
    height: Math.ceil((bottom - top + 1) * canvas.height / map.height),
  };
  const margin = Math.round(canvas.width * 0.059);
  const layers: OverlayOptions[] = [];
  const placed: Placement[] = [];
  const scan = await inspectLettering(scene, [spec.headline, spec.supportingCopy, spec.cta].join(" "),
    input.subjectName ?? spec.headline, Boolean(input.reference));
  const reserved = [...(input.protectedRegions ?? []), ...scan.marks];
  const copy = printCopy(spec, scan.printed);
  // If the photograph already carries the subject as a large title, do
  // not add another hook containing the same model in different words.
  const subject = words(input.subjectName ?? "");
  const shown = new Set(words(scan.printed));
  const label = scan.marks.filter(mark => shown.has(mark.text) && subject.includes(mark.text));
  const existingTitle = label.length ? {
    x: Math.min(...label.map(mark => mark.x)),
    y: Math.min(...label.map(mark => mark.y)),
    width: Math.max(...label.map(mark => mark.x + mark.width)) - Math.min(...label.map(mark => mark.x)),
    height: Math.max(...label.map(mark => mark.y + mark.height)) - Math.min(...label.map(mark => mark.y)),
  } : undefined;
  const repeated = subject.filter(token => shown.has(token) && words(copy.headline).includes(token));
  if (repeated.length >= Math.min(2, subject.length) && repeated.length) copy.headline = "";
  const entries = [
    ["headline", copy.headline], ["support", copy.supportingCopy], ["cta", copy.cta],
  ] as const;
  const measureHeight = Math.round(canvas.height * 0.28);
  for (const [role, text] of entries) {
    if (!text.trim()) continue;
    const hint = spec.layout.find((region) => region.role === role);
    const style = input.styles?.[role];
    const align = style?.align && ["left", "right", "center"].includes(style.align)
      ? style.align : input.backing ? "center" : hint?.align ?? (isArabic(text) ? "right" : "left");
    const family = style?.family === "sans" || style?.family === "editorial"
      ? style.family : role === "headline" && !isArabic(text) ? "editorial" : "sans";
    const weight = style?.weight === "regular" || style?.weight === "bold"
      ? style.weight : role === "headline" && isArabic(text) ? "bold" : "regular";
    const minSize = role === "headline" ? 42 : 25;
    const preferredSize = typeof style?.size === "number" && Number.isFinite(style.size)
      ? Math.round(Math.max(minSize, Math.min(style.size, 120))) : role === "headline" ? 72 : role === "cta" ? 46 : 34;
    const preferredColors = Array.isArray(style?.colors) ? style.colors.slice(0, 4) : [];
    const colors = [...new Set([...preferredColors, LIGHT, DARK])].filter(
      (value) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value),
    );
    const inks = colors.map((color) => ({ color, luma: luminance(...([1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as [number, number, number])) }));
    const headline = placed.find((region) => region.role === "headline") ?? existingTitle;
    const anchorY = style?.position ? { top: 0.12, middle: 0.42, bottom: 0.74 }[style.position] : undefined;
    const previous = placed.at(-1) ?? existingTitle;
    const targetY = typeof anchorY === "number" ? Math.round(canvas.height * anchorY)
      : input.backing && role === "cta" ? canvas.height*.90
      : input.backing && role === "headline" ? canvas.height*.052
      : previous ? previous.y + previous.height + 32 : hint?.y ?? Math.round(canvas.height * 0.13);
    let best: { placement: Placement; lineWidth: number; score: number } | undefined;
    for (const scale of [1, 0.87, 0.76]) {
      const size = Math.round(preferredSize * scale);
      if (size < minSize) continue;
      for (const fraction of [0.8, 0.46, 0.38, 0.33, 0.29, 0.26, 0.22]) {
        const lineWidth = Math.round(canvas.width * fraction);
        const sample = await renderText(text, lineWidth, canvas.height, size, LIGHT, weight === "bold", family === "editorial", align);
        if (!sample || sample.height > measureHeight) continue;
        const availableX = canvas.width - margin * 2 - sample.width;
        const anchors = [margin, margin + availableX, margin + Math.floor(availableX / 2),
          margin + Math.floor(availableX * 0.25), margin + Math.floor(availableX * 0.75)];
        const preferred = headline && role !== "headline" ? Math.min(anchors[1], Math.max(margin,
          align === "right" ? headline.x + headline.width - sample.width
            : align === "center" ? Math.round(headline.x + (headline.width - sample.width) / 2) : headline.x))
          : align === "right" ? anchors[1] : align === "center" ? anchors[2] : anchors[0];
        if (!anchors.includes(preferred)) anchors.push(preferred);
        for (const x of anchors) {
          const maxY = canvas.height - margin - sample.height;
          const desired = Math.min(maxY, Math.max(margin, Math.round(targetY)));
          const candidates = [desired, maxY];
          for (let y = margin; y <= maxY; y += 24) candidates.push(y);
          for (const y of candidates) {
            const box = { x, y, width: sample.width, height: sample.height };
            if (previous && placed.length && !style?.position && y < previous.y + previous.height) continue;
            if ([...placed, ...reserved].some((other) => intersects(box, other, 20))) continue;
            // An object at one edge can bias the full-row foreground estimate.
            // Only relax it for a uniform strip directly below a detected title
            // in the upper third of an illustrative scene, never a reference photo.
            const adjacent = !input.reference && existingTitle && !copy.headline
              && existingTitle.y + existingTitle.height < canvas.height * 0.36
              && y >= existingTitle.y + existingTitle.height + 20 && y <= targetY + 32
              && x >= existingTitle.x && x + box.width <= existingTitle.x + existingTitle.width;
            const tone = cropSample(box, map, canvas) ?? (adjacent && cropSample(box, map, canvas, true));
            if (!tone) continue;
            for (const ink of inks) {
              const ratio = contrast(ink.luma, tone.low, tone.high);
              if (ratio < SAMPLE_CONTRAST) continue;
              const score = scale * 7 + (input.backing && role === "cta" && !style?.position && y > canvas.height*.8 ? 12 : 0) - Math.abs(y - targetY) / 150 - Math.abs(x - preferred) / 110
                - (tone.high - tone.low) * 4 - (sample.height / size) * (role === "headline" ? 1.75 : 2.6) + Math.min(ratio, 9) * 0.16
                + (ink === inks[0] ? 0.15 : 0);
              if (!best || score > best.score) best = {
                placement: { ...box, role, color: ink.color, family, weight, align, size, contrast: ratio },
                lineWidth, score,
              };
            }
          }
        }
      }
    }
    if (!best) throw new Error(`No readable ${role} placement clears the subject and label.`);
    const { placement } = best;
    const rendered = await renderText(text, best.lineWidth, canvas.height, placement.size, placement.color, weight === "bold", family === "editorial", align);
    if (!rendered || rendered.width !== placement.width || rendered.height !== placement.height) throw new Error("Text changed size after layout.");
    const [background, glyph] = await Promise.all([
      sharp(scene).extract({ left: placement.x, top: placement.y, width: placement.width, height: placement.height })
        .removeAlpha().toColourspace("srgb").raw().toBuffer(),
      sharp(rendered.buffer).ensureAlpha().raw().toBuffer(),
    ]);
    const inkLuma = inks.find((ink) => ink.color === placement.color)!.luma;
    let minimum = Number.POSITIVE_INFINITY;
    for (let i = 0; i < placement.width * placement.height; i += 1) {
      if (glyph[i * 4 + 3] < 224) continue;
      const sampleLuma = luminance(background[i * 3], background[i * 3 + 1], background[i * 3 + 2]);
      minimum = Math.min(minimum, contrast(inkLuma, sampleLuma, sampleLuma));
    }
    if (!Number.isFinite(minimum) || minimum < MIN_CONTRAST) throw new Error(`The ${role} crosses an area with insufficient contrast.`);
    placed.push({ ...placement, contrast: minimum });
    layers.push({ input: rendered.buffer, left: placement.x, top: placement.y });
  }
  const brandWords = words(input.brandName ?? "");
  const hasWordmark = brandWords.length > 0 && brandWords.every(token => shown.has(token));
  if (input.logo && !hasWordmark) {
    const brand = await sharp(input.logo).resize(116, 70, { fit: "inside" }).png().toBuffer({ resolveWithObject: true });
    const box = { x: canvas.width - margin - brand.info.width, y: margin, width: brand.info.width, height: brand.info.height };
    const positions = [box, { ...box, x: margin }, { ...box, y: canvas.height - margin - box.height }, { ...box, x: margin, y: canvas.height - margin - box.height }];
    const safe = positions.find((position) => ![...placed, ...reserved].some((other) => intersects(other, position, 20)) && cropSample(position, map, canvas));
    if (!safe) throw new Error("The brand logo has no safe placement.");
    layers.push({ input: brand.data, left: safe.x, top: safe.y });
  }
  const output = layers.length ? sharp(scene).composite(layers) : sharp(scene);
  const buffer = await output.jpeg({ quality: 94, chromaSubsampling: "4:4:4" }).toBuffer();
  return { buffer, placements: placed, productBounds };
}
