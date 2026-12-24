import type { Timeline } from "./film-plan";

// Stereo score in sample time. One frame = 1600 samples at 30 fps.
export function scoreFilm(plan: Timeline) {
  const rate = 48000,
    total = rate * 8;
  const left = new Float32Array(total),
    right = new Float32Array(total);
  const { sin, exp, PI } = Math,
    tau = PI * 2;
  let state = 1141;
  const noise = () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    return state / 2147483648;
  };
  function add(
    start: number,
    seconds: number,
    gain: number,
    pan: number,
    fn: (t: number) => number,
  ) {
    const offset = Math.round(start * rate);
    for (let i = 0; i < seconds * rate && offset + i < total; i++) {
      if (offset + i < 0) continue;
      const s =
        fn(i / rate) * gain * Math.min(1, i / 60, (seconds * rate - i) / 1400);
      left[offset + i] += s * (1 - pan * 0.54);
      right[offset + i] += s * (1 + pan * 0.54);
    }
  }
  const physical = plan.scenes.some((s) => s.layer === "take");
  const motif =
    plan.scenes[0].light === "window" || plan.scenes[0].light === "refraction"
      ? [3, 2, 3, 1, 2, 0, 1, 2]
      : physical
        ? [0, 1, 0, 2, 3, 0, 1, 0]
        : [1, 3, 2, 1, 0, 2, 3, 2];
  if(plan.scenes.some(s=>s.optic)){
    state=Array.from(plan.concept).reduce((v,c)=>Math.imul(v,31)^c.charCodeAt(0),1141)
    const shift=(state>>>0)%motif.length;
    motif.push(...motif.splice(0,shift))
    if(state&1)motif.reverse()
  }
  const beat = 60 / plan.tempo;
  const root = (plan.tempo < 90 ? 146.83 : plan.tempo < 110 ? 164.81 : 196) * (plan.scenes.some(s=>s.optic) ? 2**(((state>>>8)%11-5)/12):1);
  const hz = (n: number) => root * 2 ** (n / 12);
  function pluck(at: number, n: number, gain: number, pan: number) {
    const f = hz(n);
    add(
      at,
      1.8,
      gain,
      pan,
      (t) =>
        (1 - exp(-t * 220)) *
        (exp(-3.8 * t) * (sin(tau * f * t) + 0.26 * sin(2.003 * tau * f * t)) +
          0.25 * exp(-13 * t) * sin(4.022 * tau * f * t) +
          0.06 * exp(-18 * t) * sin(6.92 * tau * f * t)),
    );
  }
  const mode = plan.strategy?.score ?? (plan.scenes[0].optic && (state&2) ? "melodic" : undefined);
  if (plan.brief.music && mode !== "none") {
    const progression =
      plan.tempo < 90
        ? [
            [0, 3, 7, 14],
            [-4, 0, 3, 10],
            [-2, 2, 5, 12],
            [0, 3, 7, 14],
          ]
        : [
            [0, 4, 7, 11],
            [-3, 0, 4, 7],
            [-5, -1, 2, 9],
            [0, 4, 7, 14],
          ];
    for (let j = 0; j < 4; j++) {
      const chord = progression[j];
      chord.forEach((n, i) => {
        const f = hz(n);
        add(
          j * 2,
          2.75,
          0.068,
          i / 2 - 0.7,
          (t) =>
            (1 - exp(-18 * t)) *
            Math.min(1, (2.75 - t) * 1.5) *
            (sin(tau * f * t) +
              0.55 * sin(tau * (f * 1.003) * t) +
              0.23 * sin(tau * f * 2 * t)),
        );
      });
    }
    for (let i = 0; i * beat < 7.56; i++) {
      if (mode === "ambient") break;
      const at = i * beat,
        chord = progression[Math.floor(at / 2)],
        f = hz(chord[0] - 12);
      if (mode !== "melodic")
        add(
          at,
          0.63,
          0.26,
          0,
          (t) => Math.sin(tau * f * t) * exp(-5 * t) * (1 - exp(-110 * t)),
        );
      if (mode !== "melodic" && (!(i % 2) || plan.tempo > 112))
        add(
          at,
          0.39,
          0.34,
          0,
          (t) => sin(tau * (49 * t + 1.6 * (1 - exp(-35 * t)))) * exp(-13 * t),
        );
      if (mode !== "melodic" && i % 2)
        add(at, 0.23, 0.085, 0.16, (t) => noise() * exp(-24 * t));
      if (mode === "rhythmic") continue;
      const note = chord[motif[i % 8]] + 12;
      if (!physical || i % 2 === 0) pluck(at, note, 0.14, Math.sin(i) * 0.65);
      if (i % 3 !== 1) pluck(at + beat * 0.63, chord[2] + 12, 0.073, -0.42);
      if (plan.tempo >= 90)
        add(at + beat * 0.5, 0.105, 0.05, -0.5, (t) => noise() * exp(-47 * t));
    }
  }
  if(plan.brief.effects)for(const s of plan.scenes){
    if(!s.optic||s.optic==="clear")continue
    const seconds=Math.min(39,(s.to-s.from)*.36)/30
    let low=0
    add(s.from/30,seconds,.24,s.optic==="veil"?.6:-.4,t=>{
      const phase=t/seconds, wave=sin(PI*phase)**2
      low+=(noise()-low)*(.04+.12*wave)
      return wave*(low+ .18*sin(tau*(90*t+145*t*t)))
    })
    if(s.optic==="prism"||s.optic==="aperture")pluck(s.from/30+seconds*.53,31,.108,.45)
  }
  for (const s of plan.scenes)
    for (const e of s.events) {
      const t = e.frame / 30;
      if (e.kind === "click" || e.kind === "shutter") {
        add(t, 0.075, 0.22, 0, (u) => (noise() + sin(5100 * u)) * exp(-74 * u));
        if (e.kind === "shutter")
          add(t + 0.079, 0.16, 0.27, 0.34, (u) => noise() * exp(-34 * u));
      } else if (e.kind === "tone") pluck(t, 19, 0.19, 0.4);
      else if (e.kind === "chord") {
        [0, 7, 12, 16].forEach((n, i) =>
          pluck(t + i * 0.044, n, 0.15, 0.3 * i - 0.55),
        );
      } else {
        let filter = 0;
        add(t - 0.27, 0.69, 0.32, 0.18, (u) => {
          const a = exp(-((u - 0.27) ** 2) * 51);
          filter += 0.16 * a * (noise() - filter);
          return filter * a;
        });
        add(
          t,
          0.48,
          0.34,
          0,
          (u) =>
            sin(2 * PI * (54 * u + 1.8 * (1 - exp(-32 * u)))) * exp(-10 * u),
        );
        if (e.kind === "bloom") pluck(t + 0.06, 24, 0.19, -0.37);
      }
    }
  const out = Buffer.alloc(total * 4);
  for (let i = 0; i < total; i++) {
    const fade = Math.min(1, (total - i) / 14400, i / 100);
    for (const [k, v] of [left[i], right[i]].entries())
      out.writeInt16LE(
        Math.round(Math.tanh(v * 1.38) * 27000 * fade),
        4 * i + 2 * k,
      );
  }
  return out;
}
