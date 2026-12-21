import sharp, { type OverlayOptions } from "sharp";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { renderText } from "./compose-still";
import { chooseStyle, dimensions, type VideoSpec } from "./video-options";
import type { ShotPlan } from "./shot-plan";
import { montageFilter } from "./director-vision";
import { busyBands, footageLayout } from "./studio-quality";
import { score } from "./studio-score";
import { captionCues, pcm } from "./studio-voice";

const palettes = {
  luxury: {
    base: "#160e0c",
    light: "#935a28",
    accent: "#ffda94",
    ink: "#281808",
  },
  lifestyle: {
    base: "#14201f",
    light: "#286258",
    accent: "#bcffdc",
    ink: "#0c3527",
  },
  business: {
    base: "#0a1224",
    light: "#244578",
    accent: "#bbe1ff",
    ink: "#092244",
  },
};
function readableInk(color: string) {
  const [r,g,b] = [1,3,5].map(i=>parseInt(color.slice(i,i+2),16)/255)
    .map(c=>c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4);
  return .2126*r + .7152*g + .0722*b > .179 ? "#000000" : "#ffffff";
}
function vector(w: number, h: number, shapes: string) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${shapes}</svg>`,
  );
}

// Remove only edge-connected, near-uniform matte pixels. Keep transparent
// originals and photographic backgrounds intact when the edge isn't reliable.
export async function productLayer(
  source: Buffer,
  artwork: boolean,
  w: number,
  h: number,
) {
  const { data, info } = await sharp(source, { limitInputPixels: 40000000 })
    .rotate()
    .resize(w, h, { fit: "inside" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const size = width * height;
  if (
    !artwork &&
    info.channels === 4 &&
    width >= 32 &&
    height >= 32 &&
    !data.some((v, i) => i % 4 === 3 && v < 250)
  ) {
    const pale =
      Math.min(data[0], data[1], data[2]) > 175 &&
      Math.max(...data.subarray(0, 3)) - Math.min(...data.subarray(0, 3)) < 30;
    const matte = (i: number) => {
      const r = data[4 * i] - data[0],
        g = data[4 * i + 1] - data[1],
        b = data[4 * i + 2] - data[2];
      // Permit soft lighting gradients only on pale neutral backdrops.

      return (
        Math.max(Math.abs(r), Math.abs(g), Math.abs(b)) <= (pale ? 42 : 14) &&
        Math.max(r, g, b) - Math.min(r, g, b) <= (pale ? 11 : 14)
      );
    };
    const queue = new Int32Array(size);
    const seen = new Uint8Array(size);
    let head = 0,
      tail = 0;
    function visit(i: number) {
      if (seen[i]) return;
      seen[i] = 1;
      if (matte(i)) queue[tail++] = i;
    }
    for (let x = 0; x < width; x++) {
      visit(x);
      visit(size - width + x);
    }
    for (let y = 1; y < height - 1; y++) {
      visit(y * width);
      visit(y * width + width - 1);
    }
    const edges = 2 * (width + height) - 4;
    if (tail >= edges * 0.8) {
      while (head < tail) {
        const k = queue[head++];
        if (k % width) visit(k - 1);
        if (k % width < width - 1) visit(k + 1);
        if (k >= width) visit(k - width);
        if (k < size - width) visit(k + width);
      }
      if (
        tail > size * 0.06 &&
        tail < size * 0.9 &&
        ![0.4, 0.5, 0.6].every(
          (x) =>
            seen[Math.floor(height / 2) * width + Math.floor(width * x)] === 1,
        )
      ) {
        for (let i = 0; i < tail; i++) data[4 * queue[i] + 3] = 0;
        // A reflection can run off a light studio backdrop. Feather just
        // that edge instead of carrying a hard line into the background.
        if (pale && data[(size - Math.floor(width / 2)) * 4 + 3] === 255) {
          const fade = Math.max(1, Math.floor(height * 0.065));
          for (let row = 0; row < fade; row++)
            for (let x = 0; x < width; x++)
              data[((height - 1 - row) * width + x) * 4 + 3] *= row / fade;
        }
      }
    }
  }
  return sharp(data, { raw: info }).png().toBuffer();
}

export async function studioEdit(
  s: VideoSpec,
  dir: string,
  footage: Buffer | null,
  name: string,
  logo: Buffer | null,
  reference: Buffer | null,
  artwork: boolean,
  voice?: Buffer,
  plan?: ShotPlan,
  extras: Buffer[] = [],
  takes: Buffer[] = [],
  reportBlend?: (seconds:number)=>void,
) {
  const style =
    s.style && s.style !== "auto"
      ? s.style
      : chooseStyle(s.headline + " " + s.prompt);
  const palette = plan
      ? {
          ...palettes[style],
          accent: plan.accent,
          ink: readableInk(plan.accent),
          light: plan.color,
          base: plan.effect === "sizzle" ? "#36050a" : palettes[style].base,
        }
      : palettes[style],
    { width: w, height: h } = dimensions(s);
  const u = (n: number) => Math.round((n * Math.min(w, h)) / 720);
  const d = s.duration,
    basic = s.tier === "basic" && !s.baseTake;
  const inputs: string[] = [],
    graph: string[] = [];
  let index = 0,
    layer = 0;
  async function file(bytes: Buffer, ext: string) {
    const filename = "layer-" + index + "." + ext;
    await writeFile(path.join(dir, filename), bytes);
    inputs.push(
      ...(ext === "mp4"
        ? ["-protocol_whitelist", "file,pipe", "-f", "mov", "-threads", "1"]
        : []),
      "-i",
      filename,
    );
    return index++;
  }
  const layout = footage && plan && !plan.director?.segments
    ? await footageLayout(footage,plan.cuts) : undefined;
  // Analyze before opaque captions can hide a blend. Exclude replaced segments.
  if (plan?.aiDirected && !s.lockProduct && layout?.blend !== undefined) {
    const time=layout.blend;
    const slot=plan.cuts.slice(1).findIndex(t=>time<t);
    const covered=slot>=s.clipStart && slot<s.clipStart+takes.length;
    if (slot>=0 && !covered && !(reference && slot===3)) reportBlend?.(time);
  }
  if (basic) {
    const background = vector(
      w,
      h,
      `<defs><radialGradient id="a" cx="52%" cy="42%" r="69%">
      <stop stop-color="${palette.light}"/><stop offset="1" stop-color="${palette.base}"/></radialGradient></defs>
      <rect width="100%" height="100%" fill="url(#a)"/>`,
    );
    await file(await sharp(background).png().toBuffer(), "png");
    graph.push(
      `[0:v]loop=loop=-1:size=1:start=0,setpts=N/(30*TB),fps=30,trim=duration=${d},format=yuv420p[v0]`,
    );
  } else {
    if (!footage) throw Error("Missing footage");
    await file(footage, "mp4");
    if (s.baseTake && plan?.director?.segments) {
      graph.push(...montageFilter(plan.director.segments,plan.cuts,w,h,plan.color));
    } else if (layout?.matte && s.usd && !s.lockProduct && s.aspect==="9:16") {
      // Scale both layers identically before replacing just the confirmed matte.
      const border=2*Math.floor(h*layout.matte/80);
      graph.push(
        `[0:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,fps=30,setsar=1,crop=${w}:${h-2*border}:0:${border},split=2[original][fill]`,
        `[fill]scale=144:-2,boxblur=9:2,scale=${w}:${h},setsar=1[back]`,
        `[original]format=yuva420p,geq=lum='p(X,Y)':cb='p(X,Y)':cr='p(X,Y)':a='255*min(1,min(Y,H-1-Y)/${Math.max(2,Math.round(h*.015))})'[softedge]`,
        `[back][softedge]overlay=0:${border}[v0]`,
      );
    } else graph.push(
      `[0:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,fps=30,setsar=1[v0]`,
    );
  }
  async function overlay(
    bytes: Buffer,
    x: string,
    y: string,
    from = 0,
    to = d,
  ) {
    const n = await file(bytes, "png");
    graph.push(
      `[v${layer}][${n}:v]overlay=x='${x}':y='${y}':enable='gte(t,${from})*lt(t,${to})':repeatlast=1[v${++layer}]`,
    );
  }
  const travel = (t: number, howLong: number) =>
    `pow(max(0,1-(t-${t})/${howLong}),3)`;
  const cuts =
    style === "luxury"
      ? [0.29, 0.73]
      : style === "lifestyle"
        ? [0.23, 0.68]
        : [0.33, 0.71];
  const [first, last] = cuts.map((f) => f * d);
  if (plan) {
    const times = plan.cuts;
    // Independently approved footage stays within this workspace. Its old titles,
    // brand strip and soundtrack are never copied into the new edit.
    const offset = s.clipStart ?? 0;
    for (const [indexInTakes, take] of takes.entries()) {
      const i = indexInTakes + offset;
      const n = await file(take, "mp4");
      const exit =
        s.separateOpening && i === 0 && takes.length === 1
          ? times[2]
          : times[i + 1];
      const dur = exit - times[i];
      graph.push(
        `[${n}:v]fps=30,trim=duration=${dur},setpts=PTS-STARTPTS,scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=0x${plan.color.slice(1)},setsar=1,tpad=stop_mode=clone:stop_duration=${dur},trim=duration=${dur},setpts=PTS+${times[i]}/TB[take${i}]`,
      );
      graph.push(
        `[v${layer}][take${i}]overlay=enable='gte(t,${times[i]})*lt(t,${exit})':eof_action=pass:repeatlast=0[v${++layer}]`,
      );
    }
    if (basic || s.lockProduct || reference) {
      if (!reference) throw Error("Original product image unavailable");
      const photos = [reference, ...extras];
      let photoIndex = 0;
      for (let i = basic || s.lockProduct ? 0 : 3; i < 4; i++) {
        if (i >= offset && i < offset + takes.length) continue;
        const a = times[i],
          b = times[i + 1],
          source = photos[plan.director?.photos?.[i] ?? (i === 3 ? 0 : photoIndex++ % photos.length)];
        const progress = `min(1,max(0,(t-${a})/${b - a}))`;
        const intro = travel(a, 0.32);
        // The final hero is always made with the customer's own pixels.
        if (!basic && !s.lockProduct) {
          const fill = await sharp(
            vector(
              32,
              32,
              `<rect width="32" height="32" fill="${palette.base}"/>`,
            ),
          )
            .resize(w, h, { fit: "fill" })
            .png()
            .toBuffer();
          await overlay(fill, "0", "0", a, b);
        }
        if (!artwork && !s.lockProduct) {
          const backdrop = await sharp(source, { limitInputPixels: 40000000 })
            .rotate()
            .resize(Math.round(w * 0.35), Math.round(h * 0.35), {
              fit: "cover",
            })
            .blur(17)
            .modulate({ brightness: 0.54 })
            .flatten({ background: plan.color })
            .png()
            .toBuffer();
          const plate = await sharp(backdrop)
            .resize(w + u(110), h + u(8), { fit: "fill" })
            .composite([
              {
                input: vector(
                  w + u(110),
                  h + u(8),
                  `<rect width="100%" height="100%" fill="${plan.color}" opacity=".43"/>`,
                ),
              },
            ])
            .png()
            .toBuffer();
          await overlay(plate, `-(w-W)*${progress}`, "0", a, b);
        }
        const macro = !artwork && i === 0;
        const width = artwork
          ? 0.9
          : macro
            ? 1.55
            : i === 1
              ? 1.16
              : i === 2
                ? 1.1
                : 1;
        const height = macro
          ? 1.12
          : artwork
            ? 0.73
            : i === 1
              ? 0.76
              : i === 2
                ? 0.65
                : 0.61;
        let product = await productLayer(
          source,
          artwork,
          Math.round(w * width),
          Math.round(h * height),
        );
        if (!artwork && !s.lockProduct) {
          // Extend the actual edge pixels into a feathered margin outside the
          // photo. No clipping or regeneration of the interior artwork.
          const info = await sharp(product).metadata();
          const side = (info.width ?? w) < w ? u(65) : 0;
          const vert = u(86);
          const { data, info: shape } = await sharp(product)
            .ensureAlpha()
            .extend({
              left: side,
              right: side,
              top: vert,
              bottom: vert,
              extendWith: "copy",
            })
            .raw()
            .toBuffer({ resolveWithObject: true });
          for (let y = 0; y < shape.height; y++)
            for (let x = 0; x < shape.width; x++) {
              const k = (y * shape.width + x) * 4;
              const fade = Math.min(
                1,
                Math.min(y, shape.height - 1 - y) / vert,
                side ? Math.min(x, shape.width - 1 - x) / side : 1,
              );
              if (fade < 1)
                data[k + 3] = Math.round(
                  data[k + 3] * fade * fade * (3 - 2 * fade),
                );
            }
          product = await sharp(data, { raw: shape }).png().toBuffer();
        }
        const px =
          i === 0
            ? `(W-w)*${plan.focus}+${u(64)}*(.5-${progress})`
            : i === 1
              ? `(W-w)/2+${u(58)}*(${progress}-.5)`
              : `(W-w)/2+${u(i === 2 ? -30 : 0)}*${intro}`;
        const py =
          i === 2
            ? `(H-h)/2+${u(32)}*sin(PI*${progress})`
            : `(H-h)/2+${u(i === 3 ? 48 : 14)}*${intro}-${u(10)}*${progress}`;
        await overlay(product, px, py, a, b);
      }
    }
  } else if (basic || s.lockProduct) {
    if (!reference) throw Error("Original product image unavailable");
    const product = await productLayer(
      reference,
      artwork,
      Math.round(w * 0.9),
      Math.round(h * (artwork ? 0.8 : 0.62)),
    );
    if (!artwork) {
      const sw = Math.round(w * 0.84),
        sh = u(65);
      const shadow = await sharp(
        vector(
          sw,
          sh,
          `<defs><radialGradient id="floor"><stop stop-color="#000" stop-opacity=".52"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs><ellipse cx="50%" cy="50%" rx="50%" ry="50%" fill="url(#floor)"/>`,
        ),
      )
        .png()
        .toBuffer();
      const ph = (await sharp(product).metadata()).height ?? 0;
      await overlay(shadow, "(W-w)/2", `(H-h+${ph})/2`);
    }
    const drift = style === "lifestyle" ? `${u(12)}*sin(2*PI*t/${d})` : "0";
    const rise = style === "business" ? "0" : `${u(7)}*cos(2*PI*t/${d})`;
    await overlay(product, `(W-w)/2+${drift}`, `(H-h)/2+${rise}`);
  }
  // Timed passes of light, a diagonally cut wipe or sliding glass panels.
  // No customer-supplied text or path ever becomes a filter expression.
  const band = Math.round(w * 0.52);
  const sweep = await sharp(
    vector(
      band,
      h,
      `<defs><linearGradient id="a" x1="0" x2="1" y1="0" y2="0">
    <stop stop-color="${palette.accent}" stop-opacity="0"/><stop offset=".52" stop-color="${palette.accent}" stop-opacity=".5"/>
    <stop offset="1" stop-color="${palette.accent}" stop-opacity="0"/></linearGradient></defs>
    ${
      style === "luxury"
        ? `<rect width="${band * 0.62}" height="${h}" fill="url(#a)" transform="matrix(1 0 -${(band * 0.37) / h} 1 ${band * 0.37} 0)"/>`
        : style === "lifestyle"
          ? `<path d="M${band * 0.7} 0 H${band} L${band * 0.3} ${h} H0Z" fill="${palette.accent}" opacity=".43"/>`
          : `<rect width="${band * 0.7}" height="${h}" fill="${palette.light}" opacity=".47"/><rect x="${band * 0.72}" width="${u(4)}" height="${h}" fill="${palette.accent}"/>`
    }
    `,
    ),
  )
    .png()
    .toBuffer();
  const span = style === "luxury" ? 0.58 : style === "business" ? 0.38 : 0.3;
  // A change of title alone is not a cut in a continuous take.
  const transitions=plan?.aiDirected ? plan.cuts.slice(1,-1).filter((_,index)=>{
    const cut=index+1;
    return (cut===3 && !!reference && !s.lockProduct) ||
      (takes.length>0 && cut>=s.clipStart && cut<=s.clipStart+takes.length) ||
      (s.separateOpening && cut===2);
  }) : plan ? plan.cuts.slice(1,-1) : [first,last];
  for (const t of transitions) {
    const start = t - span / 2;
    await overlay(
      sweep,
      `-w+(W+w)*(t-${start})/${span}`,
      "0",
      start,
      t + span / 2,
    );
  }
  const safe = h * (s.aspect === "9:16" ? 0.1 : 0.065);
  async function copy(
    text: string,
    y: number,
    from: number,
    to: number,
    size: number,
    kind: "title" | "offer" | "action" | "caption" | "brand",
  ) {
    const action = kind === "action",
      caption = kind === "caption";
    const badge = kind === "brand" && logo;
    const inset = badge ? u(56) : 0;
    const line = await renderText(
      text,
      w - u(140) - inset,
      u(plan && !caption ? 94 : 76),
      u(
        Math.min(
          size,
          Math.max(
            16,
            Math.floor(
              (plan && !caption ? 380 : 288) /
                Math.sqrt(Math.max(1, text.length * 2)),
            ),
          ),
        ),
      ),
      action ? palette.ink : kind === "offer" && readableInk(palette.accent) === "#000000" ? palette.accent : "#ffffff",
      true,
      (plan?.brandFont ? plan.brandFont === "editorial" : style === "luxury") && kind === "title",
      "center",
    );
    if (!line && !badge) return;
    if (plan && line && (kind === "title" || kind === "offer")) {
      const tall = line.height + u(52),
        wide = line.width + u(56);
      const shade = await sharp(line.buffer)
        .ensureAlpha()
        .extractChannel(3)
        .png()
        .toBuffer();
      const shadow = await sharp({
        create: {
          width: line.width,
          height: line.height,
          channels: 3,
          background: "#170906",
        },
      })
        .joinChannel(shade)
        .png()
        .toBuffer();
      const card = await sharp({
        create: {
          width: wide,
          height: tall,
          channels: 4,
          background: "#00000000",
        },
      })
        .composite([{ input: shadow, left: u(28), top: u(31) }])
        .png()
        .toBuffer();
      const final = await sharp(card)
        .blur(u(6))
        .composite([
          { input: shadow, left: u(28), top: u(29) },
          { input: line.buffer, left: u(28), top: u(26) },
        ])
        .png()
        .toBuffer();
      const move = travel(from, 0.22);
      await overlay(
        final,
        `(W-w)/2+${style === "business" ? u(65) : 0}*${move}`,
        `${Math.round(y)}-h/2+${u(22)}*${move}`,
        from,
        to,
      );
      return;
    }
    const bw = (line?.width ?? 0) + u(50) + inset,
      bh = Math.max((line?.height ?? 0) + u(28), badge ? u(68) : u(58));
    const radius =
      style === "business"
        ? u(8)
        : style === "luxury"
          ? u(14)
          : Math.floor(bh / 2);
    const bg = vector(
      bw,
      bh,
      `<rect width="100%" height="100%" rx="${radius}" fill="${action ? palette.accent : palette.base}" opacity="${action ? 1 : 0.83}"/>
      ${action ? "" : `<rect x="${bw * 0.3}" width="${bw * 0.4}" height="${u(3)}" fill="${palette.accent}"/>`}`,
    );
    const pieces: OverlayOptions[] = [];
    if (line)
      pieces.push({
        input: line.buffer,
        left: u(25) + inset,
        top: Math.floor((bh - line.height) / 2),
      });
    if (badge)
      pieces.push({
        input: await sharp(badge)
          .rotate()
          .resize(u(48), u(48), { fit: "contain", background: "transparent" })
          .png()
          .toBuffer(),
        left: u(12),
        top: Math.floor((bh - u(48)) / 2),
      });
    const plate = await sharp(bg).composite(pieces).png().toBuffer();
    const slide = style === "business" && !caption;
    const move = travel(from, caption ? 0.12 : 0.29);
    await overlay(
      plate,
      `(W-w)/2${slide ? "+(W+w)/2*" + move : ""}`,
      `${Math.round(y)}-h/2${slide ? "" : "+" + u(caption ? 13 : 32) + "*" + move}`,
      from,
      to,
    );
  }
  const top = safe + u(54);
  if (plan) {
    // Avoid existing title strips on reused footage. Do not stack a second
    // title on a busy frame when both safe areas are occupied.
    const bands = layout?.bands ?? [];
    for (const [i, text] of plan.titles.entries()) {
      if (!text) continue;
      const a = plan.cuts[i],
        b = plan.cuts[i + 1];
      if (i === 0 && plan.briefDemo) {
        // Animate whole words to preserve Arabic shaping. Only the local
        // renderer draws the example, never the video provider.
        const ar = s.language === "ar";
        const panelW = Math.min(w - u(80), u(820)),
          panelH = u(180);
        const background = await sharp(
          vector(
            w,
            h,
            `<rect width="100%" height="100%" fill="${palette.base}" opacity=".66"/>`,
          ),
        )
          .png()
          .toBuffer();
        await overlay(background, "0", "0", a, b);
        if (name || logo) await copy(name.slice(0, 64), h / 2 - u(160), a, b, 42, "brand");
        const words = text.split(" ");
        const interval = ((b - a) * 0.45) / words.length;
        const panel = vector(
          panelW,
          panelH,
          `<rect x="1" y="1" width="${panelW - 2}" height="${panelH - 2}" rx="${u(28)}" fill="${palette.base}" fill-opacity=".94" stroke="${palette.accent}" stroke-opacity=".7" stroke-width="2"/>`,
        );
        const label = await renderText(
          ar ? "اكتب فكرتك" : "Describe your idea",
          panelW - u(80),
          u(50),
          u(27),
          palette.accent,
          true,
          false,
          "center",
        );
        for (let n = 1; n <= words.length; n++) {
          const line = await renderText(
            words.slice(0, n).join(" "),
            panelW - u(72),
            u(74),
            u(44),
            "#ffffff",
            true,
            false,
            "center",
          );
          if (!line || !label) throw Error("Missing brief copy");
          const card = await sharp(panel)
            .composite([
              { input: label.buffer, left: Math.floor((panelW - label.width) / 2), top: u(24) },
              { input: line.buffer, left: Math.floor((panelW - line.width) / 2), top: u(80) },
            ])
            .png()
            .toBuffer();
          await overlay(
            card,
            "(W-w)/2",
            `(H-h)/2+${u(22)}*${travel(a, 0.25)}`,
            a + (n - 1) * interval,
            n === words.length ? b : a + n * interval,
          );
        }
        continue;
      }
      if (i === 3 && plan.briefDemo && (name || logo)) {
        const end = await sharp(
          vector(
            w,
            h,
            `<rect width="100%" height="100%" fill="${palette.base}" opacity=".78"/>`,
          ),
        )
          .png()
          .toBuffer();
        await overlay(end, "0", "0", a, b);
        await copy(name.slice(0, 64), h / 2 - u(72), a, b, 82, "brand");
        await copy(text, h / 2 + u(65), a + 0.16, b, 42, "action");
        continue;
      }
      const band =
        s.separateOpening && i === 1 && takes.length === 1
          ? (await busyBands(takes[0], [a, b]))[0]
          : i >= s.clipStart && i < s.clipStart + takes.length
            ? (await busyBands(takes[i-s.clipStart], [0, b - a]))[0]
            : i === 3 && reference
              ? undefined
              : bands[i];
      if (
        band &&
        band.top > 20 &&
        band.bottom > 40 &&
        !plan.briefDemo && i < 2 &&
        text !== s.headline &&
        text !== s.offer
      )
        continue;
      const low = plan.director?.segments && !s.clips.length
        ? plan.director.segments[i].lower && !s.voiceover && (i!==3 || (!name && !logo)) :
        !s.voiceover &&
        (i !== 3 || (!name && !logo)) &&
        !!band &&
        (band.top > 14 || band.top > band.bottom + 3);
      const y = low
        ? h - safe - u(78)
        : band && band.top > 14
          ? Math.round(h * 0.27)
          : top;
      const gradH = Math.round(Math.min(h * 0.38, y + u(95)));
      const shade = vector(
        w,
        gradH,
        `<defs><linearGradient id="g" x2="0" y2="100%"><stop stop-color="#100908" stop-opacity="${low ? 0 : 0.58}"/><stop offset="1" stop-color="#100908" stop-opacity="${low ? 0.58 : 0}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>`,
      );
      await overlay(
        await sharp(shade).png().toBuffer(),
        "0",
        low ? "H-h" : "0",
        a,
        b,
      );
      await copy(
        text,
        y,
        a,
        b,
        i === 3 ? 47 : 67,
        i === 3 ? "action" : i === 2 && s.offer ? "offer" : "title",
      );
    }
  } else {
    await copy(s.headline, top, 0, first, 40, "title");
    await copy(
      s.offer || s.headline,
      top,
      first,
      last,
      36,
      s.offer ? "offer" : "title",
    );
    await copy(s.cta || s.offer || s.headline, top, last, d, 34, "action");
  }
  if (!artwork && !plan?.briefDemo && (name || logo))
    await copy(
      name.slice(0, 64),
      h - safe - u(46),
      plan ? plan.cuts[3] : s.voiceover ? last : 0,
      d,
      26,
      "brand",
    );
  if (s.voiceover) {
    // A failed cue analysis must never lose an already generated clip.
    const samples =
      voice ??
      (await pcm(footage!, d, "mov").catch(() => Buffer.alloc(d * 48000)));
    for (const cue of captionCues(s.voiceover, samples, d))
      await copy(
        cue.text,
        h - safe - u(name || logo ? 138 : 58),
        cue.from,
        cue.to,
        32,
        "caption",
      );
  }
  if (voice) {
    await writeFile(path.join(dir, "voice.pcm"), voice);
    inputs.push("-f", "s16le", "-ar", "24000", "-ac", "1", "-i", "voice.pcm");
    graph.push(`[${index++}:a]apad,atrim=duration=${d}[voice]`);
  }
  let audio = voice ? "[voice]" : s.audio ? "0:a:0" : "";
  if (plan && s.soundtrack) {
    await writeFile(path.join(dir, "score.pcm"), score(plan));
    inputs.push("-f", "s16le", "-ar", "24000", "-ac", "1", "-i", "score.pcm");
    graph.push(`[${index}:a]volume=${audio ? 0.27 : 0.93}[score]`);
    if (audio)
      graph.push(
        `[score]${voice ? "[voice]" : "[0:a:0]"}amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.93[mix]`,
      );
    audio = audio ? "[mix]" : "[score]";
  }
  graph.push(`[v${layer}]format=yuv420p[out]`);
  return {
    inputs,
    filter: graph.join(";"),
    audio,
  };
}
