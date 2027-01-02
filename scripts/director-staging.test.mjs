import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { quoteFor, readStageJob, reservations, runStage } from "./director-staging.mjs";
import { authorizedTools, identity, requireStageEnvironment, stageScope } from "./director-grant.mjs";
import { preflightOnce } from "./director-boot.mjs";

const id = "demo";
const example = {
  brand: "Mock Studio", prompt: "أريد إعلانًا", audience: "محبو الموسيقى",
  subject: "تسجيل موسيقي", identity: "دافئة", objective: "استمع",
};
const reserve = { calls: 10, images: 5, imageReservationMicros: 250000, ceilingMicros: 3570000 };
const save = (file, value) => writeFile(file, JSON.stringify(value), { mode: 0o600 });

async function fixture(t) {
  const volume = await realpath(await mkdtemp(join(tmpdir(), "director-staging-test-")));
  const root = join(volume, "director");
  const inbox = join(root, "inbox", id);
  const approvals = join(root, "approvals");
  const file = join(inbox, "job.json");
  const old = process.env;
  process.env = {
    PATH: old.PATH, ADPILOT_DIRECTOR_STAGING: "1", RAILWAY_PROJECT_ID: "project-a",
    RAILWAY_ENVIRONMENT_NAME: "staging", RAILWAY_SERVICE_ID: "director-test",
    RAILWAY_VOLUME_MOUNT_PATH: volume, DIRECTOR_STAGE_ROOT: root,
    OPENAI_API_KEY: "test-key-never-transmitted",
  };
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    throw Error("offline test rejected unexpected fetch");
  });
  t.after(async () => {
    process.env = old;
    await rm(volume, { recursive: true, force: true });
    assert.equal(calls, 0);
  });
  await mkdir(inbox, { recursive: true, mode: 0o700 });
  await save(file, example);
  return { root, inbox, approvals, file };
}

test("only the scoped service can prepare the unmodified draft and retrieve model metadata once", async (t) => {
  const { root, approvals } = await fixture(t);
  const args = ["--preflight-once", stageScope(), "sample", "VELORA", "بدي إعلان لشركتي", "second-product.png"];
  const logs = [];
  const request = async (url, options) => {
    logs.push([url, options.method, options.redirect, options.body, options.headers.authorization]);
    return { ok: true, json: async () => ({ id: url.split("/").at(-1) }) };
  };
  const run = () => preflightOnce(args, "ready", "ready", request);
  assert.equal((await run()).reason, "key-missing"); // No fallback to the fixture's legacy key.
  process.env.DIRECTOR_OPENAI_KEY = "test-dedicated";
  assert.equal((await preflightOnce(args, "mount-required", "ready", request)).draft, "skipped");
  assert.equal((await preflightOnce(args, "ready", "failed", request)).draft, "skipped");
  assert.equal((await preflightOnce([...args, "--run"], "ready", "ready", request)).draft, "skipped");
  process.env.RAILWAY_SERVICE_ID = "other";
  assert.equal((await run()).reason, "wrong-scope");
  process.env.RAILWAY_SERVICE_ID = "director-test";
  assert.deepEqual(logs, []);
  const results = await Promise.all([run(), run()]);
  assert.deepEqual(results.map(r => r.draft).sort(), ["already-exists", "prepared"]);
  assert.deepEqual(results.find(r => r.draft === "prepared"), {
    service: "director-preflight", draft: "prepared", canSpend: false, textModel: "visible", imageModel: "visible",
  });
  assert.equal((await run()).draft, "already-exists");
  assert.deepEqual(logs, ["gpt-5.4", "gpt-image-2.6-sunburst"].map(model =>
    ["https://api.openai.com/v1/models/" + model, "GET", "error", undefined, "Bearer test-dedicated"]));
  const folder = join(root, "inbox", "sample");
  assert.deepEqual(JSON.parse(await readFile(join(folder, "job.json"), "utf8")),
    { brand: args[3], prompt: args[4], media: ["product.png"] });
  assert.deepEqual(await readFile(join(folder, "product.png")), await readFile("benchmarks/creative/operator/second-product.png"));
  assert.deepEqual(await readdir(approvals), []);
  assert.ok(!(await readdir(root)).includes("results"));
});

test("metadata failure stops immediately, hides credentials and response details, and never retries", async (t) => {
  await fixture(t);
  process.env.DIRECTOR_OPENAI_KEY = "test-only-key";
  const args = ["--preflight-once", stageScope(), "denied", "test", "بدي إعلان", "second-product.png"];
  let attempts = 0;
  const run = () => preflightOnce(args, "ready", "ready", async () => {
    attempts++;
    return { ok: false, status: 403, detail: "sensitive error" };
  });
  assert.deepEqual(await run(), { service: "director-preflight", canSpend: false, draft: "prepared",
    textModel: "http-403", imageModel: "skipped" });
  assert.equal((await run()).draft, "already-exists");
  assert.equal(attempts, 1);
});

test("staging reserves inspections, correction and audit, caps art and denies extra fields", () => {
  assert.deepEqual(reservations(), reserve);
  assert.equal(reservations({ images: 0 }).ceilingMicros, 1160000);
  for (const budget of [{ images: 6 }, { images: 2, calls: 6 }, { images: -1 },
    { approved: true }, { calls: 0.5 }, { imageReservationMicros: 1 }]) {
    assert.throws(() => reservations(budget));
  }
});

test("staging excludes the live app, databases and unrelated volumes", async (t) => {
  await fixture(t);
  requireStageEnvironment();
  for (const forbidden of [
    { RAILWAY_ENVIRONMENT_NAME: "production" }, { RAILWAY_PROJECT_ID: "" },
    { ADPILOT_DIRECTOR_STAGING: "" }, { RAILWAY_SERVICE_ID: "" },
    { ADPILOT_RAILWAY: "1" }, { RAILWAY_PUBLIC_DOMAIN: "web.test" },
    { DATABASE_URL: "private" }, { PGHOST: "private" }, { DIRECT_URL: "private" },
    { ADPILOT_PGLITE_DIR: "db" }, { ADPILOT_LOCAL_DIRECTOR: "1" },
    { DIRECTOR_STAGE_ROOT: process.env.RAILWAY_VOLUME_MOUNT_PATH + "-another" },
  ]) assert.throws(() => requireStageEnvironment({ ...process.env, ...forbidden }));
  process.env.RAILWAY_ENVIRONMENT_NAME = "production";
  await assert.rejects(runStage(["--prepare", id]), /isolated/i);
  await assert.rejects(runStage(["--run", id]), /isolated/i);
});

test("staging can quote a company-only creative brief offline without implicit media consent", async (t) => {
  const { root } = await fixture(t);
  assert.equal((await runStage([])).canSpend, false);
  const job = await readStageJob(root, id);
  assert.equal(job.brief.audience, example.audience);
  assert.equal(job.brief.subject, example.subject);
  assert.equal(job.brief.objective, example.objective);
  assert.equal(job.brief.identity, example.identity);
  assert.equal(job.brief.locale, "ar");
  assert.equal(job.assets.length, 0);
  const first = await runStage(["--prepare", id]);
  assert.equal(first.canSpend, false);
  assert.equal(first.reservationUsd, 3.57);
  assert.equal(first.fingerprint, identity(job));
  assert.deepEqual(first, await runStage(["--prepare", id]));
  assert.doesNotMatch(JSON.stringify(first), /Mock Studio|test-key-never/);
  const grant = JSON.parse(await readFile(join(root, "quotes", first.fingerprint + ".json")));
  assert.deepEqual(grant, quoteFor(job));
  assert.equal(grant.approved, false);
  await assert.rejects(runStage(["--run", id]), /grant is required/);
  assert.deepEqual(await readdir(join(root, "results")), []);
});

test("draft uses the original sample and only the operator's brief, with no approval or network", async t => {
  const { root, approvals } = await fixture(t);
  const prompt = "بدي إعلان لشركتي";
  const name = "second-product.png";
  const args = ["--draft", "trial-1", "VELORA", prompt, name];
  const estimate = await runStage(args);
  assert.equal(estimate.state, "estimate");
  assert.equal(estimate.canSpend, false);
  assert.equal(estimate.approved, false);
  assert.equal(estimate.allowVisuals, false);
  assert.doesNotMatch(JSON.stringify(estimate), /VELORA|test-key-never/);
  const folder = join(root, "inbox", "trial-1");
  assert.deepEqual(JSON.parse(await readFile(join(folder, "job.json"), "utf8")),
    { brand: "VELORA", prompt, media: ["product.png"] });
  assert.deepEqual(await readFile(join(folder, "product.png")),
    await readFile(new URL("../benchmarks/creative/operator/" + name, import.meta.url)));
  await assert.rejects(runStage(args), {code:"EEXIST"});
  assert.deepEqual(await runStage(["--prepare", "trial-1"]), estimate);
  assert.deepEqual(await readdir(approvals), []);
});

test("draft supports services without photos and rejects outside paths, production and overrides", async t => {
  const { root } = await fixture(t);
  const args = ["--draft", "repair", "Piano Studio", "بدي إعلان عن خدمة دوزان البيانو"];
  for (const invalid of [
    [...args, "../package.json"], [...args, "/etc/passwd"], [...args, "second-product.png", "--run"],
    [...args, "https://example.test/image.png"], ["--draft", "../test", "name", "request"],
    ["--draft", "repair", "test", " "],
  ]) await assert.rejects(runStage(invalid));
  process.env.RAILWAY_ENVIRONMENT_NAME = "production";
  await assert.rejects(runStage(args), /isolated/i);
  assert.deepEqual(await readdir(join(root, "inbox")), [id]);
  process.env.RAILWAY_ENVIRONMENT_NAME = "staging";
  assert.equal((await runStage(args)).canSpend, false);
  const job = await readStageJob(root, "repair");
  assert.equal(job.assets.length, 0);
  assert.equal(job.brief.direction, args[3]);
});

test("staging binds visual bytes and refuses files outside the job", async (t) => {
  const { root, inbox, file } = await fixture(t);
  const picture = join(inbox, "photo.png");
  const photo = async (background) =>
    writeFile(picture, await sharp({ create: { width: 300, height: 400, channels: 3, background } }).png().toBuffer());
  await photo("#008888");
  await save(file, { ...example, media: ["photo.png"] });
  const a = await readStageJob(root, id);
  assert.equal(a.assets[0].allowDirector, false);
  await photo("#CC3300");
  const b = await readStageJob(root, id);
  assert.notEqual(identity(a), identity(b));
  await symlink(picture, join(inbox, "alias.png"));
  for (const invalid of [
    { approved: true }, { media: ["../other.png"] }, { media: ["https://host/file.jpg"] },
    { media: ["alias.png"] }, { media: ["photo.png", "photo.png"] },
  ]) {
    await save(file, { ...example, ...invalid });
    await assert.rejects(readStageJob(root, id));
  }
  await assert.rejects(readStageJob(root, "../other"), /job ID/);
});

test("staging requires a private, unexpired approval matching service, materials and cost", async (t) => {
  const { root, approvals } = await fixture(t);
  const job = await readStageJob(root, id);
  const quote = quoteFor(job);
  const file = join(approvals, quote.fingerprint + ".json");
  await runStage(["--prepare", id]);
  const approved = {
    ...quote, approved: true, approvalId: "test-one-use-0001", expires: Date.now() + 60000,
    fundingVerified: true, allowVisuals: true, imageRateVerified: true,
  };
  const openGrant = () => authorizedTools(job, approvals, "fake");
  for (const invalid of [
    quote, { approved: false }, { imageRateVerified: false }, { fundingVerified: false },
    { allowVisuals: false }, { expires: 0 }, { calls: 12 }, { images: 4 },
    { ceilingMicros: 9999999 }, { fingerprint: "" }, { stageScope: "other" },
    { approvalId: "../other" }, { key: "never" },
  ]) {
    await save(file, { ...approved, ...invalid });
    await assert.rejects(openGrant(), /does not match/);
  }
  await save(file, approved);
  await chmod(file, 0o644);
  await assert.rejects(openGrant(), /Invalid approval file/);
  await chmod(file, 0o600);
  await assert.rejects(authorizedTools(job, approvals, " "), /Not authorized/);
  process.env.RAILWAY_SERVICE_ID = "other";
  await assert.rejects(openGrant(), /approval path/);
  process.env.RAILWAY_SERVICE_ID = "director-test";
  const attempts = await Promise.allSettled([openGrant(), openGrant()]);
  assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 1);
  await assert.rejects(openGrant(), { code: "EEXIST" });
  const ledger = await readFile(join(approvals, approved.approvalId, "request.json"), "utf8");
  assert.doesNotMatch(ledger, /fake|test-key-never/);
});

test("staging passes Railway credentials only to a reserved request and never retries a rejection", {
  skip: process.platform !== "linux",
}, async (t) => {
  const { root, approvals } = await fixture(t);
  const { state, canSpend, reservationUsd, ...quote } = await runStage(["--prepare", id]);
  assert.equal(state, "estimate");
  assert.equal(canSpend, false);
  assert.equal(reservationUsd, 3.57);
  const approvalId = "offline-worker-test-01";
  const ledger = join(approvals, approvalId);
  await save(join(approvals, quote.fingerprint + ".json"), {
    ...quote, approvalId, approved: true, allowVisuals: true, expires: Date.now() + 60000,
    imageRateVerified: true, fundingVerified: true,
  });
  let attempts = 0;
  globalThis.fetch.mock.mockImplementation(async (url, options) => {
    attempts++;
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(options.headers.Authorization, "Bearer test-key-never-transmitted");
    const hold = JSON.parse(await readFile(join(ledger, "1-hold.json"), "utf8"));
    assert.equal(hold.stage, "concept");
    assert.equal(hold.micros, 232000);
    return { ok: false, status: 403 };
  });
  const cwd = process.cwd();
  try {
    process.chdir(root); // No installed launcher in the temporary job directory.
    await assert.rejects(runStage(["--run", id]), /renderer check failed/);
    assert.equal(attempts, 0);
    await assert.rejects(readdir(ledger), { code: "ENOENT" });
  } finally {
    process.chdir(cwd);
  }
  await assert.rejects(runStage(["--run", id]), /Responses status 403/);
  assert.deepEqual(JSON.parse(await readFile(join(ledger, "1-receipt.json"), "utf8")), {
    status: 403, costMicros: null,
  });
  await assert.rejects(readFile(join(root, "results", id, "request.bin")), { code: "ENOENT" });
  await assert.rejects(runStage(["--run", id]), /already claimed/);
  assert.equal(attempts, 1);
});
