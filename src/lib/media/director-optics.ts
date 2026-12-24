import { W, H, smooth, type Sprite } from "./film-art";
import type { Scene } from "./film-plan";

// Temporary foreground glass in screen space. Always resolve to the untouched plate.
// No resampling or displacement of the product once the light front has passed.
export function opticsPass(
  d: Sprite,
  scene: Scene,
  phase: number,
  tint: number[],
) {
  const mode = scene.optic;
  if (!mode || mode === "clear" || phase >= 1) return;
  const p = smooth(phase),
    a = d.data,
    copy = Buffer.from(a);
  const center = W * scene.x,
    reach = 85 + p * 1320,
    level = (1 - p) * 2180 - 110;
  const radius = mode === "prism" ? 182 : 87;
  for (let y = 0; y < H; y++) {
    const slope = 0.31 * (y - 960);
    const wave = level + Math.sin(y * 0.008 + phase * 7) * 18;
    const k =
      mode === "veil"
        ? center + slope + (p - 0.5) * 2050
        : mode === "prism"
          ? center - slope * 0.52 + (p - 0.5) * 1830
          : 0;
    const curve = ((y - 970) * 0.59) ** 2;
    for (let x = 0; x < W; x++) {
      const distance =
        mode === "tide"
          ? y -
            wave -
            51 * Math.sin(x * 0.005 + phase * 6) -
            24 * Math.sin(x * 0.012 - phase * 4)
          : mode === "aperture"
            ? Math.sqrt((x - center) ** 2 + curve) - reach
            : mode === "veil"
              ? x - k
              : Math.abs(x - k) - 90;
      if (distance < -radius || (mode === "prism" && distance > radius))
        continue;
      const band = Math.max(0, 1 - Math.abs(distance) / radius);
      const frosted =
        mode === "prism" ? band : Math.min(1, Math.max(0, distance / 65));
      const i = (y * W + x) * 4;
      const dx =
        mode === "tide"
          ? 0
          : mode === "aperture"
            ? (x - center) * 0.18
            : mode === "prism"
              ? (k - x) * 0.72
              : 42;
      const tx = Math.min(W - 1, Math.max(0, Math.round(x + dx * band)));
      const ty = Math.min(
        H - 1,
        Math.max(0, Math.round(y + (mode === "tide" ? 78 : 11) * band)),
      );
      const off = (ty * W + tx) * 4;
      const gleam = band ** 5 * (0.65 + 0.23 * Math.cos(y * 0.018 + phase * 7));
      for (let c = 0; c < 3; c++) {
        const original = copy[off + c];
        const v =
          original * (1 - frosted * 0.71) + (tint[c] * 0.33 + 18) * frosted;
        a[i + c] = Math.min(255, Math.round(v + (255 - v) * gleam));
      }
    }
  }
}
// Project an illuminated fan of caustics in the space behind a detached
// subject. Edge occlusion comes from the same subject matte as the label.
export function caustics(
  d: Sprite,
  s: Scene,
  p: number,
  center: number,
  width: number,
  tint: number[],
) {
  const { sin, cos, PI } = Math;
  const trail = s.optic === "aperture",
    liquid = s.optic === "tide",
    bevel = s.optic === "prism";
  const angle = p * PI * (trail ? 2 : 1.45) - 1.2;
  const power = Math.sin(PI * p) ** 0.6;
  const c = tint.map((v) => Math.min(255, 22 + v));
  for (let k = 0; k < 27; k++) {
    const f = k / 26,
      bend = 0.5 - f;
    for (let x = 0; x < W; x += 2) {
      const u = (x - center) / Math.max(560, width);
      const y = liquid
        ? 1480 -
          875 * p +
          sin(u * 4 + angle + bend * 0.65) * 160 +
          cos(8 * u - 2 * angle) * 35 +
          70 * bend
        : trail
          ? 970 + 410 * cos(angle + u * 2.1 + bend * 0.41) + u * 100
          : bevel
            ? 1350 - 970 * p + u * (760 - 680 * f) + sin(angle) * 295
            : 1060 + 310 * sin(2 * u + angle + bend * 0.77) - 120 * u - 135 * f;
      const intensity =
        (1 - f) ** 2 *
        power *
        (0.58 + 0.42 * sin(5 * u + angle * 3 + k * 0.23));
      const cy = Math.floor(y);
      const r = k === 0 ? 6 : 3;
      for (let j = Math.max(0, cy - r); j < Math.min(H, cy + r); j++) {
        const a = (intensity / (1 + (j - y) ** 2)) * (k === 0 ? 0.91 : 0.19);
        const o = (j * W + x) * 4;
        for (let l = 0; l < 3; l++)
          for (const i of [o + l, o + l + 4]) {
            const q = d.data[i];
            d.data[i] = Math.min(
              255,
              Math.round(q + ((255 - q) * c[l] * a) / 255),
            );
          }
      }
    }
  }
}

// Normalized edge travel is computed from the director's motion curve.
export function compositeWipe(
  frame: Sprite,
  prior: Sprite,
  angle: number,
  p: number,
  field?: (x: number, y: number) => number,
) {
  if (p >= 1) return;
  const a = (angle * Math.PI) / 180,
    x = Math.cos(a),
    y = Math.sin(a),
    span = Math.abs(x) + Math.abs(y);
  for (let j = 0; j < H; j++) {
    const start = (j / H - 0.5) * y;
    for (let i = 0; i < W; i++) {
      const z = field
        ? smooth((p * 1.06 - field(i / W, j / H)) / 0.06)
        : smooth(
            (p * (span + 0.06) - span / 2 - start - (i / W - 0.5) * x) / 0.06,
          );
      if (z >= 1) continue;
      const at = 4 * (j * W + i);
      for (let c = at; c < at + 3; c++)
        frame.data[c] = prior.data[c] + (frame.data[c] - prior.data[c]) * z;
    }
  }
}
