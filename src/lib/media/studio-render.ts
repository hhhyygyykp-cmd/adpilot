import { spawn } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import ffmpeg from "ffmpeg-static";
import { renderText, isArabic } from "./compose-still";
import { dimensions, type VideoSpec } from "./video-options";

export async function renderStudio(
  s: VideoSpec,
  footage: Buffer | null,
  name: string,
  logo: Buffer | null,
  reference: Buffer | null,
  precomposed: boolean,
) {
  if (s.references.length && !reference) throw Error("Original product image unavailable");
  if (s.tier !== "basic" && !footage) throw Error("Missing footage");
  // Finished ads already carry the advertiser's identity. Do not stamp them again.
  if (precomposed) {
    name = "";
    logo = null;
  }
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-video-"));
  const { width, height } = dimensions(s);
  const unit = Math.min(width, height) / 720;
  const u = (n: number) => Math.round(n * unit);
  const basic = s.tier === "basic";
  const overlay: OverlayOptions[] = [];
  const x = u(42),
    column = width - x * 2;
  const title = s.headline,
    footer = [s.offer, s.cta].filter(Boolean).join("   ·   ");
  const y = height - u(134) - (s.aspect === "9:16" ? u(96) : 0);
  const panel = async (top: number, h: number) => {
    const input = await sharp({
      create: {
        width,
        height: h,
        channels: 4,
        background: { r: 12, g: 14, b: 17, alpha: 0.77 },
      },
    })
      .png()
      .toBuffer();
    overlay.push({ input, top, left: 0 });
  };
  try {
    if (name || logo) {
      await panel(0, u(90));
      if (logo)
        overlay.push({
          input: await sharp(logo)
            .rotate()
            .resize(u(66), u(66), { fit: "contain", background: "transparent" })
            .png()
            .toBuffer(),
          left: x,
          top: u(12),
        });
      const brand = await renderText(
        name.slice(0, 64),
        column - u(86),
        u(60),
        u(28),
        "#ffffff",
        true,
      );
      if (brand)
        overlay.push({
          input: brand.buffer,
          left: isArabic(name)
            ? width - x - brand.width
            : x + (logo ? u(84) : 0),
          top: Math.round((u(90) - brand.height) / 2),
        });
    }
    if (title || footer) await panel(y, height - y);
    for (const [text, top, size, bold] of [
      [title, y + u(10), 36, true],
      [footer, y + u(78), 27, false],
    ] as const) {
      const line = await renderText(
        text,
        column,
        u(bold ? 62 : 48),
        u(size),
        bold ? "#ffffff" : "#ffdc96",
        bold,
        false,
        "center",
      );
      if (line)
        overlay.push({
          input: line.buffer,
          top,
          left: Math.floor((width - line.width) / 2),
        });
    }
    if (footage) await writeFile(path.join(dir, "source.mp4"), footage);
    if (reference) {
      const top = name || logo ? u(90) : 0;
      const room = (title || footer ? y : height) - top;
      // Leave margin for the push-in. No crop, background removal or AI redraw.
      await sharp(reference, { limitInputPixels: 40000000 })
        .rotate()
        .resize(Math.floor(width * 0.95), Math.floor(room * 0.95), { fit: "inside" })
        .flatten({ background: "#111315" })
        .png()
        .toFile(path.join(dir, "original.png"));
    }
    await sharp({
      create: { width, height, channels: 4, background: "transparent" },
    })
      .composite(overlay)
      .png()
      .toFile(path.join(dir, "copy.png"));
    const inputs = basic
      ? ["-f", "lavfi", "-i", `color=c=0x111315:s=${width}x${height}:r=30:d=${s.duration}`]
      : ["-i", "source.mp4"];
    let picture = `[0:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,fps=30`;
    if (reference) {
      inputs.push("-i", "original.png");
      const top = name || logo ? u(90) : 0;
      const bottom = title || footer ? y : height;
      // The only information taken from generated images is a changing
      // low-frequency light field. Even logos hallucinated outside the source
      // rectangle cannot survive this reduction. Keep audio on input zero.
      const light = basic ? "[0:v]null" :
        `[0:v]fps=30,scale=4:4:flags=area,gblur=sigma=1,scale=${width}:${height}:flags=bilinear,eq=brightness=-0.12:saturation=0.7`;
      const inset = `0.009*(1-cos(PI*on/${s.duration * 30 - 1}))`;
      const camera = `perspective=eval=frame:interpolation=cubic:x0=W*${inset}:y0=H*${inset}:x1=W-W*${inset}:y1=H*${inset}:x2=W*${inset}:y2=H-H*${inset}:x3=W-W*${inset}:y3=H-H*${inset}`;
      picture = `${light}[light];[light][1:v]overlay=(W-w)/2:(${top + bottom}-h)/2:repeatlast=1,${camera}`;
    }
    const copyIndex = reference ? 2 : 1;
    await new Promise<void>((resolve, reject) => {
      if (!ffmpeg) return reject(Error("Encoder unavailable"));
      const child = spawn(
        ffmpeg,
        [
          "-nostdin",
          "-v",
          "error",
          "-protocol_whitelist",
          "file,pipe",
          ...inputs,
          "-i",
          "copy.png",
          "-filter_complex_threads",
          "2",
          "-filter_complex",
          `${picture},setsar=1[v];[v][${copyIndex}:v]overlay=repeatlast=1,format=yuv420p[out]`,
          "-map",
          "[out]",
          ...(s.audio
            ? ["-map", "0:a:0", "-c:a", "aac", "-b:a", "128k"]
            : ["-an"]),
          "-t",
          String(s.duration),
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "19",
          "-threads",
          "2",
          "-movflags",
          "+faststart",
          "ad.mp4",
        ],
        {
          cwd: dir,
          stdio: "ignore",
          timeout: 150000,
          env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV },
        },
      );
      child.on("error", reject);
      child.on("close", (code) =>
        code === 0 ? resolve() : reject(Error("Video processing failed")),
      );
    });
    return await readFile(path.join(dir, "ad.mp4"));
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}
