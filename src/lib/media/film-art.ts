import type { Material } from "./film-plan";

export type Sprite = { data: Buffer; width: number; height: number };
export const W = 1080,
  H = 1920;
export const sat = (x: number) => Math.min(1, Math.max(0, x));
export function smooth(x: number) {
  x = sat(x);
  return x * x * (3 - 2 * x);
}
export function rgb(c: string) {
  return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
}
export const screen = (): Sprite => ({
  width: W,
  height: H,
  data: Buffer.alloc(W * H * 4, 255),
});
const { sin, cos, exp, pow, abs, sqrt } = Math;
const bell = (v: number) => exp(-v * v);
const ramp = (x: number, y: number, t: number) => x + (y - x) * t;
const grain = (x: number, y: number) => {
  let h = Math.imul(x, 14627) ^ Math.imul(y, 101113);
  h = Math.imul(h ^ (h >>> 13), 0x45d9f3b);
  return ((h ^ (h >>> 16)) & 255) / 255;
};
const noise = (x: number, y: number) => {
  const i = Math.floor(x),
    j = Math.floor(y),
    a = smooth(x - i),
    b = smooth(y - j);
  return ramp(
    ramp(grain(i, j), grain(i + 1, j), a),
    ramp(grain(i, j + 1), grain(i + 1, j + 1), a),
    b,
  );
};
export type Pigment = {
  base: string;
  tint: string;
  ink: string;
  metal: string;
};
export function pigment(kind: Material, colors: string[]): Pigment {
  const [base, tint, ink = "#fffafa", metal = tint] = colors;
  switch (kind) {
    case "fold":
      return { base, tint: "#aa5429", ink, metal };
    case "window":
      return {
        base: "#ad7352",
        tint: "#fff2d9",
        ink: "#512517",
        metal: "#f8ba71",
      };
    case "refraction":
      return {
        base: "#176776",
        tint: "#d9ffff",
        ink: "#083b47",
        metal: "#81e2e7",
      };
    case "metal":
      return {
        base: "#09090b",
        tint: "#474344",
        ink: "#fff4d1",
        metal: "#f3b661",
      };
    default:
      return { base, tint, ink, metal };
  }
}
// A continuous field of lit surfaces with overscan. Separate camera, key light,
// floor reflection and highlight passes keep the pack out of the scenery.
export function surface(
  kind: Material,
  c: Pigment,
  seed: number,
  plain = false,
): Sprite {
  const width = 1320,
    height = 2120,
    data = Buffer.alloc(width * height * 4, 255);
  const dark = rgb(c.base),
    bright = rgb(c.tint),
    ore = rgb(c.metal);
  const phase = (seed % 19) * 0.31;
  for (let j = 0; j < height; j++) {
    const y = (j - 100) / H;
    for (let i = 0; i < width; i++) {
      const x = (i - 120) / W - 0.5;
      const d = (j * width + i) * 4,
        tex = grain(i, j) - 0.5;
      let k = 0,
        l = 0,
        shine = 0,
        t = tex * 4;
      if (plain) {
        const radial = bell(x * 1.95) * bell((y - 0.52) * 3.3);
        k = 0.035 + 0.43 * radial;
        if (kind === "structure") {
          const grid = (p: number) =>
            p % 240 === 0 ? 0.15 : p % 48 === 0 ? 0.061 : 0;
          l = (grid(i) + grid(j)) * (0.32 + radial);
          if (i % 240 <= 4 && j % 240 <= 4) l = 0.48;
        } else if (kind === "resonance") {
          const z = 6 * y + 1.32 * x + sin(x * 3 + phase) * 0.46;
          k += 0.13 * bell(z - 2) + 0.23 * bell(z - 4.52);
          l = 0.075 * bell((z - 4.52) * 14);
        } else {
          k += 0.15 * bell(7 * x + 4 * y - 2) * radial;
          l = grain(i, j) > 0.9994 ? 0.4 * grain(i + 1, j) : 0;
        }
      } else if (kind === "window") {
        const a = x + 0.7 * y;
        const linen =
          sin(21 * x + y * 3 + 0.7 * sin(13 * x + y * 5)) * 0.09 +
          0.11 * sin(x * 8 + 1);
        const shadow =
          smooth((a - 0.05) / 0.07) -
          smooth((a - 0.24) / 0.08) +
          0.86 * smooth((a - 0.78) / 0.09);
        k = 0.97 + linen - 0.39 * shadow - 0.35 * abs(x) - 0.15 * y;
        t += 5 * sin(i * 1.2 + y * 13) * cos(j * 1.7 + x * 5);
        if (y > 0.774) {
          k = 0.9 + 0.11 * (y - 0.8) - 0.3 * shadow - 0.26 * x;
          t += 3 * noise(x * 35, y * 160);
        }
      } else if (kind === "refraction") {
        const p = y - 0.752;
        const u = x + 0.082 * sin(y * 9 + phase) + 0.045 * sin(7 * x + 9 * y);
        k = 0.84 - 0.5 * abs(u) + 0.18 * sin(y * 6) + 0.1 * sin(10 * u + 9 * y);
        const caustic =
          sin(9 * u + 5 * y + phase) +
          sin(11 * y + cos(3 * x)) +
          cos(21 * u - 5 * y);
        l = 0.085 * bell(2 * caustic) + 0.15 * bell(12 * caustic);
        const radius = sqrt(x * x + ((p - 0.048) * 3.4) ** 2);
        if (y > 0.645) {
          const ring = sin(47 * radius - 0.6 * cos(6 * x) + 0.2 * sin(7 * y));
          k = 0.62 + 0.18 * sin(7 * x + 6 * y) + 0.08 * ring;
          l += 0.47 * pow(sat(ring), 10) * smooth((y - 0.645) * 14);
        }
        const top = sqrt(x * x + (p * 5.8) ** 2);
        const foot = sqrt(x * x + ((p - 0.085) * 5.8) ** 2);
        if (
          foot < 0.44 ||
          top < 0.44 ||
          (p >= 0 && p <= 0.085 && abs(x) < 0.44)
        ) {
          k =
            0.52 +
            0.23 * cos(17 * x) +
            0.09 * cos(53 * x) -
            0.09 * cos(x * 117);
          if (top < 0.44) k = 0.86 - 0.17 * sin(6 * x) + 0.09 * cos(15 * x);
          l =
            bell((top - 0.436) * 330) * 0.9 +
            0.5 * bell((top - 0.426) * 260) +
            0.6 * bell((foot - 0.438) * 300) +
            0.7 * bell((abs(x) - 0.437) * 300);
        }
        shine = 0.28 * bell((u - 0.33) * 12);
      } else if (kind === "metal") {
        const a = x - 0.52 * cos(4.8 * y + 0.62) + 0.13 * sin(8 * y),
          b = a - 0.56;
        k = 0.15 + 0.75 * bell((x + 0.16) * 2) * bell((y - 0.38) * 3);
        const band = (v: number) =>
          v > 0 && v < 0.18
            ? pow(1 - v / 0.18, 1.2) * (0.68 + 0.3 * cos(v * 75)) +
              bell(32 * (v - 0.143)) * 0.52
            : 0;
        l = band(a + 0.32) + band(b) * 0.66;
        shine = 0.8 * bell((a + 0.32) * 430) + 0.72 * bell(b * 440);
        if (y > 0.785) {
          k = 0.25 + 0.53 * bell(8 * y - 6.4);
          l = 0.1 * band(a + 0.32) + 0.19 * bell((y - 0.786) * 230);
          shine *= 0.1;
        }
      } else if (kind === "fold") {
        const u = x + 1.42 * y - 0.78,
          v = y - 0.68 - 0.1 * sin(5 * x + phase) - 0.045 * sin(9 * x - y * 5);
        const rays = sin(u * 25) + 0.6 * sin(u * 47) + 0.45 * sin(u * 69);
        k =
          (0.24 + 0.76 * bell((x - 0.16) * 2.3) * bell((y - 0.51) * 2.4)) *
          (0.68 + 0.16 * rays);
        l =
          0.34 * bell((u - 0.22) * 5) +
          0.25 * bell((u - 0.14) * 40) +
          0.11 * bell((u + 0.24) * 32);
        if (v > -0.16) {
          const fold =
            sin(35 * v + 0.9 * sin(v * 33 + 2 * x)) + sin(16 * v - 5 * x);
          const mix = smooth((v + 0.16) * 12);
          k = ramp(k, 0.09 + 0.075 * fold, mix);
          l = ramp(
            l,
            (0.57 * bell((fold - 1.3) * 4) + 0.13 * bell(fold)) *
              bell(x + 0.22),
            mix,
          );
          shine = 0.59 * bell((v + 0.046) * 340) * smooth((v + 0.16) * 12);
        }
        if (y > 0.775) {
          const n =
            noise(x * 6, y * 23) +
            noise(x * 23, y * 106) * 0.48 +
            noise(x * 86, y * 450) * 0.26;
          const z = n + 0.55 * sin(x * 3 + y * 10);
          k = 0.075 + n * 0.11 + 0.13 * bell((y - 0.79) * 29);
          l =
            0.55 * bell((z - 0.81) * 29) +
            0.3 * bell((z - 0.78) * 12) +
            0.14 * bell(x * 3);
          shine = 0.43 * bell((z - 0.815) * 110);
          t += 12 * tex;
        }
        k *= 0.7 + 0.3 * bell((y - 0.55) * 3);
        l *= smooth((y + 0.02) * 4);
      } else {
        const a = sqrt((x - 0.24) ** 2 + ((y + 0.56) * 1.2) ** 2) - 0.777;
        const b = sqrt((x + 0.35) ** 2 + ((y - 1.52) * 1.24) ** 2) - 0.89;
        k =
          0.06 +
          0.27 * bell(x * 2) * bell((y - 0.45) * 4) +
          0.4 * bell((x + 0.45) * 3) * bell(y * 4);
        const w = (a: number) =>
          a > 0 ? 0.69 * exp(-19 * a) + 0.11 * exp(-5 * a) : 0.05;
        k += w(a) + w(b);
        l = 0.17 * bell(a * 140) + 0.14 * bell(b * 220);
        if (kind !== "orbit") {
          k *= 0.45;
          l *= 0.12;
        }
      }
      for (let a = 0; a < 3; a++)
        data[d + a] = Math.min(
          255,
          Math.max(
            0,
            ramp(dark[a], bright[a], sat(k)) + l * ore[a] + shine * 245 + t,
          ),
        );
    }
  }
  return { data, width, height };
}
export function background(
  dst: Sprite,
  texture: Sprite,
  t: number,
  dir: number,
) {
  const x = Math.floor(120 + sin(t * 2.2 + dir) * 76),
    y = 100;
  const stride = texture.width * 4;
  for (let j = 0; j < H; j++)
    texture.data.copy(
      dst.data,
      j * W * 4,
      (j + y) * stride + x * 4,
      (j + y) * stride + (x + W) * 4,
    );
}

// Inverse transformed bilinear sampling in premultiplied alpha. Transparent
// corners never borrow matte RGB, including on the glass edge.
export function place(
  dst: Sprite,
  src: Sprite,
  x: number,
  y: number,
  width: number,
  angle = 0,
  opacity = 1,
  radius = 0,
  mirror = false,
) {
  if (opacity <= 0 || width < 1) return;
  const { data: s, width: w, height: h } = src,
    b = dst.data;
  const z = w / width,
    cc = cos(angle) * z,
    ss = sin(angle) * z,
    hh = (width * h) / w;
  const dx = width * 0.5 + Math.abs(hh * sin(angle)) * 0.5,
    dy = hh * 0.5 + Math.abs(width * sin(angle)) * 0.5;
  const x0 = Math.max(0, Math.floor(x - dx)),
    x1 = Math.min(W, Math.ceil(x + dx)),
    y0 = Math.max(0, Math.floor(y - dy)),
    y1 = Math.min(H, Math.ceil(y + dy));
  const r = radius * z;
  for (let j = y0; j < y1; j++) {
    let u = w * 0.5 + (x0 - x) * cc + (j - y) * ss,
      v = h * 0.5 + (j - y) * cc - (x0 - x) * ss;
    for (let i = x0; i < x1; i++, u += cc, v -= ss) {
      if (u < 0 || u >= w - 1 || v < 0 || v >= h - 1) continue;
      if (
        r &&
        Math.max(0, abs(u - w * 0.5) - w * 0.5 + r) ** 2 +
          Math.max(0, abs(v - h * 0.5) - h * 0.5 + r) ** 2 >
          r * r
      )
        continue;
      const sy = mirror ? h - 1 - v : v;
      const a = (Math.floor(sy) * w + Math.floor(u)) * 4,
        d = (j * W + i) * 4;
      const l = a + 4,
        q = a + w * 4,
        p = q + 4;
      const fx = u - Math.floor(u),
        fy = sy - Math.floor(sy);
      const m = (1 - fx) * (1 - fy) * s[a + 3],
        n = fx * (1 - fy) * s[l + 3],
        o = (1 - fx) * fy * s[q + 3],
        g = fx * fy * s[p + 3];
      const alpha = m + n + o + g;
      if (alpha === 0) continue;
      const weight =
        (opacity / 255) * (mirror ? Math.max(0, 1 - (4 * v) / h) ** 2 : 1);
      for (let c = 0; c < 3; c++)
        b[d + c] =
          b[d + c] * (1 - weight * alpha) +
          weight * (m * s[a + c] + n * s[l + c] + o * s[q + c] + g * s[p + c]) +
          0.49;
    }
  }
}

export function spot(
  dst: Sprite,
  x: number,
  y: number,
  rx: number,
  ry: number,
  level: number,
  tint: number[],
) {
  const b = dst.data;
  const x0 = Math.max(0, Math.floor(x - 2 * rx)),
    x1 = Math.min(W, Math.ceil(x + 2 * rx)),
    y0 = Math.max(0, Math.floor(y - 2 * ry)),
    y1 = Math.min(H, Math.ceil(y + 2 * ry));
  for (let j = y0; j < y1; j++) {
    const z = level * exp(-(((j - y) / ry) ** 2));
    for (let i = x0; i < x1; i++) {
      const r = (i - x) / rx;
      const a = z / ((1 + r * r) * (1 + r * r)),
        p = (j * W + i) * 4;
      for (let k = 0; k < 3; k++)
        b[p + k] = Math.max(0, Math.min(255, b[p + k] + tint[k] * a));
    }
  }
}
export function glint(
  d: Sprite,
  x: number,
  y: number,
  amount: number,
  tint: number[],
) {
  if (amount < 0.008) return;
  spot(d, x, y, 124, 38, amount * 0.55, tint);
  spot(d, x, y, 90, 2.2, amount, tint);
  spot(d, x, y, 2.3, 65, amount, tint);
  spot(d, x, y, 16, 16, amount, [255, 255, 255]);
}
// Arc length and depth change independently of the product. Curves always
// pass behind it. Structure and resonance use the same projected strokes.
export function strokes(
  d: Sprite,
  kind: Material,
  time: number,
  c: Pigment,
  seed: number,
) {
  const tint = rgb(c.metal),
    t = time * 2 + seed * 0.05;
  const lines =
    kind === "structure"
      ? 62
      : kind === "resonance"
        ? 46
        : kind === "fold"
          ? 48
          : 24;
  for (let n = 0; n < lines; n++) {
    const f = n / lines;
    let prev = 0;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const y =
        kind === "structure"
          ? 1300 -
            440 * abs(u - 0.48) -
            f * (200 + 390 * smooth(time)) +
            (u > 0.48 ? 540 * (u - 0.48) : 0) +
            65 * sin(t)
          : kind === "resonance"
            ? 1010 +
              210 * sin(7 * u + f * 3 + t * 3) * sin(u * 3.14) +
              180 * cos(4 * u - f * 5 - t) +
              130 * f
            : kind === "fold"
              ? 1140 +
                160 * sin(5 * u + t) +
                f * 60 +
                70 * cos(u * 5 + t + f * 3)
              : 980 + 210 * sin(4 * u + t * 0.5 + f) + 120 * f;
      const v = Math.round(y);
      const intensity =
        (n % 9 === 0 ? 0.78 : 0.29) *
        (0.5 + 0.45 * cos(10 * u - t * 4 + f * 3));
      for (let j = Math.min(v, prev || v); j <= Math.max(v, prev); j++) {
        const p = (j * W + x) * 4;
        for (let a = 0; a < 3; a++)
          d.data[p + a] = Math.min(255, d.data[p + a] + tint[a] * intensity);
      }
      prev = v;
    }
  }
}
