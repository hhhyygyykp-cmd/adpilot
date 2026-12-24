// Developer-only approval boundary. Never accept grant material from a POST, model,
// saved job or workspace attachment. The operator installs a single-use manifest
// in a private directory outside the source tree AFTER separate spending approval.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, writeFile, mkdir, lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
import { openAITools } from "./director-tools.mjs";
import { directorModels } from "./director-preflight.mjs";
const sha = (b) => createHash("sha256").update(b).digest("hex");
export function identity(job) {
  const { brief, assets, history, parent, edit } = job;
  return sha(
    JSON.stringify({
      workspace: brief.workspace,
      request: brief.request,
      stageScope: job.stageScope,
      stageReservation: job.stageReservation,
      brand: brief.brand,
      direction: brief.direction,
      locale: brief.locale,
      facts: [
        brief.subject,
        brief.identity,
        brief.audience,
        brief.objective,
        brief.copy,
        brief.colors,
        brief.music,
        brief.effects,
      ],
      history,
      parent,
      edit,
      sources: assets.map((a) => [
        a.id,
        a.kind,
        a.origin,
        a.protected,
        a.workspace,
        a.cleared,
        a.visualReview,
        sha(a.bytes),
        a.matte ? sha(a.matte) : "",
      ]),
    }),
  );
}
// Staging is a separate, one-shot Railway service. Its only persistent storage
// is a dedicated volume. Web deployments and production databases are excluded.
export function stageScope(env = process.env) {
  return sha(JSON.stringify([
    "adpilot-director-staging-v1", env.RAILWAY_PROJECT_ID,
    env.RAILWAY_ENVIRONMENT_ID, env.RAILWAY_ENVIRONMENT_NAME, env.RAILWAY_SERVICE_ID,
    ...directorModels,
  ]));
}

export function requireStageEnvironment(env = process.env) {
  if (
    env.ADPILOT_DIRECTOR_STAGING !== "1" ||
    env.RAILWAY_ENVIRONMENT_NAME !== "staging" ||
    !env.RAILWAY_PROJECT_ID?.trim() || !env.RAILWAY_SERVICE_ID?.trim() ||
    env.RAILWAY_PUBLIC_DOMAIN || env.ADPILOT_LOCAL_DIRECTOR === "1" ||
    env.ADPILOT_WORKERS_ENABLED === "1" || env.ADPILOT_META_PUBLISH_APPROVAL === "1" ||
    !isAbsolute(env.RAILWAY_VOLUME_MOUNT_PATH || "") ||
    !isAbsolute(env.DIRECTOR_STAGE_ROOT || "") ||
    !resolve(env.DIRECTOR_STAGE_ROOT).startsWith(resolve(env.RAILWAY_VOLUME_MOUNT_PATH) + sep) ||
    env.DATABASE_URL || env.DATABASE_URL_UNPOOLED || env.DIRECT_URL ||
    env.PGHOST || env.PGDATABASE || env.PGPASSWORD || env.POSTGRES_URL ||
    env.ADPILOT_RAILWAY || env.ADPILOT_PGLITE_DIR
  ) throw Error("Isolated Railway staging service required");
}

export async function authorizedTools(job, root, key) {
  if (!root) return;
  const reservation = job.stageReservation;
  if (reservation) {
    requireStageEnvironment();
    if (job.stageScope !== stageScope() ||
        job.brief.workspace !== "staging-" + job.brief.request ||
        root !== join(process.env.DIRECTOR_STAGE_ROOT, "approvals") ||
        (await realpath(root)) !== root)
      throw Error("Staging approval path required");
  }
  if (
    !isAbsolute(root) ||
    !key?.trim() ||
    (!reservation && (process.env.NODE_ENV !== "development" ||
      process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_SERVICE_ID)) ||
    job.narration ||
    job.replay
  )
    throw Error("Not authorized");
  const dirs = await lstat(root);
  if (!dirs.isDirectory() || dirs.uid !== process.getuid() || dirs.mode & 0o077)
    throw Error("Private approval directory required");
  const bound = identity(job);
  const f = join(root, bound + ".json");
  // Only trust operator-owned manifests, never input or HTTP fields.
  // Inspect the opened descriptor to avoid following a replaced path.
  let handle;
  try {
    handle = await open(f, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  let g;
  try {
    const s = await handle.stat();
    if (!s.isFile() || s.nlink !== 1 || s.size > 8192 || s.uid !== dirs.uid || s.mode & 0o077)
      throw Error("Invalid approval file");
    g = JSON.parse(await handle.readFile("utf8"));
  } finally {
    await handle.close();
  }
  if (
    !g || g.fingerprint !== bound ||
    (reservation && (g.stageScope !== job.stageScope || Object.keys(g).some((name) =>
      !["fingerprint", "model", "imageModel", "stageScope", "approved", "allowVisuals",
        "calls", "images", "imageReservationMicros", "ceilingMicros", "expires",
        "approvalId", "fundingVerified", "imageRateVerified"].includes(name)))) ||
    (reservation && ["images", "calls", "imageReservationMicros", "ceilingMicros"].some(
      (name) => g[name] !== reservation[name])) ||
    g.approved !== true ||
    g.fundingVerified !== true ||
    g.imageRateVerified !== true ||
    g.allowVisuals !== true ||
    g.model !== directorModels[0] ||
    g.imageModel !== directorModels[1] ||
    !Number.isSafeInteger(g.expires) ||
    g.expires <= Date.now() ||
    g.expires > Date.now() + 3600000 ||
    !Number.isSafeInteger(g.calls) ||
    g.calls < 3 ||
    g.calls > 32 ||
    !Number.isSafeInteger(g.images) ||
    g.images < 0 ||
    g.images > 10 ||
    !Number.isSafeInteger(g.imageReservationMicros) ||
    g.imageReservationMicros < 250000 ||
    !Number.isSafeInteger(g.ceilingMicros) ||
    g.ceilingMicros < 232000 * 3 ||
    typeof g.approvalId !== "string" || !/^[a-zA-Z0-9-]{16,96}$/.test(g.approvalId) ||
    ((job.parent || job.history.length || job.edit) && g.allowHistory !== true)
  )
    throw Error("Approval does not match request");
  const folder = join(root, g.approvalId);
  await mkdir(folder, { mode: 0o700 }); // atomic, survives crash and worker restart
  const write = (name, value) =>
    writeFile(join(folder, name + ".json"), JSON.stringify(value), {
      mode: 0o600,
      flag: "wx",
    });
  await write("request", { ...g, request: job.brief.request });
  const ledger = new Map();
  let blocked = false;
  const remote = openAITools({
    ...g,
    production: true,
    workspace: job.brief.workspace,
    request: job.brief.request,
    key,
    reserve: async (operation) => {
      if (blocked) throw Error("Cost reconciliation needed");
      // A failed or incomplete request must reconcile before another debit.
      blocked = true;
      const ticket = String(operation.sequence);
      await write(ticket + "-hold", operation);
      ledger.set(ticket, operation);
      return ticket;
    },
    record: async (ticket, entry) => {
      const op = ledger.get(ticket);
      if (!op) throw Error("Incorrect ticket");
      const cost =
        op.stage === "art"
          ? entry.calculatedUsd == null
            ? null
            : Math.round(entry.calculatedUsd * 1e6)
          : entry.usage
            ? Math.ceil(
                entry.usage.input_tokens * 2.5 + entry.usage.output_tokens * 15,
              )
            : null;
      await write(ticket + (cost == null ? "-receipt" : "-usage"), {
        ...entry,
        costMicros: cost,
      });
      blocked = !Number.isSafeInteger(cost) || cost < 0 || cost > op.micros;
      if (cost !== null && blocked) throw Error("Invoice exceeds reservation");
    },
  });
  return remote;
}
