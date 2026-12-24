import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { directorQuote } from "./director-quote.mjs";
import { checkDirectorAccess, directorKey, directorModels } from "./director-preflight.mjs";

const cli = (name, ...args) => spawnSync(
  process.execPath,
  [fileURLToPath(new URL(name, import.meta.url)), ...args],
  { encoding: "utf8", env: { OPENAI_API_KEY: "secret-placeholder" } },
);

test("director uses a nonblank dedicated key or the inherited service key", () => {
  assert.equal(directorKey({ DIRECTOR_OPENAI_KEY: " trial ", OPENAI_API_KEY: "other" }), "trial");
  assert.equal(directorKey({ DIRECTOR_OPENAI_KEY: "  ", OPENAI_API_KEY: " inherited " }), "inherited");
  assert.equal(directorKey({}), "");
});

test("missing, offline and non-boolean requests perform no I/O", async () => {
  let count = 0;
  const get = () => { count++; };
  for (const [key, check] of [[" ", true], ["fake", false], ["fake", "false"]]) {
    const result = await checkDirectorAccess(key, check, get);
    assert.equal(result.canSpend, false);
    assert.deepEqual(result.available, []);
  }
  assert.equal(count, 0);
  const run = cli("director-preflight.mjs");
  assert.equal(run.status, 2);
  assert.equal(JSON.parse(run.stdout).status, "offline");
  assert.doesNotMatch(run.stdout + run.stderr, /secret-placeholder/);
});

test("preflight sends only model metadata GETs and never prints request errors", async () => {
  const urls = [];
  const result = await checkDirectorAccess("example-secret", true, async (url, opts) => {
    urls.push(url);
    assert.equal(opts.method, "GET");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.body, undefined);
    assert.equal(opts.headers.authorization, "Bearer example-secret");
    return Response.json({ id: url.split("/").at(-1), unexpected: "example-secret" });
  });
  assert.deepEqual(urls, directorModels.map((m) => "https://api.openai.com/v1/models/" + m));
  assert.deepEqual(result.available, directorModels);
  const failed = await checkDirectorAccess("example-secret", true,
    async () => { throw new Error("example-secret"); });
  const forbidden = await checkDirectorAccess("example-secret", true,
    async () => new Response("example-secret", { status: 403 }));
  assert.equal(failed.status, "metadata unavailable");
  assert.equal(forbidden.http, 403);
  for (const r of [result, failed, forbidden]) {
    assert.equal(r.canSpend, false);
    assert.doesNotMatch(JSON.stringify(r), /example-secret/);
  }
});

test("one V2 trial reserves one inspection per image plus correction and audit", () => {
  const q = directorQuote();
  assert.equal(q.calls, 10);
  assert.equal(q.images, 5);
  assert.equal(q.directorMicros, 2_320_000);
  assert.equal(q.imageMicros, 1_250_000);
  assert.equal(q.reservationUsd, 3.57);
  assert.equal(q.callAllowance.inspect, 5);
  assert.equal(q.callAllowance.correctionAndAudit, 2);
  assert.equal(q.canSpend, false);
  assert.equal(q.imageRateVerified, false);
  assert.equal(q.fundingVerified, false);
  assert.equal(directorQuote({images: 0}).totalMicros, 1_160_000);
  const custom = cli("director-quote.mjs", "--calls=14", "--images=5", "--image-micros=300000");
  assert.equal(custom.status, 0);
  assert.equal(JSON.parse(custom.stdout).totalMicros, 4_748_000);
  assert.doesNotMatch(custom.stdout + custom.stderr, /secret-placeholder/);
});

test("invalid quotes fail closed without echoing raw arguments", () => {
  for (const spec of [
    { images: 11 }, { images: -1 }, { calls: 33 }, { calls: 9 },
    { imageReservationMicros: 249999 }, { imageReservationMicros: Number.MAX_SAFE_INTEGER },
  ]) assert.throws(() => directorQuote(spec));
  const invalid = cli("director-quote.mjs", "--secret-placeholder");
  assert.equal(invalid.status, 2);
  assert.doesNotMatch(invalid.stdout + invalid.stderr, /secret-placeholder/);
});
