import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import ffmpeg from "ffmpeg-static";

// Never give the decoder a client-supplied path, protocol or playlist.
export async function pcm(
  input: Buffer,
  seconds: number,
  format: "mov" | "mp3" | "wav",
) {
  // Mobile M4A and non-faststart MP4 often store the index at the end.
  const tmp = await mkdtemp(path.join(tmpdir(), "studio-sound-"));
  try {
    await writeFile(path.join(tmp, "input"), input);
    return await new Promise<Buffer>((resolve, reject) => {
      if (!ffmpeg) return reject(Error("Encoder unavailable"));
      const child = spawn(
        ffmpeg,
        [
          "-nostdin",
          "-v",
          "error",
          "-xerror",
          "-protocol_whitelist",
          "file,pipe",
          "-threads",
          "1",
          "-f",
          format,
          "-i",
          "input",
          "-map",
          "0:a:0",
          "-vn",
          "-t",
          String(seconds + 0.3),
          "-ac",
          "1",
          "-ar",
          "24000",
          "-f",
          "s16le",
          "pipe:1",
        ],
        {
          cwd: tmp,
          timeout: 12000,
          stdio: ["ignore", "pipe", "ignore"],
          env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV },
        },
      );
      const parts: Buffer[] = [];
      child.stdout.on("data", (part) => parts.push(part));

      child.on("error", reject);
      child.on("close", (code) => {
        const bytes = Buffer.concat(parts);
        if (
          code !== 0 ||
          bytes.length < 9600 ||
          bytes.length > 48000 * (seconds + 0.12)
        )
          return reject(Error("Invalid audio duration"));
        resolve(bytes.subarray(0, seconds * 48000));
      });
    });
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export async function decodeVoice(value: unknown, seconds: number) {
  if (typeof value !== "string" || value.length > 2796204)
    throw Error("Invalid recording");
  const input = Buffer.from(value, "base64");
  if (
    !input.length ||
    input.length > 2097152 ||
    input.toString("base64") !== value
  )
    throw Error("Invalid recording");
  const type =
    input.toString("latin1", 4, 8) === "ftyp"
      ? "mov"
      : input.toString("latin1", 0, 4) === "RIFF"
        ? "wav"
        : "mp3";
  const voice = await pcm(input, seconds, type);
  if (!voice.some((_, i) => !(i % 2) && Math.abs(voice.readInt16LE(i)) > 64))
    throw Error("Silent recording");
  return voice;
}

// Fit phrase boundaries to quiet points in the recording. This does not
// transcribe private recordings or send them to the generation provider.
export function captionCues(script: string, audio: Buffer, seconds: number) {
  const words = script.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const levels: number[] = [];
  for (let i = 0; i < audio.length; i += 2400) {
    let power = 0;
    for (let k = i; k + 1 < Math.min(i + 2400, audio.length); k += 2)
      power += audio.readInt16LE(k) ** 2;
    levels.push(Math.sqrt(power / 1200));
  }
  const floor = Math.max(30, Math.max(...levels) * 0.09);
  const start = Math.max(0, levels.findIndex((n) => n > floor) / 20 - 0.1);
  const tail = [...levels].reverse().findIndex((n) => n > floor);
  const end = Math.min(
    seconds,
    Math.max(start + 0.5, (levels.length - Math.max(0, tail)) / 20 + 0.12),
  );
  const count = Math.min(
    Math.ceil(words.length / 4),
    Math.max(1, Math.floor((end - start) / 0.85)),
    6,
  );
  const cues = [];
  let from = start;
  for (let i = 0; i < count; i++) {
    let to = end;
    if (i < count - 1) {
      const target = start + ((end - start) * (i + 1)) / count;
      to = target;
      let best = Infinity;
      levels.forEach((n, j) => {
        const distance = Math.abs(j / 20 - target);
        if (distance < 0.19 && n + distance * floor < best) {
          best = n + distance * floor;
          to = j / 20;
        }
      });
    }
    const text = words
      .slice(
        Math.round((words.length * i) / count),
        Math.round((words.length * (i + 1)) / count),
      )
      .join(" ");
    cues.push({ text, from, to });
    from = to;
  }
  return cues;
}
