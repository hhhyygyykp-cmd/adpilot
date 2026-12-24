import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkCodecs, checkRenderer } from "./director-smoke.mjs";

test("codec sentinel refuses a normal process before starting FFmpeg", async () => {
  await assert.rejects(checkCodecs(null), /isolated child/);
});

test("staging preflight checks the real private renderer and cleans temporary data", {
  skip: process.platform !== "linux", timeout: 30000,
}, async () => {
  const base = await mkdtemp(join(tmpdir(), "smoke-test-"));
  const env = process.env, root = process.cwd();
  try {
    process.env = { PATH: env.PATH, TMPDIR: base, OPENAI_API_KEY: "fake" };
    assert.deepEqual(await checkRenderer(), { isolated: true, codecs: ["h264", "aac"] });
    assert.deepEqual(await readdir(base), []);
    process.chdir(base); // Missing helper must stop the operation without a fallback.
    await assert.rejects(checkRenderer(), /renderer check failed/);
    assert.deepEqual(await readdir(base), []);
  } finally {
    process.chdir(root);
    process.env = env;
    await rm(base, { force: true, recursive: true });
  }
});
