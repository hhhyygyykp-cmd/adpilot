// Build the helper once on the host that runs the renderer.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const app = fileURLToPath(new URL("../", import.meta.url));
const target = join(app, "node_modules/.cache/director");

async function build() {
  const linux = process.platform === "linux";
  if (!linux && process.platform !== "darwin")
    throw Error("Director helpers support Linux and macOS");
  await mkdir(target, { recursive: true });
  const dir = await mkdtemp(join(target, "build-"));
  try {
    const name = linux ? "isolate" : "foreground";
    const binary = join(dir, name);
    const args = linux
      ? ["-O2", "-Wall", "-Wextra", "-Werror", "scripts/director-isolate.c"]
      : ["scripts/director-matte.swift"];
    execFileSync(linux ? "gcc" : "swiftc", [...args, "-o", binary], {
      cwd: app, stdio: "inherit", timeout: 120000,
    });
    await rename(binary, join(target, name));
    console.log("Director helper built:", name);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

if (process.argv.length !== 2) throw Error("No arguments expected");
await build();
