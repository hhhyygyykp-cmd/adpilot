// Numeric subset of JavaScript. Parse to pure functions, never evaluate source or
// look up globals. The renderer receives only finite frame samples.
type Fn = (t: number) => number;
const ops: Record<string, Fn> = {
  sin: Math.sin,
  cos: Math.cos,
  sqrt: Math.sqrt,
  abs: Math.abs,
  exp: Math.exp,
};
export function motion(source: string, point?: { x: number; y: number }): Fn {
  if (typeof source !== "string" || !source.length || source.length > 128)
    throw Error("motion expression length");
  const s = source.replace(/\s/g, "");
  let i = 0,
    n = 0;
  const fail = (): never => {
    throw Error("motion supports numeric JS expressions of t only");
  };
  function atom(): Fn {
    if (++n > 48) fail();
    if (s[i] === "-") {
      i++;
      const a = atom();
      return (t) => -a(t);
    }
    if (point && (s[i] === "x" || s[i] === "y")) {
      const axis = s[i++] as "x" | "y";
      return () => point[axis];
    }
    if (s[i] === "t") {
      i++;
      return (t) => t;
    }
    const numeric = s.slice(i).match(/^(?:\d+(?:\.\d*)?|\.\d+)/)?.[0];
    if (numeric) {
      i += numeric.length;
      return () => Number(numeric);
    }
    if (s.startsWith("Math.PI", i)) {
      i += 7;
      return () => Math.PI;
    }
    const fn = s.slice(i).match(/^Math\.(sin|cos|sqrt|abs|exp)/)?.[1];
    if (fn) i += 5 + fn.length;
    if (s[i++] !== "(") fail();
    const v = expr(0);
    if (s[i++] !== ")") fail();
    return fn ? (t) => ops[fn](v(t)) : v;
  }
  function expr(precedence: number): Fn {
    let a = atom();
    while (i < s.length) {
      const op = s[i],
        p = op === "+" || op === "-" ? 1 : op === "*" || op === "/" ? 2 : 0;
      if (p <= precedence) break;
      i++;
      const b = expr(p),
        left = a;
      a = (t) =>
        op === "+"
          ? left(t) + b(t)
          : op === "-"
            ? left(t) - b(t)
            : op === "*"
              ? left(t) * b(t)
              : left(t) / b(t);
    }
    return a;
  }
  const result = expr(0);
  if (i !== s.length) fail();
  return (t) => {
    const v = result(t);
    if (!Number.isFinite(v)) fail();
    return v;
  };
}
export const axes = ["x", "y", "width", "rotate", "opacity"] as const;
export type Track = Record<(typeof axes)[number], string>;
export type Pose = Record<(typeof axes)[number], number>;
export type Plane = Track & { source: string; path: string; color: string };
export type Program = {
  layers: Plane[];
  background: string;
  line: string;
  ink: string;
  type: Track;
  transition: string;
  angle: number;
  at: number;
  beat: string;
};
export function sample(layer: Track, frames: number) {
  const fns = axes.map((k) => motion(layer[k]));
  return Array.from({ length: frames }, (_, i) => {
    const t = i / (frames - 1);
    const [x, y, width, rotate, opacity] = fns.map((f) => f(t));
    if (
      x < -1 ||
      x > 2 ||
      y < -1 ||
      y > 2 ||
      width < 0.005 ||
      width > 4 ||
      opacity < 0 ||
      opacity > 1 ||
      Math.abs(rotate) > 720
    )
      throw Error("invalid layer extent, angle or opacity");
    return { x, y, width, rotate, opacity };
  });
}
export function wipe(progress: string, frames: number) {
  if (!progress) return [];
  const parts = progress.split("|");
  if (parts.length > 2 || parts[1] === "")
    throw Error("invalid reveal expression");
  const fn = motion(parts[0]);
  const a = Array.from({ length: frames }, (_, i) =>
    Math.max(0, Math.min(1, fn(i / (frames - 1)))),
  );
  if (
    a.some((v, i) => i > 0 && v < a[i - 1]) ||
    a[0] > 0.01 ||
    a[Math.floor(frames * 0.5)] < 0.99 ||
    a.at(-1) !== 1
  )
    throw Error("transition must resolve by mid-shot");
  return a;
}

// The second expression controls the order in which pixels reveal the new shot.
// Bound model computation to a fixed grid, normalize, then interpolate during export.
export function revealField(transition: string) {
  const expression = transition.split("|")[1];
  if (!expression) return;
  if (/\bt\b/.test(expression)) throw Error("Reveal field depends on x,y only");
  const point = { x: 0, y: 0 },
    fn = motion(expression, point),
    cols = 136,
    rows = 241;
  const values = new Float32Array(cols * rows);
  let lo = Infinity,
    hi = -Infinity;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      point.x = i / (cols - 1);
      point.y = j / (rows - 1);
      const v = fn(0);
      if (Math.abs(v) > 1e5) throw Error("reveal field out of range");
      values[j * cols + i] = v;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  if (hi - lo < 1e-5) throw Error("empty reveal shape");
  for (let k = 0; k < values.length; k++)
    values[k] = (values[k] - lo) / (hi - lo);
  return (x: number, y: number) => {
    const u = x * (cols - 1),
      v = y * (rows - 1),
      i = Math.min(cols - 2, Math.floor(u)),
      j = Math.min(rows - 2, Math.floor(v)),
      k = j * cols + i;
    const a = values[k] + (values[k + 1] - values[k]) * (u - i);
    const b =
      values[k + cols] + (values[k + cols + 1] - values[k + cols]) * (u - i);
    return a + (b - a) * (v - j);
  };
}
