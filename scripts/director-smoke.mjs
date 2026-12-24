// Offline only. Exercise the production entry, permissions and codecs before
// consuming a one-time approval. No operator files or provider configuration.
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const sentinel = "ADPILOT-PRIVATE-ENCODER-CHECK-V1";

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
  const result = spawnSync(ffmpeg, [
    "-v", "error", "-nostdin", "-f", "image2pipe", "-i", "pipe:0",
    "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "0.04",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-n", "check.mp4",
  ], { timeout: 8000, input: frame });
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
        cwd, timeout: 20000, env: { PATH: "/usr/bin:/bin" }, stdio: "ignore",
      });
    if (child.status !== 0) throw Error("Isolated renderer check failed");
    const file = await readFile(join(cwd, "check.mp4"));
    if (file.toString("ascii", 4, 8) !== "ftyp" || !file.includes("avc1") || !file.includes("mp4a"))
      throw Error("Expected H.264 and AAC in the isolated export");
    return { isolated: true, codecs: ["h264", "aac"] };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await checkRenderer()));
