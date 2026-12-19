import type { ShotPlan } from "./shot-plan";

// A deterministic local foley and music track. No uploads, samples or API calls.
export function score(plan: ShotPlan) {
  const hz = 24000,
    end = plan.cuts[4],
    mix = new Float32Array(hz * end);
  let seed = 113;
  function noise() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  }
  const { sin, cos, exp, PI } = Math;
  const tone = (f: number, t: number) => sin(2 * PI * f * t);
  function add(
    start: number,
    length: number,
    gain: number,
    fn: (t: number) => number,
  ) {
    const offset = Math.round(start * hz);
    for (let i = 0; i < length * hz && i + offset < mix.length; i++)
      if (offset + i >= 0)
        mix[offset + i] +=
          fn(i / hz) * gain * Math.min(1, (length * hz - i) / 150);
  }
  const soft = plan.style === "luxury";
  const beat = end / Math.round(end / (soft ? 0.68 : 0.48));
  const base = soft ? 146.83 : 110;
  const pattern = soft
    ? [0, 7, 12, 16, 11, 7, 14, 12]
    : plan.style === "business"
      ? [0, 4, 7, 12, 7, 14, 12, 7]
      : [0, 3, 7, 10, 12, 7, 3, 5];
  for (let i = 0; i * beat < end; i++) {
    const f = base * 2 ** (pattern[i % pattern.length] / 12),
      at = beat * i;
    add(at, beat, 0.16, (t) => tone(52, t) * exp(-8 * t) * (1 - exp(-240 * t)));
    add(
      at,
      beat * 0.82,
      0.135,
      (t) => tone(f * 0.5, t) * (1 - exp(-190 * t)) * exp(-5 * t),
    );
    for (const delay of [0, beat * 0.74])
      add(
        at + delay,
        beat * 1.7,
        delay ? 0.034 : 0.095,
        (t) =>
          (1 - exp(-480 * t)) *
          exp(-(soft ? 4.2 : 8) * t) *
          (tone(f * 2, t) + 0.28 * tone(f * 4.015, t) + 0.18 * tone(f * 6, t)),
      );
    if (!soft) add(at + beat * 0.5, 0.1, 0.07, (t) => noise() * exp(-45 * t));
  }
  for (const [i, at] of plan.cuts.slice(0, 4).entries()) {
    let low = 0;
    if (i)
      add(at - 0.23, 0.41, 0.36, (t) => {
        const ramp = exp(-99 * (t - 0.204) ** 2);
        low += (0.018 + 0.25 * ramp) * (noise() - low);
        return low * ramp;
      });
    add(
      at,
      0.37,
      0.35,
      (t) => sin(2 * PI * (59 * t + 2.1 * (1 - exp(-55 * t)))) * exp(-16 * t),
    );
    if (plan.effect === "tick" || plan.effect === "mist")
      add(at, 0.41, 0.075, (t) => tone(i % 2 ? 1318 : 1760, t) * exp(-9 * t));
    if (plan.effect === "step")
      add(at, 0.14, 0.46, (t) => noise() * exp(-32 * t));
  }
  const len = plan.cuts[2];
  if (
    plan.effect === "sizzle" ||
    plan.effect === "mist" ||
    plan.effect === "cloth"
  ) {
    let last = 0;
    add(0, len, 0.14, (t) => {
      const x = noise();
      last += 0.22 * (x - last);
      return (
        (plan.effect === "cloth" ? last : x - last) *
        (0.63 + 0.25 * cos(10 * t)) *
        (1 - t / len)
      );
    });
    if (plan.effect === "sizzle")
      for (let i = 0; i < len * 215; i++)
        add(
          ((noise() + 1) * len) / 2,
          0.025,
          0.21,
          (t) => noise() * exp(-259 * t),
        );
  }
  if (plan.effect === "pour")
    for (let i = 0; i < 110; i++) {
      const f = 500 + (noise() + 1) * 500;
      add(
        ((noise() + 1) * len) / 2,
        0.066,
        0.083,
        (t) => tone(f, t + 14 * t * t) * exp(-65 * t),
      );
    }
  const bytes = Buffer.alloc(mix.length * 2);
  mix.forEach((v, i) =>
    bytes.writeInt16LE(
      Math.round(
        28600 *
          Math.tanh(v * 1.45) *
          Math.min(1, i / 110, (mix.length - i) / 5200),
      ),
      i * 2,
    ),
  );
  return bytes;
}
