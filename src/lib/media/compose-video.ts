import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import ffmpeg from "ffmpeg-static";
import sharp, { type OverlayOptions } from "sharp";
import { adAccent, fitProductPhoto, isArabic, renderText, type AdLayout } from "./compose-still";

const WIDTH = 1080;
const HEIGHT = 1920;
const REEL_SIZE = `${WIDTH}:${HEIGHT}`;
const REEL_CANVAS = `${WIDTH}x${HEIGHT}`;
const LEFT = 88;
const RIGHT = WIDTH - 148;
const COPY_WIDTH = RIGHT - LEFT;

type VideoLayout = Omit<AdLayout, "photo"> & { footage: Buffer };

export async function composeVideoAd(input: VideoLayout): Promise<Buffer> {
  if (!ffmpeg) throw new Error("The video encoder is unavailable.");
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-ad-"));
  try {
    const isVideo = input.footage.toString("ascii", 4, 8) === "ftyp";
    const source = path.join(dir, isVideo ? "footage.mp4" : "photo.png");
    const headline = path.join(dir, "headline.png");
    const end = path.join(dir, "end.png");
    const output = path.join(dir, "ad.mp4");
    await Promise.all([
      isVideo ? writeFile(source, input.footage) : frameProductPhoto(input.footage, source),
      renderOverlay(input, "opening", headline, isVideo),
      renderOverlay(input, "closing", end, isVideo),
    ]);

    const scaling = `scale=${REEL_SIZE}:force_original_aspect_ratio=increase,crop=${REEL_SIZE}`;
    const motion = isVideo
      ? "fps=30"
      : `zoompan=z='min(zoom+0.0012,1.08)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=192:s=${REEL_CANVAS}:fps=30`;
    // setpts before tpad makes this ffmpeg build drop the cloned tail, so a seek past five seconds returns an empty frame.
    const timing = isVideo
      ? "trim=duration=5,setsar=1,tpad=stop_mode=clone:stop_duration=2.2"
      : "setpts=PTS-STARTPTS,setsar=1";
    const filter = [
      `[0:v]${scaling},${motion},${timing}[move]`,
      "[1:v]loop=loop=-1:size=1:start=0,setpts=N/(30*TB),format=rgba,fade=t=in:st=0.10:d=0.30:alpha=1,fade=t=out:st=2.55:d=0.35:alpha=1[headline]",
      "[2:v]loop=loop=-1:size=1:start=0,setpts=N/(30*TB),format=rgba,fade=t=in:st=4.45:d=0.45:alpha=1[end]",
      "[move][headline]overlay=shortest=1[opening]",
      "[opening][end]overlay=shortest=1,format=yuv420p[v]",
    ].join(";");
    await runFfmpeg(ffmpeg, [
      "-y", "-protocol_whitelist", "file,pipe", "-i", source,
      "-framerate", "30", "-i", headline,
      "-framerate", "30", "-i", end,
      "-filter_complex_threads", "2", "-filter_complex", filter, "-map", "[v]",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-threads", "2", "-pix_fmt", "yuv420p",
      "-movflags", "+faststart", output,
    ]);
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function frameProductPhoto(photo: Buffer, output: string) {
  const { data, info } = await fitProductPhoto(photo, 872, 900);
  await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: "#171411" } })
    .composite([{ input: data, left: Math.floor((WIDTH - info.width) / 2), top: 690 - Math.floor(info.height / 2) }])
    .png().toFile(output);
}

async function renderOverlay(input: VideoLayout, phase: "opening" | "closing", output: string, isVideo: boolean) {
  const closing = phase === "closing";
  const accent = adAccent(input.accentColor);
  const rtl = isArabic(input.headline || input.cta);
  const leading = (width: number, offset = 0) => rtl ? RIGHT - width - offset : LEFT + offset;
  const scrim = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
    <defs><linearGradient id="scrim" x2="0" y2="1">
      <stop offset="0" stop-color="#070b12" stop-opacity="${closing ? ".50" : "0"}"/>
      <stop offset=".42" stop-color="#070b12" stop-opacity="${closing ? ".17" : "0"}"/>
      <stop offset=".58" stop-color="#070b12" stop-opacity="${closing ? ".52" : ".10"}"/>
      <stop offset=".80" stop-color="#070b12" stop-opacity="${closing ? ".91" : ".84"}"/>
      <stop offset="1" stop-color="#070b12" stop-opacity=".94"/>
    </linearGradient></defs>
    ${isVideo ? `<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#scrim)"/>` : ""}
    <rect x="${leading(72)}" y="${closing ? 980 : 1208}" width="72" height="6" rx="3" fill="${accent}"/>
  </svg>`);
  const layers: OverlayOptions[] = [{ input: scrim, top: 0, left: 0 }];
  if (closing && input.logo) {
    const logo = await sharp(input.logo).resize(92, 92, { fit: "contain", background: "transparent" }).png().toBuffer();
    layers.push({ input: logo, top: isVideo ? 174 : 84, left: leading(92) });
  }
  const [name, headline, secondary] = await Promise.all([
    closing ? renderText(input.businessName, COPY_WIDTH - (input.logo ? 112 : 0), 58, 32, "#ffffff", true) : null,
    renderText(closing ? input.cta : input.headline, COPY_WIDTH, 170, closing ? 74 : 87, "#ffffff", closing, !closing),
    renderText(closing ? input.offer ?? "" : input.supportingCopy, COPY_WIDTH, 100, 36, "#eef2f6", false),
  ]);
  if (name) layers.push({ input: name.buffer, top: (isVideo ? 220 : 130) - Math.floor(name.height / 2), left: leading(name.width, input.logo ? 112 : 0) });
  const textTop = closing ? 1008 : 1250;
  if (headline) layers.push({ input: headline.buffer, top: textTop, left: leading(headline.width) });
  if (secondary) {
    const secondaryTop = closing ? 1340 : textTop + (headline?.height ?? 0) + 20;
    layers.push({ input: secondary.buffer, top: secondaryTop, left: leading(secondary.width) });
  }
  await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 4, background: "transparent" } })
    .composite(layers).png().toFile(output);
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
