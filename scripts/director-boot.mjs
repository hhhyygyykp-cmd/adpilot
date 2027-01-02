// Private staging image. Default startup stays offline. No listener or job execution.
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

// Only the scoped staging command can create an unsigned draft and check model IDs.
// The draft's exclusive mkdir claims this attempt before any network request.
export async function preflightOnce(args, storage, renderer, request = fetch) {
  const report = { service: "director-preflight", canSpend: false, draft: "skipped",
    textModel: "skipped", imageModel: "skipped" };
  if (args.length !== 6 || args[0] !== "--preflight-once" ||
      storage !== "ready" || renderer !== "ready") return report;
  const [, scope, id, brand, prompt, photo] = args;
  const { requireStageEnvironment, stageScope } = await import("./director-grant.mjs");
  requireStageEnvironment();
  if (stageScope() !== scope) return { ...report, reason: "wrong-scope" };
  const key = process.env.DIRECTOR_OPENAI_KEY?.trim();
  if (!key) return { ...report, reason: "key-missing" };
  const { runStage } = await import("./director-staging.mjs");
  const { checkDirectorAccess } = await import("./director-preflight.mjs");
  try {
    const draft = await runStage(["--draft", id, brand, prompt, photo]);
    if (draft.state !== "estimate" || draft.canSpend !== false ||
        draft.approved !== false || draft.allowVisuals !== false)
      return { ...report, draft: "invalid" };
  } catch (error) {
    return { ...report, draft: error.code === "EEXIST" ? "already-exists" : "failed" };
  }
  report.draft = "prepared";
  const result = await checkDirectorAccess(key, true, request);
  const failure = result.http >= 400 ? "http-" + result.http : "unconfirmed";
  report.textModel = result.available.length ? "visible" : failure;
  if (result.available.length) report.imageModel = result.available.length === 2 ? "visible" : failure;
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const storage = await storageStatus();
  const renderer = await checkRenderer().then(() => "ready", rendererFailure);
  console.log(JSON.stringify({service:"director", state:"standby", storage, renderer, canSpend:false}));
  if (process.argv[2] === "--preflight-once") {
    const report = await preflightOnce(process.argv.slice(2), storage, renderer)
      .catch(() => ({ service: "director-preflight", reason: "unconfirmed", canSpend: false }));
    console.log(JSON.stringify(report));
  }
  // Stand by even when a newly attached volume is still a pending Railway change.
  const idle = setInterval(() => {}, 3600000);
  const stop = () => clearInterval(idle);
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
