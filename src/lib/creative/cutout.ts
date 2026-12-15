import sharp from "sharp";

export type ProductSeparation = {
  image: Buffer;
  method: "existing_alpha" | "uniform_background" | "edge_stopped" | "original";
  /** kept_pixels means only alpha changed. unverified means the mask may have eaten detail. */
  fidelityClaim: "kept_pixels" | "unverified";
  usable: boolean;
  reason: string;
};

export async function separateProduct(buffer: Buffer): Promise<ProductSeparation> {
  const decoded = await sharp(buffer).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { data, info } = decoded;
  const width = info.width ?? 0;
  const height = info.height ?? 0;
  if (!width || !height) {
    return { image: buffer, method: "original", fidelityClaim: "unverified", usable: false, reason: "The product file could not be read." };
  }
  let transparent = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 16) transparent += 1;
  const pixels = width * height;
  const transparentFraction = transparent / pixels;
  if (transparentFraction >= 0.05 && transparentFraction <= 0.9) {
    const png = await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
    return { image: png, method: "existing_alpha", fidelityClaim: "kept_pixels", usable: true, reason: "The file already has a transparent background." };
  }
  const background = cornerColor(data, width, height);
  if (!background) return edgeStopped(data, width, height, buffer);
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
  let nearBackground = 0;
  for (let i = 0; i < cut.length; i += 4) {
    if (cut[i + 3] < 16) continue;
    const distance = Math.max(
      Math.abs(cut[i] - background[0]),
      Math.abs(cut[i + 1] - background[1]),
      Math.abs(cut[i + 2] - background[2]),
    );
    if (distance <= 48) nearBackground += 1;
  }
  const halo = kept > 0 && nearBackground / kept > 0.2;
  const usable = Boolean(bounds) && keptFraction >= 0.08 && keptFraction <= 0.85
    && bounds!.width >= width * 0.15 && bounds!.height >= height * 0.15
    && !halo;
  if (!usable) return edgeStopped(data, width, height, buffer);
  const png = await sharp(cut, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return { image: png, method: "uniform_background", fidelityClaim: "kept_pixels", usable: true, reason: "A flat background was removed. The remaining product pixels were not recolored." };
}

async function edgeStopped(data: Buffer, width: number, height: number, original: Buffer): Promise<ProductSeparation> {
  const count = width * height;
  const grad = new Uint8Array(count);
  const background = new Uint8Array(count);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      let edge = 0;
      const pixel = index * 4;
      if (x + 1 < width) edge = Math.max(edge, colorDistance(data, pixel, pixel + 4));
      if (y + 1 < height) edge = Math.max(edge, colorDistance(data, pixel, pixel + width * 4));
      grad[index] = edge;
    }
  }
  const queue = new Int32Array(count);
  let head = 0;
  let tail = 0;
  const seed = (x: number, y: number) => {
    const index = y * width + x;
    if (background[index] || grad[index] > 28) return;
    background[index] = 1;
    queue[tail] = index;
    tail += 1;
  };
  for (let x = 0; x < width; x += 1) {
    seed(x, 0);
    seed(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    seed(0, y);
    seed(width - 1, y);
  }
  while (head < tail) {
    const index = queue[head];
    head += 1;
    const x = index % width;
    const y = (index - x) / width;
    const pixel = index * 4;
    const next = [x > 0 ? index - 1 : -1, x + 1 < width ? index + 1 : -1, y > 0 ? index - width : -1, y + 1 < height ? index + width : -1];
    for (const neighbor of next) {
      if (neighbor < 0 || background[neighbor] || grad[neighbor] > 28) continue;
      if (colorDistance(data, pixel, neighbor * 4) > 34) continue;
      background[neighbor] = 1;
      queue[tail] = neighbor;
      tail += 1;
    }
  }
  const cut = Buffer.from(data);
  let boundary = 0;
  let aligned = 0;
  let kept = 0;
  for (let index = 0; index < count; index += 1) {
    if (background[index]) {
      cut[index * 4 + 3] = 0;
      continue;
    }
    kept += 1;
    const x = index % width;
    const y = (index - x) / width;
    const touchesBackground = (x > 0 && background[index - 1]) || (x + 1 < width && background[index + 1]) || (y > 0 && background[index - width]) || (y + 1 < height && background[index + width]);
    if (!touchesBackground) continue;
    boundary += 1;
    if (grad[index] >= 24) aligned += 1;
  }
  const bounds = opaqueBounds(cut, width, height);
  const keptFraction = kept / count;
  const edgeScore = boundary === 0 ? 0 : aligned / boundary;
  const usable = Boolean(bounds) && keptFraction >= 0.08 && keptFraction <= 0.85
    && bounds!.width >= width * 0.15 && bounds!.height >= height * 0.15
    && edgeScore >= 0.45;
  if (!usable) {
    return { image: original, method: "original", fidelityClaim: "unverified", usable: false, reason: "Edge-aware separation was uncertain. The original photograph was kept for review. Exact fidelity is not claimed." };
  }
  return {
    image: await sharp(cut, { raw: { width, height, channels: 4 } }).png().toBuffer(),
    method: "edge_stopped",
    fidelityClaim: "unverified",
    usable: true,
    reason: "The background was stopped at strong edges. Exact fidelity is not claimed.",
  };
}

function colorDistance(data: Buffer, a: number, b: number): number {
  return Math.max(Math.abs(data[a] - data[b]), Math.abs(data[a + 1] - data[b + 1]), Math.abs(data[a + 2] - data[b + 2]));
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
