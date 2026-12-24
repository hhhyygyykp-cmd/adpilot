import "./film-loader.mjs";
import { framing } from "./director-framing.mjs";
import {
  readFile,
  writeFile,
  rm,
  mkdtemp,
  realpath,
  symlink,
} from "node:fs/promises";
import { serialize, deserialize } from "node:v8";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
const { decide } = await import("./director-model.mjs");
const { visibleEvidence } = await import("../src/lib/media/film-source.ts");
const { conceptRequest } = await import("../src/lib/media/film-concept.ts");
const { compileTreatment, signature } = await import(
  "../src/lib/media/director-plan.ts"
);
const exec = promisify(execFile);
import { pathToFileURL } from "node:url";
// Only a developer-hosted grant or a trusted injected adapter can select remote tools.
export async function executeDirector(scratch, remote) {
  const job = deserialize(await readFile(join(scratch, "request.bin")));
  const { brief, assets, narration, history, edit, parent, replay } = job;
  const { identity } = await import("./director-grant.mjs");
  const fingerprint = identity(job);
  // A local preview remains private even when the surrounding service has keys.
  // Only the staging operator can explicitly inject the approved provider.
  if (
    remote &&
    (remote.workspace !== brief.workspace ||
      remote.request !== brief.request ||
      assets.some((a) => !a.allowDirector || a.workspace !== brief.workspace) ||
      narration ||
      ((history.length || parent || edit) && remote.allowHistory !== true))
  )
    throw Error("External review not authorized");
  const stage = async (status) => writeFile(join(scratch, "step"), status);
  const submit = async ({ mp4, ...result }) => {
    if (mp4) await writeFile(join(scratch, "result.mp4"), mp4, { mode: 0o600 });
    return writeFile(
      join(scratch, "output.json"),
      JSON.stringify({ ...result, fingerprint }),
      { mode: 0o600 },
    );
  };
  const { produce } = await import("./director-production.mjs");
  const old = edit || replay ? [] : history;
  const receipts = [];
  // The inventory only grows as approved artwork is appended. Reuse its
  // inspected views across stages and keep the exact text/image ordering.
  const cache = new WeakMap(), bounds = new WeakMap();
  let description;
  const describe = () => {
    if (!description || description.length !== assets.length + 1) {
      const parts = conceptRequest(brief, assets, "gpt-5.4",
        remote ? "external" : "offline").messages[1].content;
      description = [];
      let views;
      for (const part of parts) {
        if (part.type === "text") {
          const index = description.length - 1;
          description.push(JSON.parse(part.text));
          if (index >= 0) {
            views = [];
            cache.set(assets[index], views);
          }
        } else if (views) views.push(part.image_url.url);
      }
    }
    return description;
  };
  const preview = a => cache.get(a) ?? visibleEvidence(a).map(x => x.url);
  const save = async (a) =>
    writeFile(join(scratch, a.id + ".png"), a.bytes, {
      flag: "wx",
      mode: 0o600,
    });
  async function tool(stage, prompt, data, images) {
    for (const [i, asset] of assets.entries()) {
      if (!bounds.has(asset)) bounds.set(asset, await framing(asset));
      Object.assign(data.available[i], bounds.get(asset));
    }
    const answer = await decide({
      stage,
      ids: assets.map((a) => a.id),
      prompt,
      context: data,
      images,
      remote,
      localToken: process.env.DIRECTOR_TOKEN,
    });
    receipts.push({ stage, answer });
    return answer;
  }
  async function render(treatment) {
    await writeFile(
      join(scratch, "planned.json"),
      JSON.stringify({ treatment, receipts }),
      { mode: 0o600 },
    );
    const dir = await realpath(await mkdtemp(join(tmpdir(), "edit-")));
    try {
      await writeFile(
        join(dir, "work.bin"),
        serialize({
          brief,
          assets,
          narration,
          treatment,
          old,
          mode: remote ? "model" : "local-model",
        }),
        { mode: 0o600 },
      );
      await symlink(resolve("assets"), join(dir, "assets"), "dir");
      const root = await realpath(process.cwd()),
        entry = resolve("scripts/director-render.mjs");
      const linux = process.platform === "linux";
      if (!linux && process.platform !== "darwin") throw Error("Unsupported render platform");
      const paths = [dir, root, process.execPath];
      if (!linux && paths.some((x) => !/^[a-zA-Z0-9_./ -]+$/.test(x)))
        throw Error("Unsafe job directory");
      const policy =
        '(version 1)(deny default)(import "system.sb")(allow process*)(allow file-map-executable)(allow sysctl-read)(allow mach-lookup)(allow file-read-metadata)(allow file-read* (subpath "/System")(subpath "/Library/Fonts")(subpath "/usr")(subpath "/dev")(subpath "/private/etc")(subpath "/System/Volumes/Preboot")(subpath "' +
        dir +
        '")(literal "' +
        process.execPath +
        '")' +
        ["node_modules", "src", "scripts", "assets"]
          .map((d) => '(subpath "' + root + "/" + d + '")')
          .join("") +
        '(literal "' +
        root +
        '/package.json"))(allow file-write* (subpath "' +
        dir +
        '")(literal "/dev/null"))(deny network*)';
      await exec(
        linux ? resolve("node_modules/.cache/director/isolate") : "/usr/bin/sandbox-exec",
        linux ? [process.execPath, entry] : [
          "-p",
          policy,
          process.execPath,
          "--max-old-space-size=768",
          "--experimental-strip-types",
          entry,
        ],
        {
          cwd: dir,
          timeout: 240000,
          maxBuffer: 1024 * 128,
          env: {
            PATH: "/usr/bin:/bin",
            HOME: dir,
            TMPDIR: dir,
            NODE_NO_WARNINGS: "1",
            VIPS_CONCURRENCY: "2",
            FONTCONFIG_PATH: "/etc/fonts",
          },
        },
      );
      const report = JSON.parse(
        await readFile(join(dir, "result.json"), "utf8"),
      );
      const imgs = await Promise.all(
        report.frames.map(
          async (_, j) =>
            "data:image/jpeg;base64," +
            (
              await readFile(
                join(dir, "frame" + String(j + 1).padStart(2, "0") + ".jpg"),
              )
            ).toString("base64"),
        ),
      );
      return { report, imgs, mp4: await readFile(join(dir, "preview.mp4")) };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  await produce({
    brief,
    assets,
    history,
    parent,
    edit,
    replay,
    remote,
    tool,
    stage,
    render,
    submit,
    save,
    preview,
    describe,
    receipts,
    sign: signature,
    validate: (t, prior) =>
      compileTreatment(
        brief,
        assets,
        t,
        prior,
        remote ? "model" : "local-model",
      ),
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const scratch = process.argv[2];
  try {
    await executeDirector(scratch);
  } catch (e) {
    const error = String(e.stderr || e.stack || "").slice(0, 1200);
    await writeFile(join(scratch, "failure.txt"), error, { mode: 0o600 });
    process.exitCode = 1;
  }
}
