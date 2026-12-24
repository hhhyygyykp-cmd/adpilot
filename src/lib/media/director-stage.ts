import sharp from "sharp";
import { contact } from "./director-surface";
import { rejectBuriedPhotos } from "./director-occlusion";
import { sample, wipe, revealField, type Pose } from "./director-motion";
import { screen, W, H, place, rgb, spot, glint, type Sprite } from "./film-art";
import { compositeWipe, opticsPass } from "./director-optics";
import { renderText } from "./compose-still";
import type { Asset, Timeline } from "./film-plan";

async function unpack(b: Buffer): Promise<Sprite> {
  const { data, info } = await sharp(b, { limitInputPixels: 20000000 })
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}
function draw(out: Sprite, img: Sprite, p: Pose) {
  if (p.opacity)
    place(
      out,
      img,
      p.x * W,
      p.y * H,
      p.width * W,
      (p.rotate * Math.PI) / 180,
      p.opacity,
    );
}
export async function prepareStage(t: Timeline, assets: Asset[]) {
  const cache = new Map<string, Sprite>();
  const opacity = new WeakMap<Sprite, boolean>();
  const jobs: ((index: number, prior?: Sprite, take?: Sprite) => Sprite)[] = [];
  for (const s of t.scenes) {
    const prog = s.program;
    if (!prog) throw Error("inconsistent composition");
    const n = s.to - s.from;
    const parts: { kind: string; img?: Sprite; poses: Pose[]; tint: number[] }[] = [];
    for (const layer of prog.layers) {
      const name = layer.source;
      const key =
        name === "path"
          ? JSON.stringify([name, layer.color, layer.path])
          : name.replace(/^(pool|ground):/, "cut:");
      let img = cache.get(key);
      if (!img && name !== "light" && name !== "spark") {
        if (name === "path") {
          // No external SVG, URLs, fonts, scripting or XML supplied by a model.
          if (
            !/^M[MmLlCcQqZzHhVv0-9., +\-]{3,512}$/.test(layer.path) ||
            !/^#[\da-f]{6}$/i.test(layer.color)
          )
            throw Error("invalid shape geometry");
          img = await unpack(
            Buffer.from(
              '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960" viewBox="0 0 100 100"><path fill="' +
                layer.color +
                '" d="' +
                layer.path +
                '"/></svg>',
            ),
          );
          if (!img.data.some((v, i) => i % 4 === 3 && v > 30))
            throw Error("empty vector layer");
        } else {
          const a = assets.find((a) => a.id === key.replace(/^cut:/, ""));
          if (!a || a.kind !== "photo") throw Error("missing layer");
          img = await unpack(a.bytes);
          if (key.startsWith("cut:")) {
            if (!a.matte) throw Error("foreground not isolated");
            const mask = await sharp(a.matte)
              .extractChannel(3)
              .raw()
              .toBuffer({ resolveWithObject: true });
            if (
              mask.info.width !== img.width ||
              mask.info.height !== img.height
            )
              throw Error("mask mismatch");
            for (let i = 0; i < mask.data.length; i++)
              img.data[i * 4 + 3] = Math.min(img.data[i * 4 + 3], mask.data[i]);
            img = await unpack(
              await sharp(img.data, {
                raw: { width: img.width, height: img.height, channels: 4 },
              })
                .trim({ threshold: 3 })
                .png()
                .toBuffer(),
            );
          }
        }
        cache.set(key, img);
      }
      parts.push({ kind: name, img, poses: sample(layer, n), tint: rgb(layer.color) });
    }
    rejectBuriedPhotos(parts, opacity);
    const words = prog.line
      ? await renderText(
          prog.line.replace(
            /[a-zA-Z][a-zA-Z0-9.-]*/g,
            (m) => "\u2066" + m + "\u2069",
          ),
          908,
          202,
          100,
          prog.ink,
          true,
          false,
          "center",
        )
      : null;
    const title = words ? await unpack(words.buffer) : null;
    const poses = title ? sample(prog.type, n) : [];
    if (
      title &&
      poses.some(
        (p) =>
          p.opacity > 0.05 &&
          (p.rotate !== 0 ||
            p.y * H - (W * p.width * title.height) / title.width / 2 < 124 ||
            p.y * H + (W * p.width * title.height) / title.width / 2 > 1720 ||
            Math.abs(p.x - 0.5) + p.width / 2 > 0.45),
      )
    )
      throw Error("move type inside safe area and keep level");
    const field = revealField(prog.transition),
      edge = wipe(prog.transition, n),
      bg = rgb(prog.background);
    jobs.push((index: number, prior?: Sprite, take?: Sprite) => {
      const d = screen();
      if (s.layer === "take" && !take) throw Error("missing footage");
      if (take) take.data.copy(d.data);
      else d.data.fill(Buffer.from([...bg, 255]));
      for (const part of parts) {
        const p = part.poses[index];
        if (part.img) {
          if (/^(pool|ground):/.test(part.kind))
            contact(d, part.img, p, part.kind.startsWith("pool:"), (s.from+index)/30);
          draw(d, part.img, p);
        } else if (part.kind === "spark") glint(d,p.x*W,p.y*H,p.opacity,part.tint);
        else
          spot(
            d,
            p.x * W,
            p.y * H,
            p.width * W * 0.5,
            p.width * W * 0.5,
            p.opacity,
            part.tint,
          );
      }
      if (s.optic)
        opticsPass(d, s, index / Math.min(40, n * 0.4), rgb(t.brief.colors[1]));
      if (title) draw(d, title, poses[index]);
      if (prior && edge.length)
        compositeWipe(d, prior, prog.angle, edge[index], field);
      return d;
    });
  }
  return (id: number, frame: number, prior?: Sprite, take?: Sprite) =>
    jobs[id](frame, prior, take);
}
