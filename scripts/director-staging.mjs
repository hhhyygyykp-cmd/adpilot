// Operator-only Railway worker. No web routes, database, remote URLs or automatic approvals.
import "./film-loader.mjs";
import { checkRenderer } from "./director-smoke.mjs";
import sharp from "sharp";
import { constants } from "node:fs";
import { lstat, mkdir, open, readFile, realpath, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { serialize } from "node:v8";
import { directorKey, directorModels } from "./director-preflight.mjs";
import { directorQuote } from "./director-quote.mjs";
import { identity, authorizedTools, requireStageEnvironment, stageScope } from "./director-grant.mjs";

const check = (ok, reason) => {
  if (!ok) throw Error(reason);
};

async function directory(path, create = false) {
  if (create) {
    try {
      await mkdir(path, { mode: 0o700 });
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
  }
  const info = await lstat(path);
  check(info.isDirectory() && info.uid === process.getuid() &&
    !(info.mode & 0o077) && (await realpath(path)) === path,
    "Expected a private directory owned by the worker");
  return path;
}

async function readInput(path, limit) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    check(stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid() &&
      stat.size > 0 && stat.size <= limit, "Invalid input file");
    const data = await file.readFile();
    check(data.length === stat.size, "Input changed");
    return data;
  } finally {
    await file.close();
  }
}

function onlyKeys(obj, names) {
  check(obj && typeof obj === "object" && !Array.isArray(obj) &&
    Object.keys(obj).every((name) => names.includes(name)), "Unsupported job fields");
}

export function reservations(budget = {}) {
  onlyKeys(budget, ["calls", "images", "imageReservationMicros"]);
  const { calls, images, imageReservationMicros, totalMicros } = directorQuote(budget);
  check(images <= 5, "One trial permits at most five image attempts");
  return { calls, images, imageReservationMicros, ceilingMicros: totalMicros };
}

function checkJobId(id) {
  check(typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id), "Invalid job ID");
}

// Operator convenience for a blind trial. The two checked-in photos are
// inputs only. No creative choices, arbitrary file paths or grant fields.
const trialPhotos = new Set(["second-product.png", "perfume-bottle.png"]);
async function draftJob(root, id, brand, prompt, photo) {
  checkJobId(id);
  check(photo === undefined || trialPhotos.has(photo), "Unknown sample photo");
  const { filmDirection } = await import("../src/lib/media/film-plan.ts");
  check(typeof brand === "string" && brand.length <= 120 && filmDirection(brand) &&
    typeof prompt === "string" && prompt.length <= 600 && filmDirection(prompt), "Invalid brief");
  await directory(root);
  const inbox = await directory(join(root, "inbox"), true);
  const folder = join(inbox, id);
  const bytes = photo && await readFile(new URL("../benchmarks/creative/operator/" + photo, import.meta.url));
  // Only a fresh private directory. Publish the job descriptor last.
  await mkdir(folder, { mode: 0o700 });
  const create = { flag: "wx", mode: 0o600 };
  if (bytes) await writeFile(join(folder, "product.png"), bytes, create);
  const spec = { brand, prompt, media: bytes ? ["product.png"] : [] };
  await writeFile(join(folder, "job.json"), JSON.stringify(spec), create);
}

export async function readStageJob(root, id) {
  checkJobId(id);
  await directory(root);
  const inbox = await directory(join(root, "inbox"));
  const folder = await directory(join(inbox, id));
  const spec = JSON.parse((await readInput(join(folder, "job.json"), 16384)).toString("utf8"));
  const facts = ["subject", "identity", "audience", "objective"];
  onlyKeys(spec, ["brand", "prompt", "media", "budget", ...facts]);
  const { filmDirection, validateInputs } = await import("../src/lib/media/film-plan.ts");
  const { portableMatte } = await import("../src/lib/media/director-matte.ts");
  const text = (key, limit, optional = false) => {
    if (optional && spec[key] === undefined) return "";
    check(typeof spec[key] === "string" && spec[key].length <= limit, "Invalid brief");
    const value = filmDirection(spec[key]);
    check(optional || value, "Missing brief");
    return value;
  };
  const direction = text("prompt", 600);
  const brief = {
    workspace: "staging-" + id, request: id, independent: true,
    brand: text("brand", 120), direction,
    ...Object.fromEntries(facts.map((name) => [name, text(name, 300, true)])),
    locale: /[\u0600-\u06ff]/u.test(direction) ? "ar" : "en",
    copy: {}, previous: [], colors: [], music: true, effects: true,
  };
  const stageReservation = reservations(spec.budget);
  if (spec.media === undefined) spec.media = [];
  check(Array.isArray(spec.media) && spec.media.length <= 5 &&
    new Set(spec.media).size === spec.media.length, "Invalid media list");
  const assets = [];
  for (const name of spec.media) {
    check(typeof name === "string" && /^[\p{L}\p{N}][\p{L}\p{N}_ -]{0,90}\.(?:png|jpe?g|webp|mp4)$/iu.test(name),
      "Expected a simple media filename");
    const raw = await readInput(join(folder, name), 12 * 1024 * 1024);
    const movie = /\.mp4$/i.test(name);
    const asset = {
      id: (movie ? "V" : "P") + (assets.length + 1),
      workspace: brief.workspace, kind: movie ? "footage" : "photo",
      bytes: raw, protected: [], cleared: true, visualReview: "accepted",
      allowDirector: false, provenance: "operator-provided staging media", origin: "customer",
    };
    if (movie) {
      check(raw.toString("ascii", 4, 8) === "ftyp", "Expected an MP4");
      const { sourceFrames } = await import("../src/lib/media/film-source.ts");
      asset.frames = sourceFrames(asset).frames;
    } else {
      const image = sharp(raw, { limitInputPixels: 20000000, failOn: "warning" });
      const info = await image.metadata();
      check(["jpeg", "png", "webp"].includes(info.format) && !(info.pages > 1), "Invalid photo");
      asset.bytes = await image.rotate().resize(2048, 2048, {
        fit: "inside", withoutEnlargement: true,
      }).png().toBuffer();
      asset.matte = await portableMatte(asset.bytes);
    }
    assets.push(asset);
  }
  validateInputs(brief, assets);
  return { brief, assets, history: [], stageReservation, stageScope: stageScope() };
}

// This is an unsigned estimate. Only the operator can supply verified rates,
// an expiry, a one-use ID and explicit authorization in the approvals folder.
export function quoteFor(job) {
  return {
    fingerprint: identity(job), stageScope: job.stageScope,
    model: directorModels[0], imageModel: directorModels[1],
    ...job.stageReservation, approved: false, allowVisuals: false, expires: 0,
    approvalId: "", fundingVerified: false, imageRateVerified: false,
  };
}

export async function runStage(args) {
  if (!args.length) return { state: "offline", canSpend: false };
  const [mode, id] = args;
  check(mode === "--draft" ? [4, 5].includes(args.length) :
    args.length === 2 && ["--prepare", "--run"].includes(mode), "Invalid mode");
  const root = process.env.DIRECTOR_STAGE_ROOT;
  check(root && isAbsolute(root) && resolve(root) === root, "Invalid stage root");
  // An offline estimate can be prepared on a workstation. Only a new estimate
  // from this exact staging service is eligible to be approved there.
  if (mode === "--run" || process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_SERVICE_ID ||
      process.env.RAILWAY_ENVIRONMENT_NAME)
    requireStageEnvironment();
  if (mode === "--draft") {
    await draftJob(root, id, args[2], args[3], args[4]);
    return runStage(["--prepare", id]);
  }
  const job = await readStageJob(root, id);
  const quote = quoteFor(job);
  const path = quote.fingerprint + ".json";
  const create = { flag: "wx", mode: 0o600 };
  const quotes = await directory(join(root, "quotes"), true);
  const approvals = await directory(join(root, "approvals"), true);
  const file = join(quotes, path);
  const unsigned = JSON.stringify(quote, null, 2) + "\n";
  if (mode === "--prepare") {
    try {
      await writeFile(file, unsigned, create);
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      check((await readInput(file, 8192)).toString() === unsigned, "Quote conflict");
    }
    return {
      state: "estimate", canSpend: false,
      reservationUsd: quote.ceilingMicros / 1_000_000, ...quote,
    };
  }
  check((await readInput(file, 8192)).toString() === unsigned, "Prepare the same request before approval");
  const { executeDirector } = await import("./director-engine.mjs");
  const results = await directory(join(root, "results"), true);
  const scratch = join(results, id);
  const existing = await lstat(scratch).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  check(!existing, "Job already claimed. Inspect results and reconcile before another trial.");
  const manifest = await lstat(join(approvals, path)).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  check(manifest?.isFile(), "An approved grant is required");
  await checkRenderer();
  const remote = await authorizedTools(job, approvals, directorKey());
  check(remote, "An approved grant is required");
  for (const asset of job.assets) asset.allowDirector = true;
  // Never reuse a job directory or deserialize bytes supplied by an operator.
  await mkdir(scratch, { mode: 0o700 });
  const request = join(scratch, "request.bin");
  await writeFile(request, serialize(job), create);
  try {
    await executeDirector(scratch, remote);
    const output = JSON.parse((await readInput(join(scratch, "output.json"), 8 * 1024 * 1024)).toString());
    return { state: output.state, hasPreview: !!output.hasPreview, id, fingerprint: quote.fingerprint };
  } finally {
    await unlink(request);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  try {
    console.log(JSON.stringify(await runStage(process.argv.slice(2))));
  } catch (e) {
    // Print no input, stack trace, credentials, provider response or approval data.
    console.error("Director staging stopped. Check environment, job files, approval and private ledger.", e.code === "ENOENT" ? "Required file unavailable." : "");
    process.exitCode = 1;
  }
}
