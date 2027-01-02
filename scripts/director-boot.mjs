// Private staging image. Startup never reads jobs or keys, submits work or opens a port.
import { lstat, mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkRenderer, rendererFailure } from "./director-smoke.mjs";

export async function preparePrivateFolders(root) {
  for (const path of [root, join(root, "inbox")]) {
    try { await mkdir(path, { mode: 0o700 }); }
    catch (e) { if (e.code !== "EEXIST") throw e; }
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.uid !== process.getuid() ||
        (stat.mode & 0o077) || await realpath(path) !== path)
      throw Error("Unsafe staging path");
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
  try {
    if ((await realpath("/data")) !== "/data") return "invalid-mount";
    await preparePrivateFolders("/data/director");
    return "ready";
  } catch { return "check-volume-permissions"; }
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
