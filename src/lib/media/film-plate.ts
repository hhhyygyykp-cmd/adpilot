import sharp from "sharp";
import { W, H, place, spot, smooth, type Sprite } from "./film-art";
import type { Scene } from "./film-plan";

// Extend only the photographic border into the typography area. No synthetic
// pack, matte, guessed silhouette or stretching of product pixels.
export async function fullPlate(original: Sprite) {
  const { width, height, data } = original;
  const zoom = Math.min((W - 116) / width, 1160 / height);
  const w = Math.round(zoom * width),
    h = Math.round(zoom * height);
  if (Math.min(w, h) < 200) throw Error("Photograph requires manual framing");
  const x = Math.floor((W - w) / 2),
    y = Math.floor((H - h) / 2);
  const canvas = await sharp(data, { raw: { width, height, channels: 4 } })
    .flatten({ background: "#faf8f2" })
    .resize(w, h)
    .extend({
      extendWith: "copy",
      top: y,
      bottom: H - y - h,
      left: x,
      right: W - x - w,
    })
    .ensureAlpha()
    .raw()
    .toBuffer();
  const border = await sharp(canvas, {
    raw: { width: W, height: H, channels: 4 },
  })
    .blur(46)
    .raw()
    .toBuffer();
  let top = 0,
    bottom = 0;
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const k = (j * W + i) * 4;
      const fade = smooth(Math.max(x - i, i - x - w, y - j, j - y - h) / 90);
      for (let n = k; n < k + 3; n++)
        canvas[n] = Math.round(canvas[n] + (border[n] - canvas[n]) * fade);
      const lum =
        0.21 * canvas[k] + 0.72 * canvas[k + 1] + 0.07 * canvas[k + 2];
      if (j === 180) top += lum;
      if (j === 1720) bottom += lum;
    }
  // Bounded overscan outside the source frame. Interpolate in source space,
  // never displace text or sample a clipped edge during a translation.
  const pad = 64;
  const padded = await sharp(canvas, {
    raw: { width: W, height: H, channels: 4 },
  })
    .extend({
      extendWith: "copy",
      top: pad,
      bottom: pad,
      left: pad,
      right: pad,
    })
    .raw()
    .toBuffer();
  return {
    padded: { data: padded, width: W + 2 * pad, height: H + 2 * pad },
    data: canvas,
    width: W,
    height: H,
    top: top / W,
    bottom: bottom / W,
    h,
    w,
  };
}
export type Plate = Awaited<ReturnType<typeof fullPlate>>;
export function expose(
  d: Sprite,
  plate: Plate,
  s: Scene,
  clock: number,
  macro: number,
  offset: { x: number; y: number },
) {
  const side = s.light === "window" || s.light === "refraction" ? -1 : 1;
  const k = 1 + macro * 1.34;
  const dx =
    540 +
    offset.x +
    Math.max(
      -W * 0.48 * (k - 1),
      Math.min(W * 0.48 * (k - 1), (540 - s.x * W) * macro * k),
    );
  const dy = 960 + offset.y + plate.h * 0.256 * macro * k;
  if (macro || offset.x || offset.y)
    place(d, plate.padded, dx, dy, plate.padded.width * k);
  else plate.data.copy(d.data);
  const b = d.data;
  const drift = side * (clock * 1.72 - 0.66);
  const wave = Math.sin(5.2 * clock - 0.9);
  const daylight = s.light === "window" || s.light === "refraction";
  for (let y = 0; y < H; y++) {
    const v = y / H;
    const shift = daylight ? v * 0.5 : 0.32 * Math.sin(v * 3 + clock * 3);
    const quiet = smooth((v - 0.13) * 11) * smooth((0.9 - v) * 12);
    const surface = smooth((v - 0.74) * 14);
    const slit = v * 2.48 + 0.24 * wave;
    const tilt = daylight
      ? 0.31 * Math.sin(clock * 3 - 0.9) + v * 0.83
      : Math.sin(2.7 * v + clock * 3.6) * 0.18;
    const focused = 1 / (1 + ((v - 0.745) * 68) ** 2);
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const u = x / W - 0.5;
      const safe = smooth(
        ((u - offset.x / W) ** 2 * 6.5 +
          (v - 0.5 - offset.y / H) ** 2 * 4 -
          0.34) /
          0.63,
      );
      const a = (u + shift - drift) * 4;
      const sun = 1 / (1 + a * a);
      // Travelling light broken up by a window mullion or a bevelled edge.
      const q = daylight ? u + tilt : u + shift * 0.48;
      const t = daylight ? q * 2.55 + slit * 0.13 : q + slit;
      const edge = Math.abs(t - Math.floor(t) - 0.5);
      const ray =
        u + 0.35 * wave + 0.41 * (v - 0.46) - 0.5 * surface * (v - 0.77) * 3;
      const band = daylight
        ? 1 - smooth((edge - 0.025) / 0.158)
        : 1 / (1 + ray * ray * 85);
      const weight = safe * (0.13 + 0.87 * quiet) * (1 - 0.88 * macro);
      const rim = daylight ? 0.24 * band : 0.24 * (1 - band);
      const shade = daylight
        ? 0.1 + 0.076 * wave + rim
        : 0.12 + 0.26 * Math.abs(u) + rim;
      const floor =
        (surface * (0.5 + 0.5 * wave)) / (1 + ((u - 0.28 * wave) * 6) ** 2);
      const strength = daylight ? 44 : 59;
      const key =
        (sun * strength +
          floor * 58 +
          focused * 18 +
          (daylight ? 0 : band * 75)) *
        weight;
      for (let n = 0; n < 3; n++) {
        const light = key * (1 - n * (daylight ? 0.065 : 0.31));
        b[i + n] = Math.min(
          255,
          Math.round(
            b[i + n] *
              (1 - shade * weight * (daylight ? 0.86 : 0.82 + 0.13 * n)) +
              light,
          ),
        );
      }
    }
  }
  const phase = clock * 6.28;
  // A narrow reflection travels down the edge. Keep the central label untouched.
  const light = [255, 220, 160];
  if (!daylight)
    spot(
      d,
      dx + side * plate.w * 0.307,
      dy - plate.h * 0.33 + smooth(clock * 1.16) * plate.h * 0.66,
      13,
      97,
      0.15,
      light,
    );
  spot(
    d,
    dx + plate.w * 0.32 * Math.sin(phase - 2),
    dy + plate.h * 0.47,
    156,
    31,
    0.23,
    light,
  );
  if (!macro)
    spot(d, 540 + 340 * wave, dy + plate.h * 0.405, 118, 10, 0.26, light);
}
