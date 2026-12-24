import { H, W, type Sprite } from "./film-art";
import type { Pose } from "./director-motion";

type Part = { kind: string; img?: Sprite; poses: Pose[] };

// The exact transform draws the same destination pixels, including the
// one-texel exclusion on the bottom and right edges of place().
function covers(src: Sprite, a: Pose, top: Sprite, b: Pose) {
  if (b.opacity !== 1 || top.width < 2 || top.height < 2) return false;
  if (src.width === top.width && src.height === top.height &&
      a.x === b.x && a.y === b.y && a.width === b.width && a.rotate === b.rotate)
    return true;

  // Conservative screen bounds of the entire lower sprite. A macro may
  // extend well beyond the screen. Only the on-screen portion matters.
  const theta = (a.rotate * Math.PI) / 180;
  const w = W * a.width, h = w * src.height / src.width;
  const dx = (w * Math.abs(Math.cos(theta)) + h * Math.abs(Math.sin(theta))) / 2;
  const dy = (h * Math.abs(Math.cos(theta)) + w * Math.abs(Math.sin(theta))) / 2;
  const left = Math.max(0, Math.floor(a.x * W - dx));
  const right = Math.min(W - 1, Math.ceil(a.x * W + dx));
  const above = Math.max(0, Math.floor(a.y * H - dy));
  const below = Math.min(H - 1, Math.ceil(a.y * H + dy));
  if (left > right || above > below) return false;

  // A rectangle is convex. If all four corners lie safely inside the
  // upper sprite's bilinear sampling area, every pixel between them does.
  const angle = (b.rotate * Math.PI) / 180, scale = top.width / (W * b.width);
  const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale;
  for (const x of [left - b.x * W, right - b.x * W]) {
    for (const y of [above - b.y * H, below - b.y * H]) {
      const u = top.width / 2 + x * c + y * s;
      const v = top.height / 2 + y * c - x * s;
      if (u <= 1e-6 || v <= 1e-6 || u >= top.width - 1.000001 || v >= top.height - 1.000001)
        return false;
    }
  }
  return true;
}

// A partial glimpse, a one-frame reveal or a transparent hole is enough
// to leave this for visual review. No frame-sized buffers or rasterization.
export function rejectBuriedPhotos(parts: Part[], opacity: WeakMap<Sprite, boolean>) {
  function opaque(img: Sprite) {
    const cached = opacity.get(img);
    if (cached !== undefined) return cached;
    for (let i = 3; i < img.data.length; i += 4) {
      if (img.data[i] !== 255) {
        opacity.set(img, false);
        return false;
      }
    }
    opacity.set(img, true);
    return true;
  }
  for (let i = 0; i < parts.length - 1; i++) {
    const { kind, img, poses } = parts[i];
    if (!img || kind === "path") continue; // light and spark have no sprite
    let buried = false;
    for (let f = 0; f < poses.length; f++) {
      if (poses[f].opacity === 0) continue;
      buried = false;
      for (let j = parts.length - 1; j > i; j--) {
        const upper = parts[j];
        if (upper.img && covers(img, poses[f], upper.img, upper.poses[f]) && opaque(upper.img)) {
          buried = true;
          break;
        }
      }
      if (!buried) break;
    }
    if (buried) throw Error("photo layer " + kind + " fully obscured throughout scene. Reorder or reveal it.");
  }
}
