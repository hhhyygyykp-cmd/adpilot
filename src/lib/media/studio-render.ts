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
  footage: Buffer,
  name: string,
  logo: Buffer | null,
) {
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
    const input = basic ? "frame.png" : "source.mp4";
    const top = name || logo ? u(90) : 0;
    const room = (title || footer ? y : height) - top;
    const photo = basic
      ? await sharp(footage, { limitInputPixels: 40000000 })
          .rotate()
          .resize(Math.floor(width * 0.9), Math.floor(room * 0.88), {
            fit: "contain",
            background: "#111315",
          })
          .png()
          .toBuffer({ resolveWithObject: true })
      : null;
    const image = photo
      ? await sharp({
          create: { width, height, channels: 3, background: "#111315" },
        })
          .composite([
            {
              input: photo.data,
              left: Math.floor((width - photo.info.width) / 2),
              top: top + Math.floor((room - photo.info.height) / 2),
            },
          ])
          .png()
          .toBuffer()
      : footage;
    await writeFile(path.join(dir, input), image);
    await sharp({
      create: { width, height, channels: 4, background: "transparent" },
    })
      .composite(overlay)
      .png()
      .toFile(path.join(dir, "copy.png"));
    const motion = basic
      ? `zoompan=z='1+0.05*on/${s.duration * 30}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${s.duration * 30}:s=${width}x${height}:fps=30`
      : `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,fps=30`;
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
          "-i",
          input,
          "-i",
          "copy.png",
          "-filter_complex_threads",
          "2",
          "-filter_complex",
          `[0:v]${motion},setsar=1[v];[v][1:v]overlay=repeatlast=1,format=yuv420p[out]`,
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
