import ffmpeg from "ffmpeg-static";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import type { Asset, Brief, Scene } from "./film-plan";

// Every video index in the contract is measured after fps=30. Do not use container metadata.
export const thumbSize = 96 * 170;
function decode(a: Asset, filter: string, gray = false) {
  if (!ffmpeg || !a.bytes.length || a.bytes.length > 128 * 1024 * 1024)
    throw Error("Invalid film asset or decoder");
  const dir = mkdtempSync(path.join(tmpdir(), "adpilot-evidence-"));
  try {
    const movie = a.kind === "footage";
    writeFileSync(path.join(dir, "source"), a.bytes, { mode: 0o600 });
    const res = spawnSync(
      ffmpeg,
      [
        "-nostdin",
        "-v",
        "error",
        "-xerror",
        "-protocol_whitelist",
        "file",
        "-threads",
        "2",
        "-f",
        movie ? "mov" : "image2pipe",
        "-i",
        "source",
        "-map",
        "0:v:0",
        "-an",
        "-map_metadata",
        "-1",
        "-vf",
        filter,
        "-fps_mode",
        "passthrough",
        "-frames:v",
        gray ? "1801" : "1",
        ...(gray
          ? ["-pix_fmt", "gray", "-f", "rawvideo"]
          : ["-c:v", "mjpeg", "-q:v", "4", "-f", "image2pipe"]),
        "pipe:1",
      ],
      {
        cwd: dir, timeout: 30000, maxBuffer: 32 * 1024 * 1024,
        // Supply Next's required environment marker without inheriting provider credentials.
        env: { NODE_ENV: "production", PATH: "/usr/bin:/bin", HOME: dir, TMPDIR: dir },
      },
    );
    if (res.status !== 0 || !res.stdout.length)
      throw Error("Missing or damaged visual evidence");
    return res.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export function sourceFrames(a: Asset) {
  const pixels = decode(a, "fps=30,scale=96:170:flags=area", true);
  const frames = pixels.length / thumbSize;
  if (!Number.isInteger(frames) || frames > 1800)
    throw Error("Trim source to at most 60 seconds");
  const {
    start = 0,
    end = frames,
    key = Math.floor((start + end - 1) / 2),
  } = a.action ?? {};
  if (
    ![start, end, key].every(Number.isInteger) ||
    start < 0 ||
    start > key ||
    key >= end ||
    end > frames
  )
    throw Error("Action outside decoded footage");
  return { pixels, frames, start, end, key };
}
export function available(a: Asset) {
  return (
    a.cleared &&
    a.visualReview !== "rejected" &&
    a.visualReview !== "pending" &&
    ((a.kind === "photo" && !a.origin?.startsWith("generated")) ||
      a.visualReview === "accepted")
  );
}
export function visibleEvidence(a: Asset) {
  const span = a.kind === "footage" ? sourceFrames(a) : undefined;
  const frames = span
    ? [...new Set([span.start, span.key, span.end - 1])]
    : [0];
  return frames.map((frame) => {
    const jpeg = decode(
      a,
      (span ? "fps=30,select=eq(n\\," + frame + ")," : "") +
        "scale=384:384:force_original_aspect_ratio=decrease",
    );
    return {
      frame,
      seconds: frame / 30,
      frames: span?.frames,
      url: "data:image/jpeg;base64," + jpeg.toString("base64"),
    };
  });
}
export function intent(b: Brief) {
  const d = b.direction.normalize("NFKC").replace(/\s+/gu, " ").toLowerCase();
  const graphics =
    b.graphics === true ||
    /motion[ -]?graphics|kinetic typography|موشن\s*(جرافيك|غرافيك)|رسوم متحركة/u.test(
      d,
    );
  const finish =
    /\b(end|finish|close)\b.{0,60}\b(photo|still|picture|image)|(?:اختم|ختم|نهاية|آخر شي|اخر شي).{0,35}صور/u.test(
      d,
    );
  const action =
    !!b.requireAction ||
    /\b(actual|real footage|movement in|supplied video|show the action|film the|spraying|in use|demonstrate|unboxing)\b|(?:ورّ?يني|أرني|اعرض|اظهر|أظهر|شوف).{0,80}(?:وهو|وهي|بيركب|بيركّب|تركيب|الفعل|يرش|يركّب|يصنع|يتحرّك)|(?:الفيديو|المقطع|اللقطة|اللقطه).{0,45}(?:بعد|ثم|اختم|ختم)|لقطة حقيقية/u.test(
      d,
    );
  return {
    graphics,
    finish,
    action,
    angle:
      /another angle|different angle|360(?:°| degrees)?|orbit (?:around|the)|دوران (?:حول|المنتج)|استدر حول|زاوية (أخرى|ثانية)|دوران كامل/u.test(
        d,
      ),
    isolated:
      /transparent background|cut ?out required|خلفية شفافة|اعزل المنتج/u.test(
        d,
      ),
  };
}
export function verifyAction(a: Asset, s: Scene, out: Buffer) {
  const { pixels, key, start, end } = sourceFrames(a);
  const length = s.to - s.from;
  const at = a.action ? key : s.inFrame + Math.floor(length / 2);
  const indices = [
    ...new Set([
      a.action ? start : s.inFrame,
      at,
      a.action ? end - 1 : s.inFrame + length - 1,
    ]),
  ];
  const checks = indices.map((input) => {
    const output = s.from + input - s.inFrame;
    let error = 0;
    // Exclude the approved title-safe strip only when a title was requested.
    const n = thumbSize - (s.text ? 96 * 32 : 0);
    for (let j = 0; j < n; j++)
      error += Math.abs(
        pixels[input * thumbSize + j] - out[output * thumbSize + j],
      );
    const mae = error / n;
    if (!Number.isFinite(mae) || mae > 10 || output < s.from || output >= s.to)
      throw Error("Action did not survive export");
    return {
      input,
      output,
      sourceSeconds: input / 30,
      exportSeconds: output / 30,
      mae,
    };
  });
  return { asset: a.id, checks };
}
