import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

// The production image compiles this binary once in a build stage. Exercise
// the same code with a known test entry, without touching product files.
test("Linux renderer restricts paths, environment and child sockets", {
  skip: process.platform !== "linux",
  timeout: 30000,
}, async (t) => {
  const home = await mkdtemp(join(tmpdir(), "director-guard-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const driver = join(home, "isolate");
  const build = spawnSync("gcc", [
    "-O2", "-Wall", "-Wextra", "-Werror", "-o", driver,
    resolve("scripts/director-isolate.c"),
  ], { timeout: 10000, encoding: "utf8" });
  if (build.error?.code === "ENOENT") return t.skip("gcc unavailable");
  assert.equal(build.status, 0, build.stderr);
  for (const sub of ["src/lib", "scripts", "assets", "node_modules", "work"])
    await mkdir(join(home, sub), { mode: 0o700, recursive: true });
  const entry = join(home, "scripts/director-render.mjs");
  const cwd = join(home, "work");
  const launch = (...argv) => spawnSync(driver, argv, {
    cwd, timeout: 10000, encoding: "utf8", env: { OPENAI_API_KEY: "dummy" },
  });
  await writeFile(join(home, "package.json"), "{}");
  await writeFile(join(home, "private"), "private data");
  await writeFile(entry, `
    import assert from "node:assert/strict";
    import { readFileSync, writeFileSync } from "node:fs";
    import { spawnSync } from "node:child_process";
    assert.equal(process.env.OPENAI_API_KEY, undefined);
    assert.equal(process.env.TMPDIR, process.cwd());
    assert.throws(() => readFileSync("../private"), { code: "ERR_ACCESS_DENIED" });
    assert.throws(() => writeFileSync("../outside", "x"), { code: "ERR_ACCESS_DENIED" });
    // Only attempt an ephemeral loopback listen. No connections or data.
    const check = spawnSync(process.execPath, ["-e", [
      "const server = require('node:net').createServer()",
      "server.on('error', e => process.exit(e.code === 'EPERM' ? 0 : 2))",
      "server.listen(0,'127.0.0.1', () => process.exit(3))",
    ].join(";")], { timeout: 4500, encoding: "utf8" });
    assert.equal(check.status, 0, check.stderr);
    writeFileSync("result", "done");
  `);
  assert.equal(launch(process.execPath, entry, "extra").status, 125);
  assert.equal(launch(process.execPath, join(home, "private")).status, 125);
  await chmod(cwd, 0o755);
  assert.equal(launch(process.execPath, entry).status, 125);
  await chmod(cwd, 0o700);
  const ok = launch(process.execPath, entry);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(await readFile(join(cwd, "result"), "utf8"), "done");
});
