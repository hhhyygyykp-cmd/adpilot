import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { existsSync } from "node:fs";
import type { AdLayout } from "./compose-still";

const REEL_SIZE = "1080:1920";
const REEL_CANVAS = "1080x1920";

const FONT = [
  "/usr/share/fonts/truetype/macos/Inter-Bold.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  "/Library/Fonts/Arial Bold.ttf",
  "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
].find((file) => existsSync(file));

export async function composeVideoAd(input: Omit<AdLayout, "photo"> & { footage: Buffer }): Promise<Buffer> {
  if (!FONT) throw new Error("The video could not be edited because no advertisement font is installed.");
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-ad-"));
  try {
    const source = path.join(dir, isMp4(input.footage) ? "footage.mp4" : "photo.jpg");
    const logo = path.join(dir, "logo.png");
    const output = path.join(dir, "ad.mp4");
    await writeFile(source, input.footage);
    if (input.logo) await writeFile(logo, input.logo);
    const middle = isMp4(input.footage)
      ? `[0:v]scale=${REEL_SIZE}:force_original_aspect_ratio=increase,crop=${REEL_SIZE},fps=30,trim=duration=5,setpts=PTS-STARTPTS[move]`
      : `[0:v]scale=${REEL_SIZE}:force_original_aspect_ratio=increase,crop=${REEL_SIZE},zoompan=z='min(zoom+0.0012,1.08)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=150:s=${REEL_CANVAS}:fps=30,trim=duration=5,setpts=PTS-STARTPTS[move]`;
    const logoChain = input.logo
      ? `[1:v]scale=140:-1[lg];[move][lg]overlay=48:48[placed]`
      : "";
    const placed = input.logo ? "placed" : "move";
    const files = { headline: input.headline, support: input.supportingCopy, offer: input.offer || "", cta: input.cta, name: input.businessName };
    await Promise.all(Object.entries(files).map(([key, value]) => writeFile(path.join(dir, `${key}.txt`), value.replace(/[\u0000-\u001f\u007f]/g, " "))));
    const headline = escapeFontPath(path.join(dir, "headline.txt"));
    const support = escapeFontPath(path.join(dir, "support.txt"));
    const offer = input.offer ? escapeFontPath(path.join(dir, "offer.txt")) : "";
    const cta = escapeFontPath(path.join(dir, "cta.txt"));
    const name = escapeFontPath(path.join(dir, "name.txt"));
    const font = escapeFontPath(FONT);
    const accent = /^#[0-9a-f]{6}$/i.test(input.accentColor ?? "") ? `0x${input.accentColor!.slice(1)}` : "0xe6c27a";
    const size = (value: string, preferred: number) => Math.max(12, Math.min(preferred, Math.floor(900 / Math.max(1, [...value].length * 0.65))));
    const filter = [
      middle,
      logoChain,
      `color=c=0x120e0b:s=${REEL_CANVAS}:d=1.4,format=yuv420p[intro]`,
      `[intro]${draw(font, name, size(input.businessName, 42), "(w-text_w)/2", "h*0.38", "white")}[i1]`,
      `[i1]${draw(font, headline, size(input.headline, 64), "(w-text_w)/2", "h*0.48", "white")}[i2]`,
      `[${placed}]drawbox=y=ih-460:w=iw:h=460:color=black@0.55:t=fill[panel]`,
      offer ? `[panel]${draw(font, offer, size(input.offer || "", 32), "64", "h-390", accent)}[p1]` : "",
      `[${offer ? "p1" : "panel"}]${draw(font, headline, size(input.headline, 52), "64", "h-300", "white")}[p2]`,
      `[p2]${draw(font, support, size(input.supportingCopy, 28), "64", "h-220", "0xf3ead7")}[p3]`,
      `[p3]drawbox=x=64:y=ih-160:w=iw-128:h=96:color=${accent}:t=fill[p4]`,
      `[p4]${draw(font, cta, size(input.cta, 34), "(w-text_w)/2", "h-98", "0x1a140c")}[mid]`,
      `color=c=0x120e0b:s=${REEL_CANVAS}:d=1.8,format=yuv420p[end0]`,
      `[end0]${draw(font, name, size(input.businessName, 36), "(w-text_w)/2", "h*0.38", accent)}[e1]`,
      `[e1]${draw(font, cta, size(input.cta, 58), "(w-text_w)/2", "h*0.50", "white")}[end]`,
      `[i2][mid][end]concat=n=3:v=1:a=0[v]`,
    ]
      .filter(Boolean)
      .join(";");
    const args = ["-y", "-i", source];
    if (input.logo) args.push("-i", logo);
    args.push(
      "-filter_complex",
      filter,
      "-map",
      "[v]",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      output,
    );
    await runFfmpeg(args);
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function draw(font: string, text: string, size: number, x: string, y: string, color: string): string {
  return `drawtext=fontfile='${font}':textfile='${text}':expansion=none:fontsize=${size}:fontcolor=${color}:x=${x}:y=${y}`;
}

function escapeFontPath(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

const DRAWTEXT_SAFE = /[^\p{L}\p{N}\s.!?\-&/+#@%]/gu;

export function sanitizeDrawtext(value: string): string {
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(DRAWTEXT_SAFE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'").replace(/%/g, "\\%");
}

function isMp4(buffer: Buffer): boolean {
  return buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp";
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let error = "";
    child.stderr.on("data", (chunk) => {
      error = `${error}${chunk.toString()}`.slice(-2000);
    });
    child.on("error", () => reject(new Error("The video could not be edited into an advertisement on this computer.")));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`The video could not be edited into an advertisement on this computer. ${error.trim().slice(-280)}`));
    });
  });
}
