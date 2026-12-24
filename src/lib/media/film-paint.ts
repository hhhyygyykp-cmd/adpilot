import { prepareStage } from "./director-stage";
import { opticsPass,caustics } from "./director-optics";
import { fullPlate, expose, type Plate } from "./film-plate";
import { intent } from "./film-source";
import { need } from "./film-plan";
import { drawLines, lattice, orbits } from "./film-vectors";
import sharp from "sharp";
import { renderText } from "./compose-still";
import { separateProduct } from "../creative/cutout";
import {
  screen,
  place,
  spot,
  background,
  surface,
  strokes,
  rgb,
  glint,
  pigment,
  smooth,
  W,
  H,
  type Sprite,
} from "./film-art";
import type { Scene, Timeline, Asset, Material } from "./film-plan";

const white = [255, 255, 255],
  black = [-220, -220, -220],
  brand = "#f7f5ff";
async function sprite(b: Buffer) {
  const { data, info } = await sharp(b, { limitInputPixels: 40000000 })
    .rotate()
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data };
}
async function trim(data: Buffer) {
  const result = await sharp(data)
    .trim({ threshold: 3 })
    .png()
    .toBuffer({ resolveWithObject: true });
  return {
    ...(await sprite(result.data)),
    left: -(result.info.trimOffsetLeft || 0),
    top: -(result.info.trimOffsetTop || 0),
  };
}
async function isolate(a: Asset) {
  if (!a.matte) {
    const sep = await separateProduct(a.bytes);
    if (!sep.usable || sep.fidelityClaim !== "kept_pixels") return undefined;
    return trim(sep.image);
  }
  const photo = await sprite(a.bytes);
  const mask = await sharp(a.matte)
    .extractChannel("alpha")
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (mask.info.width !== photo.width || mask.info.height !== photo.height)
    throw Error("Mismatched matte");
  for (let i = 0; i < mask.data.length; i++)
    photo.data[i * 4 + 3] = Math.min(photo.data[i * 4 + 3], mask.data[i]);
  return trim(
    await sharp(photo.data, {
      raw: { width: photo.width, height: photo.height, channels: 4 },
    })
      .png()
      .toBuffer(),
  );
}
function pill(
  d: Sprite,
  cx: number,
  cy: number,
  width: number,
  height: number,
  r: number,
  color: number[],
  alpha = 1,
) {
  for (
    let j = Math.max(0, Math.floor(cy - height * 0.5));
    j < Math.min(H, cy + height * 0.5);
    j++
  ) {
    const q = Math.max(0, Math.abs(j - cy) - height * 0.5 + r);
    const span = width * 0.5 - r + Math.sqrt(Math.max(0, r * r - q * q));
    for (
      let i = Math.max(0, Math.floor(cx - span));
      i < Math.min(W, cx + span);
      i++
    ) {
      const off = (j * W + i) * 4;
      for (let l = 0; l < 3; l++)
        d.data[off + l] = d.data[off + l] * (1 - alpha) + color[l] * alpha;
    }
  }
}
function reveal(now: Sprite, old: Sprite, p: number, color: number[]) {
  for (let i = 0; i < W; i++) {
    const top = Math.floor(
      (1 - p) * (H + 380) - 190 + 94 * Math.sin((3.5 * i) / W + 4 * p),
    );
    for (let j = 0; j < Math.min(H, top); j++) {
      const a = (j * W + i) * 4;
      now.data.writeUInt32LE(old.data.readUInt32LE(a), a);
    }
    for (let j = Math.max(0, top - 170); j < Math.min(H, top + 170); j++) {
      const a = (j * W + i) * 4,
        r = Math.abs(j - top);
      for (let k = 0; k < 3; k++)
        now.data[a + k] = Math.min(
          255,
          now.data[a + k] +
            color[k] * (0.65 * Math.exp(-r / 39) + Math.exp(-r / 5)) +
            240 * Math.exp(-r / 2),
        );
    }
  }
  glint(now, p * W, H * (1 - p), 1.6, color);
}
export async function painter(t: Timeline, assets: Asset[]) {
  const program = t.scenes.some(s=>s.program)? await prepareStage(t,assets):undefined;
  const textures = new Map<Material, Sprite>(),
    texts = new Map<string, Sprite>(),
    products = new Map<
      string,
      NonNullable<Awaited<ReturnType<typeof isolate>>>
    >(),
    art = new Map<string, Sprite>(),
    originals = new Map<string, Sprite>();
  const seed = t.brief.direction.length % 17;
  const results = new Map<number, Sprite>();
  const brandColors = t.brief.colors;
  const plates = new Map<string, Plate>();
  for (const a of assets) {
    const active = t.scenes.filter((s) => !s.program && s.source === a.id);
    if (!active.length) continue;
    if (a.kind === "photo") {
      const source = await sprite(a.bytes);
      originals.set(a.id, source);
      if (!active.some((s) => s.layer === "hero" || s.layer === "detail"))
        continue;
      const product = await isolate(a);
      if (!product) {
        if (
          intent(t.brief).isolated ||
          t.brief.offerVariants?.length ||
          active.some((s) => s.transition === "edge")
        )
          throw need(
            t.brief,
            "photo",
            t.origin,
            "أرفق صورة بخلفية شفافة موثوقة، تحافظ على الحدود والشعار لإجراء الكشف المطلوب.",
          );
        plates.set(a.id, await fullPlate(source));
        continue;
      }
      if (product.width < 60 || product.height < 60)
        throw Error("Unusable product");
      products.set(a.id, product);
    }
    if (a.kind === "design") art.set(a.id, await sprite(a.bytes));
  }
  for (const s of t.scenes) {
    if (!s.program && !textures.has(s.light))
      textures.set(
        s.light,
        surface(
          s.light,
          pigment(s.light, brandColors),
          seed,
          t.scenes.every((s) => s.layer === "graphic"),
        ),
      );
  }
  async function glyph(
    text: string,
    size: number,
    ink: string,
    serif = false,
    limit = 885,
  ) {
    const iso = text.replace(
      /[a-zA-Z][a-zA-Z0-9.-]*/g,
      (m) => "\u2066" + m + "\u2069",
    );
    const key = [text, size, ink, serif, limit].join(":");
    if (!texts.has(key)) {
      const line = await renderText(
        iso,
        limit,
        Math.round(size * 1.5),
        size,
        ink,
        true,
        serif,
        "center",
      );
      if (!line || line.width > limit || line.height < size * 0.36)
        throw Error("Text layout requires review: " + text);
      texts.set(key, await sprite(line.buffer));
    }
    return texts.get(key)!;
  }
  const flags = new Set<string>();
  let sceneNumber = 0;
  async function line(
    d: Sprite,
    text: string,
    y: number,
    size: number,
    ink: string,
    opacity = 1,
    editorial = false,
    x = W / 2,
    limit = 885,
  ) {
    const g = await glyph(text, size, ink, editorial, limit);
    if (
      y - g.height / 2 < 92 ||
      y + g.height / 2 > H - 105 ||
      x - g.width / 2 < 48 ||
      x + g.width / 2 > W - 48
    )
      throw Error("Unsafe type bounds");
    // Estimate local contrast only at opaque glyph samples before compositing.
    // It is a review signal, not a guarantee on every display.
    if (opacity > 0.95) {
      const luma = (a: ArrayLike<number>, i: number) =>
        0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2];
      const fg = luma(rgb(ink), 0);
      let count = 0,
        low = 0;
      for (let j = 1; j < g.height; j += 4)
        for (let i = 1; i < g.width; i += 4) {
          if (g.data[4 * (j * g.width + i) + 3] < 200) continue;
          const off =
            4 *
            ((Math.round(y - g.height / 2) + j) * W +
              Math.round(x - g.width / 2) +
              i);
          if (Math.abs(fg - luma(d.data, off)) < 65) low++;
          count++;
        }
      if (count > 10 && low / count > 0.18)
        flags.add("Check type contrast in scene " + sceneNumber);
    }
    place(d, g, x, y, g.width, 0, opacity);
    return g;
  }
  async function title(
    d: Sprite,
    s: Scene,
    y: number,
    ink: string,
    fade: number,
  ) {
    const size = Math.min(
      147,
      Math.max(77, Math.round(1430 / Math.max(s.text.length, 8))),
    );
    const serif =
      s.light === "fold" || s.light === "window" || s.light === "metal";
    if (s.light === "metal") spot(d, 540, 245, 505, 118, 0.41, black);
    const g = await line(
      d,
      s.text,
      y + 20 * (1 - fade),
      size,
      ink,
      fade,
      serif,
    );
    if (g.height / 2 + y > 440) throw Error("Title crosses protected region");
    const color = rgb(ink);
    pill(d, 540, y + g.height / 2 + 50, 76 * fade, 2, 1, color, 0.9);
  }
  const poses = cameraPath(t.scenes);
  let prev: Sprite | undefined,
    prior: Sprite | undefined,
    index = -1;
  async function paint(f: number, take?: Sprite) {
    const id = t.scenes.findIndex((x) => f >= x.from && f < x.to);
    sceneNumber = id + 1;
    const s = t.scenes[id],
      local = f - s.from,
      len = s.to - s.from,
      p = local / len;
    if (index !== id) {
      prior = prev;
      index = id;
    }
    if(s.program && program){
      const composed = program(id, local, prior, take)
      prev=composed
      if(f===s.to-1&&s.layer==="hero")results.set(id,composed)
      return composed
    }
    const d = screen(),
      colors = pigment(s.light, brandColors),
      metal = rgb(colors.metal);
    const fade = s.optic && s.copy==="action" ? smooth((local-Math.min(len-36,Math.floor(len*.52)))/10) : smooth((local + (id === 0 ? 7 : 2)) / 9),
      clock = f / 240;
    const x = s.x * W;
    if (s.layer === "take") {
      if (!take) throw Error("Missing take frame");
      d.data.set(take.data);
    } else
      background(d, textures.get(s.light)!, clock, s.move === "track" ? 1 : 0);
    if (s.layer === "hero" || s.layer === "detail" || s.layer === "input") {
      const obj = products.get(s.source) ?? {
        ...originals.get(s.source)!,
        left: 0,
        top: 0,
      };
      const entry = s.layer === "input",
        detail = s.layer === "detail";
      const previous = t.scenes[id - 1],
        afterMacro = previous?.layer === "detail";
      const macro = s.optic ? (detail ? (s.move==='rise'?.64:.92):0) : detail
        ? 1 - 0.2 * smooth(p)
        : afterMacro
          ? 0.8 * (1 - smooth(local / 33))
          : 0;
      const offset = poses[id](local);
      const phase = s.move === "steady" ? 0 : s.move === "track" ? -1 : 1;
      const fit = Math.min(
        s.height * H,
        s.copy ? H * 0.55 : H,
        (Math.min(x - 70, W - x - 70) * 2 * obj.height) / obj.width,
      );
      const h = fit * (1 + 1.62 * macro);
      const w = (h * obj.width) / obj.height;
      const dx = x + phase * macro * (s.optic?48:95) * Math.cos(clock * 10) + offset.x;
      const foot = (s.light === "refraction" ? 0.752 : 0.777) * H;
      const cy = foot - fit / 2 + macro * (s.optic ? s.move==="rise"?650-220*smooth(p):320+110*smooth(p) :1010) + offset.y;
      const shadow = w * 0.62;
      const plate = plates.get(s.source);
      if (plate && !entry) {
        expose(d, plate, s, clock, macro, offset);
        const upper = plate.top > 140 ? "#382419" : "#fff7e3",
          lower = plate.bottom > 140 ? "#382419" : "#fff7e3";
        if (!detail) {
          const lead = s.copy === "action" ? t.scenes[id - 1] : s;
          if (
            lead?.layer === "hero" &&
            lead.source === s.source &&
            lead.text &&
            lead.copy !== "action"
          ) {
            const alpha = afterMacro
              ? smooth((local - 21) / 12)
              : s.copy === "action"
                ? 1
                : fade;
            await line(
              d,
              lead.text,
              202 + 14 * (1 - alpha),
              116,
              upper,
              alpha,
              s.light !== "refraction",
            );
          }
          if (s.copy === "action") {
            if (plate.bottom < 135)
              spot(d, 540, 1700, 660, 120, 0.47 * fade, black);
            else spot(d, 540, 1700, 660, 116, 0.16 * fade, white);
            await line(d, s.text, (s.optic?1614:1707) + 20 * (1 - fade), 86, lower, fade);
          }
        }
        flags.add("Original full photograph used. Check the extended margins.");
      } else if (entry) {
        // Fit the photograph to the same silhouette used for the matched reveal.
        const orig = originals.get(s.source)!;
        const boxW = (w * orig.width) / obj.width,
          boxH = (boxW * orig.height) / orig.width;
        const scale = 1 - 0.1 * (1 - smooth(p * 1.6));
        spot(d, 540, 820, 500, 530, 0.46, metal);
        const ratio = (w * scale) / obj.width;
        const ox = x + (orig.width / 2 - obj.left - obj.width / 2) * ratio;
        const oy = cy + (orig.height / 2 - obj.top - obj.height / 2) * ratio;
        if (boxW > W * 3 || boxH > H * 3 || cy - h / 2 < 245)
          throw Error("Review oversized matched input");
        place(d, orig, ox, oy, boxW * scale, 0, 1, 45);
        const bottom = Math.min(1560, cy + (boxH * scale) / 2 - 12);
        if (s.copy === "brief") {
          const ty = Math.max(1588, Math.min(1625, bottom));
          pill(d, 540, ty, 943, 177, 80, [219, 199, 255], 0.8);
          pill(d, 540, ty, 937, 171, 78, [27, 19, 46]);
          pill(d, 166, ty, 105, 105, 53, rgb(colors.tint));
          await line(d, "↑", ty, 57, brand, 1, false, 166, 90);
          const chars = Array.from(
            new Intl.Segmenter("ar", { granularity: "grapheme" }).segment(
              s.text,
            ),
            (n) => n.segment,
          );
          const typed = chars
            .slice(0, 1 + Math.floor((local * chars.length) / 18))
            .join("");
          const text = await glyph(typed, 64, brand, false, 652);
          place(d, text, 902 - text.width / 2, ty, text.width);
          if (local < 22) pill(d, 887 - text.width, ty, 4, 62, 2, white);
          await line(d, t.brief.brand, 205, 64, brand);
        } else {
          await line(d, s.text, 215, 94, brand);
          pill(d, 540, 1650, 104, 104, 52, white);
          pill(d, 540, 1650, 94, 94, 47, [23, 16, 45]);
          pill(
            d,
            540,
            1650,
            81,
            81,
            40,
            white,
            1 - smooth((local - 25) / 8) * 0.6,
          );
        }
      } else {
        if (s.light === "fold" || s.light === "metal")
          strokes(d, s.light, clock, colors, seed);
        const glow =
          s.light === "window" || s.light === "refraction" ? 0.17 : 0.54;
        spot(d, dx + 110 * Math.sin(clock * 5), cy, shadow, 590, glow, metal);
        // Keep a second moving edge behind the glass, away from the label.
        if (s.light === "fold") {
          const sweep = Math.sin(clock * 8 - 0.7);
          spot(
            d,
            dx + (w * 0.55 + 62) * sweep,
            foot - 380 + Math.cos(clock * 9) * 238,
            97,
            245,
            0.33,
            metal,
          );
        }
        if(s.optic&&s.optic!=="clear")caustics(d,s,p,dx,w,metal);
        spot(d, dx, foot + 17, shadow * 1.14, 44, 0.84, black);
        place(d, obj, dx, cy + h, w, 0, 0.48, 0, true);
        spot(d, dx, foot, shadow * 0.73, 10, 0.96, black);
        place(d, obj, dx, cy, w);
        const glimmer = (Math.sin(clock * 7) + 1) * 0.5;
        glint(
          d,
          dx + w * (glimmer - 0.5) * 0.68,
          cy - h * 0.455,
          glimmer * 0.61,
          metal,
        );
        spot(
          d,
          dx - w * 0.48,
          cy - h * 0.41 + smooth((clock - 0.18) * 1.5) * h * 0.87,
          10,
          h * 0.09,
          0.59,
          metal,
        );
        if (!detail) {
          const hero = t.scenes.find(
            (a) =>
              a.source === s.source && a.layer === "hero" && a.copy === "hero",
          );
          if (s.text && s.copy !== "action")
            await title(
              d,
              s,
              255,
              colors.ink,
              afterMacro ? smooth((local - 21) / 12) : fade,
            );
          if (s.copy === "action") {
            if (hero?.text) await title(d, hero, 255, colors.ink, 1);
            if(!s.optic||colors.ink.startsWith("#f")) spot(d, 540,s.optic?1630:1690, 540, 117, 0.55 * fade, black);
            await line(d, s.text, s.optic?1630:1690, 82, colors.ink, fade);
          }
        }
      }
    } else if (s.layer === "gallery") {
      const count = s.uses.length;
      await line(d, s.text, 225, 90, brand, fade);
      const shift = 1 - smooth(local / 12);
      for (const k of [...s.uses.keys()].sort(
        (a, b) => Math.abs(b - (count - 1) / 2) - Math.abs(a - (count - 1) / 2),
      )) {
        const n = k - (count - 1) / 2,
          r = results.get(s.uses[k]);
        if (!r) throw Error("Missing result for preview");
        const width = count === 1 ? 641 + 439 * shift : count === 2 ? 454 : 325;
        const x = 540 + n * (width + 15) * (1 - shift * 0.78),
          y = 951 + Math.abs(n) * 52 + (count === 1 ? 9 : 128) * shift;
        spot(d, x, y + 45, width * 0.7, width * 0.94, 0.72, black);
        place(
          d,
          r,
          x,
          y,
          width * (count === 1 ? 1 : 1 + 0.1 * shift),
          n * (0.055 + shift * 0.22),
          1,
          22,
        );
        if (count > 1) {
          pill(
            d,
            x,
            y + width + 0.31 * width,
            62,
            62,
            31,
            k === 1 ? rgb(colors.tint) : [64, 45, 90],
          );
          await line(
            d,
            String(k + 1),
            y + width * 1.31,
            31,
            brand,
            1,
            false,
            x,
            60,
          );
        }
      }
      if (count === 1 && local >= 9) {
        pill(d, 540, 1650, 94, 94, 47, rgb(colors.tint));
        await line(d, "✓", 1650, 55, brand);
      }
    } else if (s.layer === "close") {
      spot(d, 540, 890, 440, 188, 0.21, metal);
      await line(d, t.brief.brand, 852 + 22 * (1 - fade), 146, brand, fade);
      const g = await line(d, s.text, 1075, 76, brand, smooth(local / 8));
      const cx = Math.max(56, 455 - g.width / 2);
      glint(d, cx, 1075, 0.62, metal);
    } else if (s.layer === "graphic") {
      const pan = s.move === "track" ? 16 * Math.sin(p * Math.PI) : 0;
      const hold =
        s.curves?.length &&
        JSON.stringify(t.scenes[id - 1]?.curves) === JSON.stringify(s.curves);
      if (s.curves?.length)
        drawLines(
          d,
          s.curves,
          hold ? 1 : p,
          colors,
          x + pan,
          Math.min(s.height * H, 2 * Math.min(x - 55, W - x - 55)) / 1000,
        );
      else if (s.light === "structure")
        drawLines(d, lattice(clock), 0.7 + 0.3 * clock, colors, x + pan, 0.93);
      else if (s.light === "orbit") orbits(d, clock, colors);
      else strokes(d, s.light, clock, colors, seed);
      await line(d, t.brief.brand, 190, 78, colors.ink);
      const action = s.copy === "action";
      const m = await line(
        d,
        s.text,
        (action ? 1570 : 405) + (s.move === "rise" ? 55 * (1 - fade) : 0),
        action ? 103 : 120,
        colors.ink,
        fade,
      );
      pill(
        d,
        540,
        (action ? 1570 : 405) + m.height / 2 + 48,
        Math.min(160, m.width * 0.3) * fade,
        5,
        2,
        metal,
      );
    } else if (s.layer === "art") {
      const img = art.get(s.source)!;
      place(
        d,
        img,
        540,
        960,
        Math.min(950, (1640 * img.width) / img.height),
        0,
        1,
        24,
      );
    } else if (s.layer === "take" && s.text) {
      await line(d, s.text, 1650, 64, brand, fade);
    }
    if(s.layer==="hero" && s.optic) opticsPass(d,s,local/Math.max(12,Math.min(39,len*.36)),metal);
    if (prior && s.transition === "edge" && local < 19)
      reveal(d, prior, smooth(local / 18), metal);
    if (prior && s.transition === "lift" && local < 8) {
      const off = Math.floor(H * smooth((local + 1) / 8));
      d.data.copy(d.data, (H - off) * W * 4, 0, off * W * 4);
      prior.data.copy(d.data, 0, off * W * 4);
    }
    if (
      prior &&
      s.transition === "focus" &&
      !(s.layer === "gallery" && s.uses.length === 1) &&
      local < 6
    ) {
      const a = smooth((local + 1) / 6);
      for (let i = 0; i < d.data.length; i++)
        d.data[i] = prior.data[i] * (1 - a) + d.data[i] * a;
    }
    if (s.transition === "flare" && local < 11)
      spot(d, 540, 950, 760, 1180, 0.52 * (1 - smooth(local / 11)), white);
    if (f === s.to - 1 && (s.layer === "hero" || s.layer === "art"))
      results.set(id, d);
    prev = d;
    return d;
  }
  return { paint, results, flags };
}

// Virtual rostrum camera only. Carry the terminal pose into consecutive
// holds, including CTA overlays. Evaluation is independent of seek order.
export function cameraPath(
  scenes: readonly Pick<
    import("./film-plan").Scene,
    "source" | "move" | "from" | "to" | "layer"
  >[],
) {
  let last = { x: 0, y: 0 };
  const paths: Array<(frame: number) => { x: number; y: number }> = [];
  for (const [i, s] of scenes.entries()) {
    const prev = scenes[i - 1];
    const same =
      prev?.source === s.source && ["hero", "detail"].includes(prev.layer);
    const travel =
      s.move === "glide"
        ? { x: 44, y: 0 }
        : s.move === "track"
          ? { x: -44, y: 0 }
          : s.move === "rise"
            ? { x: 0, y: -32 }
            : { x: 0, y: 0 };
    // A repeated instruction continues a single move across type changes.
    let first = i,
      final = i;
    if (travel.x || travel.y) {
      const joined = (j: number) =>
        scenes[j]?.source === s.source &&
        scenes[j].move === s.move &&
        scenes[j].layer === s.layer;
      while (joined(first - 1)) first--;
      while (joined(final + 1)) final++;
      if (first < i) {
        paths.push((frame: number) =>
          paths[first](s.from - scenes[first].from + frame),
        );
        continue;
      }
    }
    const begin = same ? last : { x: -travel.x, y: -travel.y };
    const end = travel.x || travel.y ? travel : begin;
    last = end;
    paths.push((frame: number) => {
      const t = smooth(frame / (scenes[final].to - s.from - 1));
      return {
        x: begin.x + (end.x - begin.x) * t,
        y: begin.y + (end.y - begin.y) * t,
      };
    });
  }
  return paths;
}
