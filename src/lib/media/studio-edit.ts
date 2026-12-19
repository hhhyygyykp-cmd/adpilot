import sharp, { type OverlayOptions } from "sharp";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { renderText } from "./compose-still";
import { chooseStyle, dimensions, type VideoSpec } from "./video-options";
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
) {
  const style =
    s.style && s.style !== "auto"
      ? s.style
      : chooseStyle(s.headline + " " + s.prompt);
  const palette = palettes[style],
    { width: w, height: h } = dimensions(s);
  const u = (n: number) => Math.round((n * Math.min(w, h)) / 720);
  const d = s.duration,
    basic = s.tier === "basic";
  const inputs: string[] = [],
    graph: string[] = [];
  let index = 0,
    layer = 0;
  async function file(bytes: Buffer, ext: string) {
    const filename = "layer-" + index + "." + ext;
    await writeFile(path.join(dir, filename), bytes);
    inputs.push("-i", filename);
    return index++;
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
    graph.push(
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
  if (basic || s.lockProduct) {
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
  for (const t of [first, last]) {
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
      u(76),
      u(
        Math.min(
          size,
          Math.max(
            16,
            Math.floor(288 / Math.sqrt(Math.max(1, text.length * 2))),
          ),
        ),
      ),
      action ? palette.ink : kind === "offer" ? palette.accent : "#ffffff",
      true,
      style === "luxury" && kind === "title",
      "center",
    );
    if (!line && !badge) return;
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
  if (!artwork && (name || logo))
    await copy(
      name.slice(0, 64),
      h - safe - u(46),
      s.voiceover ? last : 0,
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
    graph.push(`[${index}:a]apad,atrim=duration=${d}[voice]`);
  }
  graph.push(`[v${layer}]format=yuv420p[out]`);
  return {
    inputs,
    filter: graph.join(";"),
    audio: voice ? "[voice]" : s.audio ? "0:a:0" : "",
  };
}
