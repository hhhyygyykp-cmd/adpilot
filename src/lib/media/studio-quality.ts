import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import ffmpeg from "ffmpeg-static";
import { frameStats, visualDrift, visualSignature } from "../creative/visual-check";
import { pcm } from "./studio-voice";
import type { VideoSpec } from "./video-options";
import type { ShotPlan } from "./shot-plan";

// Decode the final mux, not the input. These checks catch timeline/encoding
// failures. Color and motion outliers need the owner's review, not a re-purchase.
async function sample(bytes: Buffer, expected: number) {
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-check-"));
  try {
    await writeFile(path.join(dir, "clip.mp4"), bytes);
    const pixels = await new Promise<Buffer>((resolve, reject) => {
      if (!ffmpeg) return reject(Error("Encoder unavailable"));
      const proc = spawn(
        ffmpeg,
        [
          "-nostdin",
          "-loglevel",
          "error",
          "-xerror",
          "-protocol_whitelist",
          "file,pipe",
          "-threads",
          "1",
          "-f",
          "mov",
          "-i",
          "clip.mp4",
          "-an",
          "-vf",
          "fps=4,scale=40:40:flags=area",
          "-frames:v",
          String(expected + 2),
          "-f",
          "rawvideo",
          "-pix_fmt",
          "rgb24",
          "pipe:1",
        ],
        {
          cwd: dir,
          timeout: 25000,
          env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV },
          stdio: ["pipe", "pipe", "ignore"],
        },
      );
      const parts: Buffer[] = [];
      proc.stdout.on("data", (p) => parts.push(p));
      proc.on("error", reject);
      proc.stdin.on("error", () => {});
      proc.on("close", (code) =>
        code === 0
          ? resolve(Buffer.concat(parts))
          : reject(Error("Invalid video")),
      );
      proc.stdin.end();
    });
    return pixels;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
// Only fill symmetric, near-black bars present throughout the whole clip.
// Never zoom through a product edge or crop to an estimated aspect ratio.
export function matteRows(data:Buffer) {
  const size=40*40*3;
  if(data.length<size*8 || data.length%size)return 0;
  function edge(bottom:boolean){
    for(let y=0;y<7;y++) {
      const line=(bottom ? 39-y:y)*40*3;
      let brightest=0;
      for(let i=line;i<data.length;i+=size)
        for(let j=i;j<i+120;j++)brightest=Math.max(brightest,data[j]);
      if(brightest>6)return brightest>32?y:0;
    }
    return 0;
  }
  const top=edge(false),bottom=edge(true);
  return top===bottom && top>=2 ? top:0;
}

export async function busyBands(bytes: Buffer, cuts: number[]) {
  return (await footageLayout(bytes,cuts)).bands;
}

export async function footageLayout(bytes: Buffer, cuts: number[]) {
  const data = await sample(bytes, Math.ceil(cuts[cuts.length - 1] * 4)).catch(
    () => Buffer.alloc(0),
  );
  const bands=cuts.slice(1).map((until, index) => {
    const start = cuts[index],
      size = 40 * 40 * 3;
    const offset =
      Math.min(
        Math.floor(data.length / size) - 1,
        Math.floor((start + until) * 2),
      ) * size;
    function detail(y: number) {
      if (offset < 0) return 0;
      let sum = 0;
      for (let j = y; j < y + 6; j++)
        for (let x = 6; x < 34; x++) {
          const k = offset + (j * 40 + x) * 3;
          sum += Math.max(
            ...[0, 1, 2].map(
              (c) =>
                Math.abs(data[k + c] - data[k + c + 3]) +
                Math.abs(data[k + c] - data[k + c + 120]),
            ),
          );
        }
      return sum / 168;
    }
    return { top: detail(3), bottom: detail(30) };
  });
  return {bands,matte:matteRows(data),blend:blendTime(data)};
}
// A sustained whole-frame blend can show the product at two different positions.
// Flag it for review, never infer object count or automatically buy a retake.
// Same 4 Hz 40x40 RGB samples as the final motion check. Ignore outer titles.
export function blendTime(pixels: Buffer) {
  const size = 40*40*3;
  let prior = false;
  for (let frame=2;frame+2<pixels.length/size;frame++) {
    let edges=0, center=0, edgeMix=0, centerMix=0;
    for (let y=4;y<36;y++) for (let x=3;x<37;x++) {
      const offset=frame*size+(y*40+x)*3;
      const mean = (i:number)=>(pixels[i]+pixels[i+1]+pixels[i+2])/3;
      const a=mean(offset-2*size), b=mean(offset+2*size);
      if (Math.abs(b-a)<=30) continue;
      const fraction=(mean(offset)-a)/(b-a);
      const blended=Number(fraction>.12 && fraction<.88);
      if (x>=12 && x<28 && y>=9 && y<31) {
        center++;
        centerMix+=blended;
      } else {
        edges++;
        edgeMix+=blended;
      }
    }
    // Uniform fades and flashes change both regions at the same rate.
    const candidate=edges>=300 && center>=130 && edgeMix>edges*.72 && centerMix>center*.4 &&
      edgeMix/edges-centerMix/center>.08;
    if (candidate && prior) return frame/4;
    prior=candidate;
  }
  return undefined;
}

export async function inspectEdit(bytes: Buffer, s: VideoSpec, approved?: ShotPlan) {
  const plan = approved ?? {
    cuts: [0, .25, .5, .75, 1].map(fraction => fraction * s.duration),
    referenceColors: [], identity: undefined
  };
  const size = 40 * 40 * 3,
    expected = s.duration * 4;
  const pixels = await sample(bytes, expected);
  if (Math.abs(pixels.length / size - expected) > 1)
    throw Error("Invalid video duration");
  const beats = Array.from({length:4},()=>({frames:0,drift:0,empty:0,still:0}));
  let still = 0,
    blank = 0,
    seen = 0,
    match = 0;
  for (let offset = 0; offset < pixels.length; offset += size) {
    let delta = 0,
      light = 0;
    for (let y = 9; y < 31; y++)
      for (let x = 6; x < 34; x++) {
        const k = offset + (40 * y + x) * 3,
          r = pixels[k],
          g = pixels[k + 1],
          b = pixels[k + 2];
        light += r + g + b;
        if (offset)
          for (let i = 0; i < 3; i++)
            delta += Math.abs(pixels[k + i] - pixels[k - size + i]);
        if (offset / size < plan.cuts[3] * 4 && plan.referenceColors.length) {
          seen++;
          if (
            plan.referenceColors.some(
              ([a, c, d]) =>
                (a - r) ** 2 + (c - g) ** 2 + (d - b) ** 2 < 70 ** 2,
            )
          )
            match++;
        }
      }
    const time = offset / size / 4;
    const index = plan.cuts.slice(1).findIndex(cut=>time<cut);
    if (index>=0 && time>=plan.cuts[index]+.12 && time<plan.cuts[index+1]-.12) {
      const beat = beats[index], frame=pixels.subarray(offset,offset+size);
      beat.frames++;
      const stats=frameStats(frame,40);
      if (stats.contrast<4 && stats.detail<.005) beat.empty++;
      if (offset && delta < 22*28*3*.9) beat.still++;
      if (index<3 && plan.identity && s.tier!=="basic" && !s.lockProduct &&
          visualDrift(plan.identity,visualSignature(frame,40))) beat.drift++;
    }
    if (light < 22 * 28 * 3 * 4) blank++;
    if (offset && delta < 22 * 28 * 3 * 0.9) still++;
  }
  if (s.soundtrack || s.recorded || s.audio) {
    const track = await pcm(bytes, s.duration, "mov");
    if (
      track.length < 48000 * (s.duration - 0.18) ||
      !track.some((_, i) => i % 2 === 0 && Math.abs(track.readInt16LE(i)) > 64)
    )
      throw Error("Missing sound");
  }
  if (blank > expected * 0.25) return "dark";
  for (const [i,beat] of beats.entries()) {
    if (beat.frames<2) continue;
    if (beat.empty>=beat.frames*.75) return "empty-"+(i+1);
    if (beat.drift>=beat.frames*.8) return "identity-"+(i+1);
    if (s.tier!=="basic" && !s.lockProduct && i<3 && beat.still===beat.frames) return "motion-"+(i+1);
  }
  if (approved?.aiDirected && !s.lockProduct) {
    const blend=blendTime(pixels);
    if (blend!==undefined) return "blend-"+blend.toFixed(2);
  }
  if (still > expected * 0.52) return "motion";
  if (seen > 0 && match / seen < 0.015) return "color";
  return "";
}
