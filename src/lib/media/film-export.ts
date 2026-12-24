import { verifyAction } from "./film-source";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, stat, open, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import ffmpeg from "ffmpeg-static";
import { scoreFilm } from "./film-audio";
import { painter } from "./film-paint";
import { assertApproved, type FilmJob, type Timeline } from "./film-plan";
import { W, H, type Sprite } from "./film-art";

function decode(dir: string, args: string[], limit: number) {
  if (!ffmpeg) throw Error("FFmpeg unavailable");
  const r = spawnSync(
    ffmpeg,
    [
      "-v",
      "error",
      "-xerror",
      "-protocol_whitelist",
      "file,pipe",
      ...args,
      "pipe:1",
    ],
    { cwd: dir, maxBuffer: limit, timeout: 60000 },
  );
  if (r.status !== 0) throw Error("Film decode failed");
  return r.stdout;
}
export function inspectFilm(pixels: Buffer, t: Timeline) {
  const size = 96 * 170;
  if (pixels.length !== size * 240) throw Error("Incomplete output");
  const findings: string[] = [];
  // Estimate displacement of the product region in the *decoded* export.
  // Low texture / compression can make direction uncertain: flag, never certify.
  for (const [i, s] of t.scenes.entries()) {
    if (s.layer !== "hero" || !["glide", "track", "rise"].includes(s.move))
      continue;
    if (
      t.scenes[i - 1]?.move === s.move &&
      t.scenes[i - 1]?.source === s.source
    )
      continue;
    let j = i;
    while (
      t.scenes[j + 1]?.layer === "hero" &&
      t.scenes[j + 1].source === s.source &&
      t.scenes[j + 1].move === s.move
    )
      j++;
    const last = t.scenes[j].to - 1;
    const start = s.from + Math.min(Math.floor((last - s.from) / 4), 12);
    const step = s.move === "rise" ? -96 : s.move === "track" ? -1 : 1;
    function mismatch(shift: number) {
      let error = 0;
      for (let y = 58; y < 117; y++)
        for (let x = 30; x < 66; x++) {
          const u = y * 96 + x + start * size,
            v = y * 96 + x + last * size + shift * step;
          error +=
            Math.abs(
              pixels[u + 1] - pixels[u - 1] - (pixels[v + 1] - pixels[v - 1]),
            ) +
            Math.abs(
              pixels[u + 96] -
                pixels[u - 96] -
                (pixels[v + 96] - pixels[v - 96]),
            );
        }
      return error;
    }
    const scores = Array.from({ length: 21 }, (_, n) => mismatch(n - 10));
    if (
      Math.min(...scores.slice(11)) >=
      0.95 * Math.min(...scores.slice(0, 11))
    )
      findings.push(
        `Scene ${i + 1}: verify intended ${s.move} on product after encoding.`,
      );
  }
  let still = 0,
    dark = 0,
    bars = 0;
  for (let frame = 0; frame < 240; frame++) {
    let sum = 0,
      diff = 0,
      top = 0,
      bottom = 0,
      left = 0,
      right = 0;
    for (let n = 0; n < size; n++) {
      const k = frame * size + n,
        v = pixels[k];
      sum += v;
      if (frame) diff += Math.abs(v - pixels[k - size]);
      if (n < 96 * 5) top += v;
      if (n >= size - 96 * 5) bottom += v;
      if (n % 96 < 3) left += v;
      if (n % 96 > 92) right += v;
    }
    dark = sum / size < 4 ? dark + 1 : 0;
    bars =
      Math.min(top, bottom) < 480 * 2 || Math.min(left, right) < 510 * 2
        ? bars + 1
        : 0;
    still = frame && diff / size < 0.14 ? still + 1 : 0;
    if (dark >= 6 || bars >= 12) throw Error("Dark or padded span at " + frame);
    if (
      still === 21 &&
      t.scenes.some(
        (s) =>
          s.from <= frame &&
          frame < s.to &&
          s.move !== "steady" &&
          s.layer !== "close" &&
          s.layer !== "art",
      )
    )
      findings.push("Confirm motion around frame " + frame);
  }
  return findings;
}
// A prototype never publishes or produces a worker-ready status. Technical
// failures reject. Human clearance is required even when screening is clean.
export async function exportFilm(job: FilmJob) {
  assertApproved(job);
  if (!ffmpeg) throw Error("Encoder unavailable");
  const t = job.timeline;
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-motion-"));
  const sound = Boolean(job.narration || t.brief.effects || (t.brief.music && t.strategy?.score !== "none"));
  try {
    const { paint, results, flags } = await painter(t, job.assets);
    const frames = new Map<number, { file: string; offset: number }>();
    for (const s of t.scenes) {
      if (s.layer !== "take") continue;
      const a = job.assets.find((a) => a.id === s.source)!;
      await writeFile(path.join(dir, "source.mp4"), a.bytes);
      const file = "take-" + s.from + ".raw";
      // One approved vertical plate at a time. Reject incompatible framing instead of cropping a face or mark.
      const trim =
        "fps=30,trim=start_frame=" +
        s.inFrame +
        ":end_frame=" +
        (s.inFrame + s.to - s.from);
      const result = spawnSync(
        ffmpeg,
        [
          "-v",
          "error",
          "-xerror",
          "-nostdin",
          "-protocol_whitelist",
          "file,pipe",
          "-f",
          "mov",
          "-i",
          "source.mp4",
          "-an",
          "-vf",
          trim +
            ",scale='if(lt(abs(dar-9/16),0.002),1080,2)':1920:flags=lanczos",
          "-pix_fmt",
          "rgba",
          "-f",
          "rawvideo",
          file,
        ],
        { cwd: dir, timeout: 60000 },
      );
      if (result.status !== 0) throw Error("Failed to prepare approved take");
      if (
        (await stat(path.join(dir, file))).size !==
        (s.to - s.from) * W * H * 4
      )
        throw Error("Check plate duration and vertical framing");
      for (let f = s.from; f < s.to; f++)
        frames.set(f, { file, offset: (f - s.from) * W * H * 4 });
    }
    if(sound){
      const score=scoreFilm(t)
      if(job.narration){
        const voice=job.narration
        for(let i=0;i<score.length/4 && (i>>1)*2+1<voice.length;i++){
          for(const channel of [0,2]){
            const at=4*i+channel
            score.writeInt16LE(Math.round(voice.readInt16LE((i>>1)*2)*.77+score.readInt16LE(at)*.21),at)
          }
        }
      }
      await writeFile(path.join(dir,"score.raw"),score)
    }
    const proc = spawn(
      ffmpeg,
      [
        "-loglevel",
        "error",
        "-nostdin",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        "1080x1920",
        "-r",
        "30",
        "-i",
        "pipe:0",
        ...(sound
          ? [
              "-f",
              "s16le",
              "-ar",
              "48000",
              "-ac",
              "2",
              "-i",
              "score.raw",
              "-c:a",
              "aac",
              "-b:a",
              "192k",
            ]
          : ["-an"]),
        "-c:v",
        "libx264",
        "-threads",
        "4",
        "-preset",
        "veryfast",
        "-crf",
        "16",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "film.mp4",
      ],
      { cwd: dir, timeout: 300000, stdio: ["pipe", "ignore", "pipe"] },
    );
    let error = "";
    proc.stderr.on("data", (chunk) => {
      error += String(chunk).slice(0, 500);
    });
    proc.stdin.on("error", () => {});
    const done = once(proc, "close").catch(() => [-1]);
    try {
      for (let f = 0; f < t.frames; f++) {
        const range = frames.get(f);
        let take: Sprite | undefined;
        if (range) {
          const data = Buffer.allocUnsafe(W * H * 4);
          const input = await open(path.join(dir, range.file), "r");
          try {
            const { bytesRead } = await input.read(
              data,
              0,
              data.length,
              range.offset,
            );
            if (bytesRead !== data.length)
              throw Error("Check plate duration and vertical framing");
            take = { width: W, height: H, data };
          } finally {
            await input.close();
          }
        }
        const d = await paint(f, take);
        frames.delete(f);
        if (proc.stdin.destroyed) throw Error("Encoder stopped " + error);
        await new Promise<void>((resolve, reject) =>
          proc.stdin.write(d.data, (e) => (e ? reject(e) : resolve())),
        );
      }
      proc.stdin.end();
      if ((await done)[0] !== 0) throw Error("Encoder failed " + error);
    } finally {
      if (proc.exitCode === null) proc.kill();
      await done;
    }
    const pixels = decode(
      dir,
      [
        "-i",
        "film.mp4",
        "-an",
        "-vf",
        "scale=96:170:flags=area",
        "-pix_fmt",
        "gray",
        "-f",
        "rawvideo",
      ],
      5e6,
    );
    const findings = [...inspectFilm(pixels, t), ...flags];
    const actionChecks = t.scenes
      .filter((s) => s.layer === "take")
      .map((s) =>
        verifyAction(job.assets.find((a) => a.id === s.source)!, s, pixels),
      );
    let peak = 0;
    if (sound) {
      const audio = decode(dir, ["-i", "film.mp4", "-vn", "-f", "s16le"], 2e6);
      if (audio.length < 48000 * 4 * 7.95) throw Error("Audio is short");
      for (let i = 0; i < audio.length; i += 2)
        peak = Math.max(peak, Math.abs(audio.readInt16LE(i)));
      if (peak < 256 || peak >= 32767) throw Error("Silent or clipped audio");
    }
    const designs = await Promise.all(
      [...results.entries()]
        .filter(([i]) => t.scenes.some((s) => s.uses.includes(i)))
        .map(async ([i, d]) => ({
          i,
          png: await sharp(d.data, {
            raw: { width: W, height: H, channels: 4 },
          })
            .png()
            .toBuffer(),
        })),
    );
    return {
      mp4: await readFile(path.join(dir, "film.mp4")),
      designs,
      review: {
        status: "needs-visual-review" as const,
        frames: pixels.length / (96 * 170),
        peak,
        findings,
        actionChecks,
      },
    };
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}
