import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import ffmpeg from "ffmpeg-static";
import sharp, { type OverlayOptions } from "sharp";
import { renderText, type AdLayout } from "./compose-still";

const WIDTH = 1080;
const HEIGHT = 1920;
const REEL_SIZE = `${WIDTH}:${HEIGHT}`;
const REEL_CANVAS = `${WIDTH}x${HEIGHT}`;

type VideoLayout = Omit<AdLayout, "photo"> & { footage: Buffer };

export async function composeVideoAd(input: VideoLayout): Promise<Buffer> {
  if (!ffmpeg) throw new Error("The video encoder is unavailable.");
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-ad-"));
  try {
    const isVideo = input.footage.toString("ascii", 4, 8) === "ftyp";
    const source = path.join(dir, isVideo ? "footage.mp4" : "photo.jpg");
    const intro = path.join(dir, "intro.png");
    const overlay = path.join(dir, "overlay.png");
    const outro = path.join(dir, "outro.png");
    const output = path.join(dir, "ad.mp4");
    const accent = /^#[0-9a-f]{6}$/i.test(input.accentColor ?? "") ? input.accentColor! : "#e6c27a";
    await Promise.all([
      writeFile(source, input.footage),
      renderCard(input.businessName, input.headline, "#ffffff", 64, intro),
      renderOverlay(input, accent, overlay),
      renderCard(input.businessName, input.cta, accent, 58, outro),
    ]);

    const scaling = `scale=${REEL_SIZE}:force_original_aspect_ratio=increase,crop=${REEL_SIZE}`;
    const motion = isVideo
      ? "fps=30"
      : `zoompan=z='min(zoom+0.0012,1.08)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=150:s=${REEL_CANVAS}:fps=30`;
    const filter = [
      `[0:v]${scaling},${motion},trim=duration=5,setpts=PTS-STARTPTS,setsar=1[move]`,
      "[move][2:v]overlay=0:0:repeatlast=1,format=yuv420p[mid]",
      "[1:v]trim=duration=1.4,setpts=PTS-STARTPTS,setsar=1,format=yuv420p[start]",
      "[3:v]trim=duration=1.8,setpts=PTS-STARTPTS,setsar=1,format=yuv420p[end]",
      "[start][mid][end]concat=n=3:v=1:a=0[v]",
    ].join(";");
    await runFfmpeg(ffmpeg, [
      "-y", "-protocol_whitelist", "file,pipe", "-i", source,
      "-loop", "1", "-framerate", "30", "-i", intro,
      "-i", overlay,
      "-loop", "1", "-framerate", "30", "-i", outro,
      "-filter_complex_threads", "2", "-filter_complex", filter, "-map", "[v]",
      "-c:v", "libx264", "-preset", "veryfast", "-threads", "2", "-pix_fmt", "yuv420p",
      "-movflags", "+faststart", output,
    ]);
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function renderCard(name: string, heading: string, nameColor: string, size: number, output: string) {
  const layers: OverlayOptions[] = [];
  await addText(layers, name, 730, 940, 90, 42, nameColor);
  await addText(layers, heading, 910, 940, 230, size, "#ffffff");
  await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: "#120e0b" } })
    .composite(layers).png().toFile(output);
}

async function renderOverlay(input: VideoLayout, accent: string, output: string) {
  const transparent = { r: 0, g: 0, b: 0, alpha: 0 };
  const panel = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><rect x="0" y="1460" width="${WIDTH}" height="460" fill="#000000" fill-opacity=".58"/><rect x="64" y="1760" width="952" height="96" rx="16" fill="${accent}"/></svg>`);
  const layers: OverlayOptions[] = [{ input: panel, top: 0, left: 0 }];
  if (input.logo) {
    const logo = await sharp(input.logo).resize(140, 140, { fit: "contain", background: transparent }).png().toBuffer();
    layers.push({ input: logo, top: 48, left: 48 });
  }
  await addText(layers, input.offer ?? "", 1505, 952, 70, 32, accent, 64);
  await addText(layers, input.headline, 1585, 952, 92, 52, "#ffffff", 64);
  await addText(layers, input.supportingCopy, 1686, 952, 62, 28, "#f3ead7", 64);
  await addText(layers, input.cta, 1784, 850, 52, 34, "#1a140c");
  await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 4, background: transparent } })
    .composite(layers).png().toFile(output);
}

async function addText(
  layers: OverlayOptions[], text: string, top: number, width: number, height: number, size: number, color: string, left?: number,
) {
  const layer = await renderText(text, width, height, size, color, true);
  if (layer) layers.push({ input: layer.buffer, top, left: left ?? Math.floor((WIDTH - layer.width) / 2) });
}

function runFfmpeg(binary: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ["ignore", "ignore", "pipe"] });
    let error = "";
    child.stderr.on("data", (chunk) => {
      error = `${error}${chunk.toString()}`.slice(-2000);
    });
    child.on("error", () => reject(new Error("The video encoder could not start.")));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`The video edit failed. ${error.trim().slice(-240)}`));
    });
  });
}
