// Private staging image. Startup never reads jobs or keys, submits work or opens a port.
import { lstat, mkdir, open, realpath, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkRenderer, rendererFailure } from "./director-smoke.mjs";

export async function preparePrivateFolders(root) {
  for (const path of [root, join(root, "inbox")]) {
    try { await mkdir(path, { mode: 0o700 }); }
    catch (e) { if (e.code !== "EEXIST") throw e; }
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.uid !== process.getuid() ||
        (stat.mode & 0o777) !== 0o700 || await realpath(path) !== path)
      throw Error("Unsafe staging path");
    // Verify actual writes even on a pre-existing mount. Only unlink our own probe.
    const probe = join(path, ".director-check-" + randomUUID());
    const file = await open(probe, "wx", 0o600);
    try {
      await file.writeFile("ok");
      await file.sync();
    } finally {
      try { await file.close(); } finally { await unlink(probe); }
    }
  }
}

export async function storageStatus(env = process.env) {
  if (env.ADPILOT_DIRECTOR_STAGING !== "1" || env.RAILWAY_ENVIRONMENT_NAME !== "staging")
    return "staging-required";
  if (!env.RAILWAY_VOLUME_MOUNT_PATH) return "mount-required";
  if (env.RAILWAY_VOLUME_MOUNT_PATH !== "/data") return "check-mount-path";
  if (env.DIRECTOR_STAGE_ROOT !== "/data/director") return "check-stage-root";
  const { requireStageEnvironment } = await import("./director-grant.mjs");
  try { requireStageEnvironment(env); }
  catch { return "isolation-settings-required"; }
  if (process.getuid() === 0) return "unprivileged-worker-required";
  try {
    if ((await realpath("/data")) !== "/data") return "invalid-mount";
    await preparePrivateFolders("/data/director");
    return "ready";
  } catch (error) {
    if (error.code === "EROFS") return "volume-read-only";
    if (error.code === "ENOSPC" || error.code === "EDQUOT") return "volume-full";
    if (error.message === "Unsafe staging path") return "check-folder-owner-or-mode";
    return "check-volume-permissions";
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const storage = await storageStatus();
  const renderer = await checkRenderer().then(() => "ready", rendererFailure);
  console.log(JSON.stringify({service:"director", state:"standby", storage, renderer, canSpend:false}));
  // Stand by even when a newly attached volume is still a pending Railway change.
  const idle = setInterval(() => {}, 3600000);
  const stop = () => clearInterval(idle);
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
