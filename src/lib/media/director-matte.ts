import sharp from "sharp";

// Separable binary erosion/dilation. Sliding sums keep both passes O(pixels).
function morph(input: Uint8Array, w: number, r: number, grow: boolean) {
  const h = input.length / w;
  const tmp = new Uint8Array(input.length);
  const result = new Uint8Array(input.length);
  const threshold = grow ? 1 : 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = -r; x < w; x++) {
      const i = y * w + x;
      if (x + r < w) sum += input[i + r];
      if (x > r) sum -= input[i - r - 1];
      if (x >= 0 && sum >= threshold) tmp[i] = 1;
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y < h; y++) {
      const i = y * w + x;
      if (y + r < h) sum += tmp[i + r * w];
      if (y > r) sum -= tmp[i - (r + 1) * w];
      if (y >= 0 && sum >= threshold) result[i] = 1;
    }
  }
  return result;
}

function fill(mask: Uint8Array, w: number, queue: Int32Array, start: number, from: number) {
  let end = 0;
  function visit(i: number) {
    if (mask[i] !== from) return;
    queue[end++] = i;
    mask[i] = from === 2 ? 1 : 2;
  }
  visit(start);
  for (let k = 0; k < end; k++) {
    const p = queue[k];
    if (p % w) visit(p - 1);
    if ((p + 1) % w) visit(p + 1);
    visit(p - w);
    visit(p + w);
  }
  return end;
}

// Keep an enclosed silhouette. Never remove near-background pixels inside
// the object, e.g. the white printing or glass highlights of a bottle.
function silhouette(gradient: Uint8Array, w: number, threshold: number) {
  const n = gradient.length, h = n / w;
  const queue = new Int32Array(n);
  const gap = Math.max(1, Math.round(Math.min(w, h) / 270));
  const noise = Math.max(2, Math.round(Math.min(w, h) / 60));
  const walls = morph(gradient.map((g) => +(g >= threshold)), w, gap, true);
  if (walls[0]) return;
  fill(walls, w, queue, 0, 0);
  const inside = walls.map((value) => +(value !== 2));
  const core = morph(inside, w, gap + noise + 1, false);
  const result = morph(core, w, noise, true);
  let largest = 0, area = 0, index = -1;
  for (let i = 0; i < n; i++) {
    if (result[i] !== 1) continue;
    const count = fill(result, w, queue, i, 1);
    area += count;
    if (count > largest) {
      largest = count;
      index = i;
    }
  }
  if (largest < n * 0.035 || largest > n * 0.82 || largest < area * 0.995) return;
  fill(result, w, queue, index, 2);
  for (let i = 0; i < n; i++) if (result[i] !== 1) result[i] = 0;

  return result;
}

// For a single product with a smooth studio surround only. Uncertain images
// stay intact. The matte must always be paired with the original RGB pixels.
export async function portableMatte(source: Buffer): Promise<Buffer | undefined> {
  const image = sharp(source, { limitInputPixels: 2048 * 2048, failOn: "warning" });
  const { width: w, height: h, pages } = await image.metadata();
  if (Math.min(w, h) < 32 || (pages && pages > 1)) return;
  const n = w * h;
  const encode = (channel: Buffer) =>
    sharp({ create: { width: w, height: h, channels: 3, background: "#fff" } })
      .joinChannel(channel, { raw: { width: w, height: h, channels: 1 } })
      .png().toBuffer();
  const alpha = await image.clone().ensureAlpha().extractChannel("alpha").raw().toBuffer();
  let clear = 0, opaque = 0;
  for (const a of alpha) {
    if (a < 16) clear++;
    if (a > 155) opaque++;
  }
  if (clear >= 0.03 * n && opaque >= 0.035 * n) return encode(alpha);
  if (opaque !== n || Math.min(w, h) < 80) return;

  const rgb = await image.removeAlpha().toColourspace("srgb").blur(0.8).raw().toBuffer();
  const gradient = new Uint8Array(n);
  let rim = 0, textured = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      for (let c = 3 * i; c < 3 * i + 3; c++) {
        gradient[i] = Math.max(gradient[i], Math.abs(rgb[c - 3] - rgb[c + 3]),
          Math.abs(rgb[c - 3 * w] - rgb[c + 3 * w]));
      }
      if (Math.min(x, w - 1 - x) < w / 40 || Math.min(y, h - 1 - y) < h / 40) {
        rim++;
        if (gradient[i] >= 10) textured++;
      }
    }
  }
  if (textured > rim * 0.005) return;
  const weak = silhouette(gradient, w, 10);
  const strong = weak && silhouette(gradient, w, 14);
  if (!weak || !strong) return;
  let lost = 0, area = 0;
  for (let i = 0; i < n; i++) {
    if (strong[i]) area++;
    if (weak[i] !== strong[i]) lost++;
  }
  if (lost > 0.02 * area) return;
  const soft = await sharp(strong.map((b) => b * 255), { raw: { width: w, height: h, channels: 1 } })
    .greyscale().blur(0.75).raw().toBuffer();
  return encode(soft);
}
