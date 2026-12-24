import { spawn } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import ffmpeg from "ffmpeg-static";
import { renderText, isArabic } from "./compose-still";
import type { ShotPlan } from "./shot-plan";
import { studioEdit } from "./studio-edit";
import { dimensions, type VideoSpec } from "./video-options";

import {exportFilm} from "./film-export";
import type {FilmJob} from "./film-plan";

export function renderStudio(job:FilmJob):ReturnType<typeof exportFilm>;
export function renderStudio(...args:Parameters<typeof renderExistingStudio>):Promise<Buffer>;
export function renderStudio(...args:[FilmJob]|Parameters<typeof renderExistingStudio>):Promise<Buffer>|ReturnType<typeof exportFilm>{
 if(args.length===1){
   if(args[0].format!=="film-v1")throw Error("Unknown film version");
   return exportFilm(args[0]);
 }
 return renderExistingStudio(...args);
}
async function renderExistingStudio(
  s: VideoSpec,
  footage: Buffer | null,
  name: string,
  logo: Buffer | null,
  reference: Buffer | null,
  precomposed: boolean,
  voice?: Buffer,
  plan?: ShotPlan, extras: Buffer[] = [], takes: Buffer[] = [],
  reportBlend?: (seconds:number)=>void,
) {
  if (s.tier === "basic" && !s.baseTake && !reference)
    throw Error("Original product image unavailable");
  if ((s.tier !== "basic" || s.baseTake) && !footage) throw Error("Missing footage");
  // Finished ads already carry the advertiser's identity. Do not stamp them again.
  if (precomposed) {
    name = "";
    logo = null;
  }
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-video-"));
  try {
    // Preserve output semantics for jobs queued before styles were introduced.
    async function legacyEdit() {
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
      if (name || logo) {
        await panel(0, u(90));
        if (logo)
          overlay.push({
            input: await sharp(logo)
              .rotate()
              .resize(u(66), u(66), {
                fit: "contain",
                background: "transparent",
              })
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
      if (!basic && footage)
        await writeFile(path.join(dir, "source.mp4"), footage);
      if (basic && reference) {
        const top = name || logo ? u(90) : 0;
        const room = (title || footer ? y : height) - top;
        // Leave margin for the push-in. No crop, background removal or AI redraw.
        await sharp(reference, { limitInputPixels: 40000000 })
          .rotate()
          .resize(Math.floor(width * 0.95), Math.floor(room * 0.95), {
            fit: "inside",
          })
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
        ? [
            "-f",
            "lavfi",
            "-i",
            `color=c=0x111315:s=${width}x${height}:r=30:d=${s.duration}`,
          ]
        : ["-i", "source.mp4"];
      let picture = `[0:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,fps=30`;
      if (basic && reference) {
        inputs.push("-i", "original.png");
        const top = name || logo ? u(90) : 0;
        const bottom = title || footer ? y : height;
        // Only the free still animation uses a reference as a foreground layer.
        // Paid footage must retain the provider's full spatial and temporal detail.
        const inset = `0.009*(1-cos(PI*on/${s.duration * 30 - 1}))`;
        const camera = `perspective=eval=frame:interpolation=cubic:x0=W*${inset}:y0=H*${inset}:x1=W-W*${inset}:y1=H*${inset}:x2=W*${inset}:y2=H-H*${inset}:x3=W-W*${inset}:y3=H-H*${inset}`;
        picture = `[0:v][1:v]overlay=(W-w)/2:(${top + bottom}-h)/2:repeatlast=1,${camera}`;
      }
      const copyIndex = basic ? 2 : 1;
      return {
        inputs: [...inputs, "-i", "copy.png"],
        filter: `${picture},setsar=1[v];[v][${copyIndex}:v]overlay=repeatlast=1,format=yuv420p[out]`,
        audio: s.audio ? "0:a:0" : "",
      };
    }
    const edit = s.style
      ? await studioEdit(
          s,
          dir,
          footage,
          name,
          logo,
          reference,
          precomposed,
          voice,plan,extras,takes,reportBlend,
        )
      : await legacyEdit();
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
          ...edit.inputs,
          "-filter_complex_threads",
          "2",
          "-filter_complex",
          edit.filter,
          "-map",
          "[out]",
          ...(edit.audio
            ? ["-map", edit.audio, "-c:a", "aac", "-b:a", "128k"]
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
