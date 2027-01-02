// Offline only. Exercise the production entry, permissions and codecs before
// consuming a one-time approval. No operator files or provider configuration.
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const sentinel = "ADPILOT-PRIVATE-ENCODER-CHECK-V1";

// Only return fixed labels. Never forward the child's error text, file
// locations, command line or environment to the service logs.
class RenderCheckError extends Error {
  constructor(reason) {
    super("Isolated renderer check failed (" + reason + ")");
    this.reason = reason;
  }
}

export function rendererFailure(error) {
  return error instanceof RenderCheckError ? error.reason : "check-render-workdir";
}

function childFailure({ error, signal, stderr = "" }) {
  if (error?.code === "ENOENT") return "helper-missing";
  if (["EACCES", "EPERM"].includes(error?.code)) return "helper-execute-denied";
  if (error?.code === "ETIMEDOUT") return "renderer-timeout";
  if (error || typeof stderr !== "string") return "renderer-spawn";
  if (signal === "SIGSYS") return "system-call-denied";
  if (signal) return "renderer-interrupted";
  if (stderr.includes("director-isolate: landlock probe")) return "landlock-probe";
  if (stderr.includes("director-isolate: landlock")) return "landlock-rules";
  if (stderr.includes("director-isolate: required path")) return "sandbox-path";
  if (stderr.includes("director-isolate: kernel network")) return "network-isolation";
  if (stderr.includes("director-isolate: node execution denied")) return "node-execute-denied";
  if (stderr.includes("director-isolate:")) return "sandbox-init";
  if (/OpenSSL configuration error|BIO_new_file/i.test(stderr)) return "openssl-config";
  if (stderr.includes("ERR_ACCESS_DENIED")) return "node-permission";
  if (stderr.includes("Expected an isolated child")) return "child-environment";
  if (stderr.includes("FFmpeg execution denied")) return "ffmpeg-execute-denied";
  if (stderr.includes("FFmpeg unavailable")) return "ffmpeg-missing";
  if (stderr.includes("FFmpeg timed out")) return "ffmpeg-timeout";
  if (stderr.includes("Required codecs unavailable")) return "ffmpeg-encode";
  if (stderr.includes("sharp")) return "sharp-load";
  if (stderr.includes("MODULE_NOT_FOUND")) return "renderer-dependency";
  const phase = [...stderr.matchAll(/^probe-(ffmpeg-module|studio|plan|encode)$/gm)].at(-1)?.[1] ?? "start";
  const reason = /\b(EACCES|EPERM|EAGAIN|ENOMEM|ENOENT|EISDIR|ERR_DLOPEN_FAILED|ERR_UNKNOWN_FILE_EXTENSION|ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX|ERR_PACKAGE_PATH_NOT_EXPORTED|ERR_INVALID_ARG_TYPE|SyntaxError|TypeError|ReferenceError)\b/.exec(stderr)?.[1];
  if (stderr.includes("error while loading shared libraries")) return "node-shared-library";
  return "renderer-" + phase + (reason ? "-" + reason : "");
}

// Only called by the fixed renderer entry point inside director-isolate.
export async function checkCodecs(ffmpeg) {
  if (!process.permission || process.permission.has("fs.read", "/etc/passwd") ||
      process.permission.has("fs.write", "/") ||
      Object.keys(process.env).some(key => /KEY|TOKEN|SECRET|DATABASE|RAILWAY|DIRECTOR/.test(key)))
    throw Error("Expected an isolated child without credentials");
  const { default: sharp } = await import("sharp");
  const frame = await sharp({
    create: { width: 36, height: 64, channels: 3, background: "#61502d" },
  }).png().toBuffer();
  if (!ffmpeg) throw Error("FFmpeg unavailable");
  const result = spawnSync(ffmpeg, [
    "-v", "error", "-nostdin", "-filter_threads", "1", "-f", "image2pipe", "-i", "pipe:0",
    "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "0.04",
    "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p", "-c:a", "aac", "-n", "check.mp4",
  ], { timeout: 8000, input: frame });
  if (result.error?.code === "EACCES") throw Error("FFmpeg execution denied");
  if (result.error?.code === "ENOENT") throw Error("FFmpeg unavailable");
  if (result.error?.code === "ETIMEDOUT") throw Error("FFmpeg timed out");
  if (result.status !== 0) throw Error("Required codecs unavailable");
}

export async function checkRenderer() {
  if (process.platform !== "linux") throw Error("The staging renderer requires Linux");
  const cwd = await realpath(await mkdtemp(join(tmpdir(), "director-check-")));
  try {
    await writeFile(join(cwd, "work.bin"), sentinel, { mode: 0o600, flag: "wx" });
    await symlink(resolve("assets"), join(cwd, "assets"), "dir");
    const child = spawnSync(resolve("node_modules/.cache/director/isolate"),
      [process.execPath, resolve("scripts/director-render.mjs")], {
        cwd, timeout: 20000, env: { PATH: "/usr/bin:/bin" },
        stdio: ["ignore", "ignore", "pipe"], encoding: "utf8", maxBuffer: 32768,
      });
    if (child.error || child.status !== 0) throw new RenderCheckError(childFailure(child));
    const file = await readFile(join(cwd, "check.mp4")).catch(() => {
      throw new RenderCheckError("mp4-missing");
    });
    if (file.toString("ascii", 4, 8) !== "ftyp" || !file.includes("avc1") || !file.includes("mp4a"))
      throw new RenderCheckError("mp4-invalid");
    return { isolated: true, codecs: ["h264", "aac"] };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await checkRenderer()));
