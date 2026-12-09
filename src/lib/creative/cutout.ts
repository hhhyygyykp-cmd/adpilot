import sharp from "sharp";

export type ProductSeparation = {
  image: Buffer;
  method: "existing_alpha" | "uniform_background" | "original";
  usable: boolean;
  reason: string;
};

export async function separateProduct(buffer: Buffer): Promise<ProductSeparation> {
  const decoded = await sharp(buffer).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { data, info } = decoded;
  const width = info.width ?? 0;
  const height = info.height ?? 0;
  if (!width || !height) {
    return { image: buffer, method: "original", usable: false, reason: "The product file could not be read." };
  }
  let transparent = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 16) transparent += 1;
  const pixels = width * height;
  const transparentFraction = transparent / pixels;
  if (transparentFraction >= 0.05 && transparentFraction <= 0.9) {
    const png = await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
    return { image: png, method: "existing_alpha", usable: true, reason: "The file already has a transparent background." };
  }
  const background = cornerColor(data, width, height);
  if (!background) {
    return { image: buffer, method: "original", usable: false, reason: "The background is not a flat color. The original photograph was kept." };
  }
  const cut = Buffer.from(data);
  let kept = 0;
  for (let i = 0; i < cut.length; i += 4) {
    const distance = Math.max(
      Math.abs(cut[i] - background[0]),
      Math.abs(cut[i + 1] - background[1]),
      Math.abs(cut[i + 2] - background[2]),
    );
    if (distance <= 22) cut[i + 3] = 0;
    else kept += 1;
  }
  const bounds = opaqueBounds(cut, width, height);
  const keptFraction = kept / pixels;
  const usable = Boolean(bounds) && keptFraction >= 0.08 && keptFraction <= 0.85
    && bounds!.width >= width * 0.15 && bounds!.height >= height * 0.15;
  if (!usable) {
    return { image: buffer, method: "original", usable: false, reason: "Background removal did not leave a usable product. The original photograph was kept." };
  }
  const png = await sharp(cut, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return { image: png, method: "uniform_background", usable: true, reason: "A flat background was removed. The remaining product pixels were not recolored." };
}

export async function addContactShadow(product: Buffer): Promise<Buffer> {
  const meta = await sharp(product).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const width = meta.info.width ?? 0;
  const height = meta.info.height ?? 0;
  if (!width || !height) return product;
  const bounds = opaqueBounds(meta.data, width, height);
  if (!bounds) return product;
  const shadowWidth = Math.max(8, Math.round(bounds.width * 0.7));
  const shadowHeight = Math.max(6, Math.round(bounds.height * 0.08));
  const shadow = await sharp({
    create: {
      width: shadowWidth,
      height: shadowHeight,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0.45 },
    },
  }).png().blur(Math.max(2, Math.round(shadowHeight / 2))).toBuffer();
  const shadowMeta = await sharp(shadow).metadata();
  const left = Math.max(0, Math.min(width - (shadowMeta.width ?? 1), bounds.left + Math.round((bounds.width - (shadowMeta.width ?? shadowWidth)) / 2)));
  const top = Math.max(0, Math.min(height - (shadowMeta.height ?? 1), bounds.top + bounds.height - Math.round((shadowMeta.height ?? shadowHeight) / 2)));
  return sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([
      { input: shadow, left, top },
      { input: product, left: 0, top: 0 },
    ]).png().toBuffer();
}

function cornerColor(data: Buffer, width: number, height: number): [number, number, number] | null {
  const samples = [
    average(data, width, 0, 0, 4, 4),
    average(data, width, width - 4, 0, 4, 4),
    average(data, width, 0, height - 4, 4, 4),
    average(data, width, width - 4, height - 4, 4, 4),
  ];
  const mean: [number, number, number] = [0, 0, 0];
  for (const sample of samples) {
    mean[0] += sample[0];
    mean[1] += sample[1];
    mean[2] += sample[2];
  }
  mean[0] /= samples.length;
  mean[1] /= samples.length;
  mean[2] /= samples.length;
  for (const sample of samples) {
    if (Math.max(Math.abs(sample[0] - mean[0]), Math.abs(sample[1] - mean[1]), Math.abs(sample[2] - mean[2])) > 24) return null;
  }
  return [Math.round(mean[0]), Math.round(mean[1]), Math.round(mean[2])];
}

function average(data: Buffer, width: number, left: number, top: number, boxWidth: number, boxHeight: number): [number, number, number] {
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let y = top; y < top + boxHeight; y += 1) {
    for (let x = left; x < left + boxWidth; x += 1) {
      const index = (y * width + x) * 4;
      r += data[index];
      g += data[index + 1];
      b += data[index + 2];
      count += 1;
    }
  }
  return [r / count, g / count, b / count];
}

function opaqueBounds(data: Buffer, width: number, height: number): { left: number; top: number; width: number; height: number } | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] < 16) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}
