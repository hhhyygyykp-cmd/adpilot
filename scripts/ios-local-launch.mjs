import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, statSync, symlinkSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const options = new Map();
const args = process.argv.slice(2);
const modes = new Map([["--fixture", "fixture"], ["--live", "live"], ["--workflow", "workflow"], ["--image-check", "image"], ["--full-live", "full-live"]]);
const usage = "Choose an explicit backend mode: --fixture, --workflow, --live, --image-check, or --full-live. Use ios-local-simulator.sh for the canonical app.";
const mode = modes.get(args.shift());
if (!mode) throw new Error(usage);
for (let i = 0; i < args.length; i += 2) {
  if (!["--authorize-usd", "--workspace", "--port"].includes(args[i]) || !args[i + 1] || options.has(args[i])) {
    throw new Error(usage);
  }
  options.set(args[i], args[i + 1]);
}
const authorization = { live: "0.10", image: "0.25", "full-live": "1.00" }[mode];
if (authorization && (options.get("--authorize-usd") !== authorization || !process.env.OPENAI_API_KEY?.trim())) {
  throw new Error(`${mode} requires --authorize-usd ${authorization} and OPENAI_API_KEY exported in the local shell.`);
}

if (options.has("--port") && (authorization || options.has("--workspace"))) {
  throw new Error("An alternate port requires a fresh offline workspace.");
}
const portText = options.get("--port") ?? "3149";
const port = Number(portText);
if (!/^\d+$/.test(portText) || !Number.isInteger(port) || port < 1024 || port > 65_535) {
  throw new Error("Choose an unused local port between 1024 and 65535.");
}
const listener = net.createServer();
await new Promise((resolve, reject) => {
  listener.once("error", () => reject(new Error(`Port ${port} is in use. Stop the local backend before switching modes.`)));
  listener.listen(port, "127.0.0.1", () => listener.close(resolve));
});

const repo = realpathSync(fileURLToPath(new URL("../", import.meta.url))) + "/";
const tmp = realpathSync(os.tmpdir());
const requested = options.get("--workspace");
const fullLiveRoot = path.join(repo, "data", "adpilot-ios.full-live");
if (!requested && mode === "full-live") {
  const parent = path.dirname(fullLiveRoot);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  if (realpathSync(parent) !== parent) throw new Error("The local data directory must stay inside this checkout.");
  mkdirSync(fullLiveRoot, { recursive: true, mode: 0o700 });
  if (realpathSync(fullLiveRoot) !== fullLiveRoot) throw new Error("The full live workspace cannot be a symbolic link.");
}
const root = requested ? realpathSync(requested)
  : mode === "full-live" ? fullLiveRoot : mkdtempSync(path.join(tmp, "adpilot-ios."));
const allowedTemporaryRoots = [tmp, realpathSync("/tmp"), realpathSync("/var/tmp")];
const db = path.join(root, "db");
const app = path.join(root, "app");
const validWorkspace = root === fullLiveRoot && mode === "full-live" ||
  allowedTemporaryRoots.includes(path.dirname(root)) && path.basename(root).startsWith("adpilot-ios.");
const seeded = existsSync(db);
if (!validWorkspace || requested && !seeded || seeded && (
    realpathSync(db) !== db || !existsSync(path.join(db, "ios-fixture.json")) || realpathSync(app) !== app
)) {
  throw new Error("Choose a complete isolated AdPilot iOS test workspace printed by this launcher.");
}
mkdirSync(app, { recursive: true });
const isolated = { PATH: process.env.PATH, TMPDIR: root };
const copy = spawnSync("rsync", ["-a", "--exclude=.git", "--exclude=.next", "--exclude=node_modules", "--exclude=.env*",
  "--exclude=data", "--exclude=benchmarks/creative/output*", "--exclude=ios", repo, app + "/"], { env: isolated, stdio: "inherit" });
if (copy.status !== 0) throw new Error("Could not copy the repository into the isolated workspace.");
if (!existsSync(path.join(app, "node_modules"))) symlinkSync(path.join(repo, "node_modules"), path.join(app, "node_modules"), "dir");
if (!seeded) {
  const seed = spawnSync(process.execPath, ["scripts/fixtures/ios-local-seed.mjs", db], {
    cwd: app, stdio: "inherit",
    env: { ...isolated,
      ADPILOT_TEST_APPROVE_MEDIA: ["workflow", "image", "full-live"].includes(mode) ? "1" : "0",
      ADPILOT_TEST_SEED_PREVIEW: mode === "full-live" ? "0" : "1",
    },
  });
  if (seed.status !== 0) throw new Error("Could not seed the local test database.");
}
if (!statSync(db).isDirectory()) throw new Error("Local fixture database is unavailable.");

const ledger = path.join(root, "full-live-budget.sqlite");
if (mode === "full-live") {
  if (existsSync(ledger) && realpathSync(ledger) !== ledger) throw new Error("The budget ledger cannot be a symbolic link.");
  const { prepareFullLiveLedger, fullLiveBudget } = await import("./fixtures/ios-full-live-ledger.mjs");
  prepareFullLiveLedger(ledger);
  const budget = fullLiveBudget(ledger);
  console.log(`Full live budget available: $${budget.remainingUsd.toFixed(4)} of $1.00`);
  console.log(`Provider usage ledger: ${ledger}`);
}
console.log(`Local backend: http://127.0.0.1:${port}`);
console.log(`Local test directory: ${root}`);
console.log({
  "full-live": "Mode: FULL LIVE — real Luna and Sunburst, shared $1.00 ceiling.",
  live: "Mode: LIVE AI — Luna text only, $0.10 authorized ceiling.",
  fixture: "Mode: FIXTURE — recorded replies, no provider calls.",
  workflow: "Mode: WORKFLOW — recorded replies and mocked ad images.",
  image: "Mode: LIVE IMAGE CHECK — recorded replies and one Sunburst reference edit at the $0.25 test quote.",
}[mode]);
console.log("Local test accounts: business@adpilot.test and personal@adpilot.test. Test password: LocalDemo123!");
const launcher = {
  live: "ios-live-provider.mjs",
  "full-live": "ios-full-live-provider.mjs",
}[mode] ?? "ios-local-provider.mjs";
const revision = mode === "full-live"
  ? spawnSync(process.execPath, [path.join(app, "scripts/ios-local-source-revision.mjs")], { env: isolated, encoding: "utf8" })
  : null;
if (revision && (revision.status !== 0 || !/^[a-f0-9]{64}$/.test(revision.stdout))) {
  throw new Error("Could not verify the Full Live backend source copy.");
}
function keychainValue(service) {
  const result = spawnSync("security", ["find-generic-password", "-a", os.userInfo().username, "-s", service, "-w"], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
}
const metaEnv = {};
for (const [service, name] of [
  ["AD Pilot Meta App ID", "META_APP_ID"],
  ["AD Pilot Meta App Secret", "META_APP_SECRET"],
  ["AD Pilot Meta Configuration ID", "META_CONFIGURATION_ID"],
  ["AD Pilot Meta Public Origin", "META_PUBLIC_ORIGIN"],
]) {
  const value = keychainValue(service);
  if (value) metaEnv[name] = value;
}
const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", String(port), "--webpack"], {
  cwd: app, stdio: "inherit",
  env: {
    ...isolated, ...metaEnv, NEXT_TELEMETRY_DISABLED: "1", ADPILOT_PGLITE_DIR: db, ADPILOT_LOCAL_TEST_MODE: mode,
    OPENAI_AGENT_MODEL: "gpt-6-luna", OPENAI_API_KEY: authorization ? process.env.OPENAI_API_KEY.trim() : "local-fixture-only",
    ...(mode === "live" ? { ADPILOT_LOCAL_AI_APPROVAL: "0.10", ADPILOT_LOCAL_AI_LEDGER: path.join(root, "luna-budget") }
      : { ADPILOT_REFERENCE_IMAGE_EDITS: "1",
          ...(["workflow", "full-live"].includes(mode) ? { ADPILOT_SUNBURST_TEXT_IMAGES: "1" } : {}),
          ...(mode === "full-live" ? { ADPILOT_REFERENCE_IMAGE_PROVIDER: "openai", ADPILOT_LOCAL_AI_APPROVAL: "1.00", ADPILOT_NATIVE_ASSISTANT_TOOLS: "1",
            ADMIN_EMAILS: "business@adpilot.test",
            ADPILOT_LOCAL_FULL_LIVE_LEDGER: ledger, ADPILOT_LOCAL_SOURCE_REVISION: revision.stdout } : {}),
          ...(mode === "image" ? { ADPILOT_LOCAL_IMAGE_APPROVAL: "0.25", ADPILOT_LOCAL_IMAGE_SLOT: path.join(root, "sunburst-reservation") } : {}),
        }),
    NODE_OPTIONS: "--import=" + path.join(app, "scripts/fixtures", launcher),
  },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => next.kill(signal));
next.once("error", () => { process.exitCode = 1; });
next.once("exit", (code) => { process.exitCode = code ?? 0; });
