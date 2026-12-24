import {
  glint,
  spot,
  smooth,
  rgb,
  type Pigment,
  type Sprite,
} from "./film-art";

type Point = [number, number];
// A bounded drawing language. Each curve is a pen-down point, two controls and an end point.
// Coordinates are local to a square in the art-safe area. No arbitrary filters or external markup.
export function drawLines(
  dst: Sprite,
  curves: number[][],
  progress: number,
  c: Pigment,
  tx: number,
  scale: number,
) {
  const color = rgb(c.metal),
    light = rgb(c.ink);
  let tip: Point | undefined;
  for (const [i, path] of curves.entries()) {
    const amount = smooth((progress - (0.28 * i) / curves.length) / 0.64);
    if (!amount) continue;
    const draw = (t: number, k: number) => {
      const a = 1 - t;
      return (
        (a * a * a * path[k] +
          3 * a * a * t * path[k + 2] +
          3 * a * t * t * path[k + 4] +
          t * t * t * path[k + 6] -
          500) *
        scale
      );
    };
    const line = i % 4 === 0 ? light : color;
    let prev: Point | undefined;
    for (let n = 0; n <= 640; n++) {
      const t = (amount * n) / 640,
        x = tx + draw(t, 0),
        y = 1010 + draw(t, 1);
      const D = prev ? Math.ceil(Math.hypot(x - prev[0], y - prev[1])) : 1;
      for (let j = 1; j <= D; j++) {
        const xx = prev ? prev[0] + ((x - prev[0]) * j) / D : x,
          yy = prev ? prev[1] + ((y - prev[1]) * j) / D : y;
        for (let b = Math.floor(yy) - 2; b <= yy + 3; b++)
          for (let a = Math.floor(xx) - 2; a <= xx + 3; a++) {
            if (a < 0 || b < 0 || a >= dst.width || b >= dst.height) continue;
            const alpha = Math.min(
              0.92,
              Math.max(
                0,
                (curves.length > 30 ? 2.3 : 3.15) - Math.hypot(xx - a, yy - b),
              ),
            );
            const off = 4 * (dst.width * b + a);
            for (let k = 0; k < 3; k++)
              dst.data[off + k] += Math.round(
                (line[k] - dst.data[off + k]) * alpha,
              );
          }
      }
      prev = [x, y];
    }
    if (amount < 1) tip = prev;
  }
  if (tip) glint(dst, ...tip, 0.72, color);
}
// Perspective floor plates and radial projections are compositional tools, not industry slots.
export function lattice(clock: number) {
  const curves: number[][] = [];
  const ct = Math.cos(clock * 1.65 + 0.31),
    st = Math.sin(clock * 1.65 + 0.31);
  const pt = (i: number, h: number): Point => {
    const u = i % 4 < 2 ? 1 : -1,
      v = (i + 1) % 4 < 2 ? 1 : -1;
    return [
      500 + 246 * u * ct - 246 * v * st,
      790 - 565 * h + (u * st + v * ct) * 103,
    ];
  };
  function edge([x, y]: Point, [a, b]: Point) {
    curves.push([x, y, x, y, a, b, a, b]);
  }
  const rise = 0.25 + 0.75 * smooth(clock * 1.52);
  for (let f = 0; f <= 10; f++)
    for (let i = 0; i < 4; i++)
      edge(pt(i, f * 0.1 * rise), pt(i + 1, f * 0.1 * rise));
  for (let i = 0; i < 4; i++) edge(pt(i, 0), pt(i, rise));
  return curves;
}
export function orbits(dst: Sprite, time: number, c: Pigment) {
  const metal = rgb(c.metal),
    ink = rgb(c.ink);
  spot(dst, 540, 1000, 225, 225, 0.36, metal);
  for (let i = 0; i < 5; i++) {
    const q = time * 0.65 + i * 0.59,
      r = 219 + i * 53;
    for (let n = 0; n < 2600; n++) {
      const a = (n * Math.PI) / 1300;
      const x =
        540 +
        r * Math.cos(a) * Math.cos(q) -
        r * 0.38 * Math.sin(a) * Math.sin(q);
      const y =
        1000 +
        r * Math.cos(a) * Math.sin(q) +
        r * 0.38 * Math.sin(a) * Math.cos(q);
      const k = (Math.floor(x) + dst.width * Math.floor(y)) * 4;
      for (let j = 0; j < 3; j++)
        dst.data[k + j] = Math.min(255, dst.data[k + j] + metal[j] * 0.47);
      if (
        n ===
        Math.floor(((0.06 + i * 0.21 + time * (1.7 - i * 0.14)) % 1) * 2600)
      ) {
        spot(dst, x, y, 30, 30, 0.47, metal);
        spot(dst, x, y, 6, 6, 1, ink);
      }
    }
  }
  glint(dst, 540, 1000, 1.4, ink);
}
