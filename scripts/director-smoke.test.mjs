import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { checkCodecs, checkRenderer, rendererFailure } from "./director-smoke.mjs";

test("isolated render entry modules can load without the database or customer catalog", () => {
  const modules = spawnSync(process.execPath, ["--experimental-strip-types","--input-type=module", "-e", `
    import "./scripts/film-offline.mjs";
    import { registerHooks } from "node:module";
    registerHooks({resolve(name, context, next) {
      if (name === "pg" || name === "@electric-sql/pglite") throw Error("Database driver loaded");
      const result = next(name, context);
      if (result.url.endsWith("/db.ts") || result.url.endsWith("/queries/catalog.ts"))
        throw Error("Database dependency in renderer");
      return result;
    }});
    await import("./src/lib/media/studio-render.ts");
    await import("./src/lib/media/director-plan.ts");
    await import("./src/lib/media/film-plan.ts");
  `], {timeout:15000, encoding:"utf8",env:{PATH:process.env.PATH}});
  assert.equal(modules.status, 0, modules.stderr);
});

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
    await assert.rejects(checkRenderer(), e => rendererFailure(e) === "helper-missing");
    assert.deepEqual(await readdir(base), []);
    const bin = join(base, "node_modules/.cache/director");
    await mkdir(bin, { recursive: true });
    for (const [diagnostic, code] of [
      ["director-isolate: node execution denied", "node-execute-denied"],
      ["director-isolate: landlock rule rejected", "landlock-rules"],
      ["director-isolate: kernel network isolation unavailable", "network-isolation"],
      ["OpenSSL configuration error: BIO_new_file:Permission denied", "openssl-config"],
      ["Error: FFmpeg execution denied", "ffmpeg-execute-denied"],
      ["Error: Required codecs unavailable", "ffmpeg-encode"],
      ["Error: ERR_ACCESS_DENIED", "node-permission"],
      ["probe-studio\nprobe-plan\nError: EACCES", "renderer-plan-EACCES"],
      ["probe-studio\nTypeError: user input", "renderer-studio-TypeError"],
      ["probe-secret\nError: arbitrary", "renderer-start"],
      ["unexpected failure", "renderer-start"],
    ]) {
      await writeFile(join(bin, "isolate"), `#!/bin/sh\necho '${diagnostic} private-data' >&2\nexit 125\n`,
        { mode: 0o700 });
      await assert.rejects(checkRenderer(), error => {
        assert.equal(rendererFailure(error), code);
        assert.doesNotMatch(String(error), /private-data/);
        return true;
      });
    }
    assert.equal(rendererFailure(new Error("private-data")), "check-render-workdir");
  } finally {
    process.chdir(root);
    process.env = env;
    await rm(base, { force: true, recursive: true });
  }
});
