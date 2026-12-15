import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import ffmpeg from "ffmpeg-static";
import sharp from "sharp";

const run = promisify(execFile);
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("./") && !specifier.endsWith(".ts") && context.parentURL?.includes("/src/lib/media/")) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});
const { composeVideoAd } = await import("../src/lib/media/compose-video.ts");
hook.deregister();

test("video uses its bundled fonts and renders literal title and CTA text over moving footage", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-video-test-"));
  try {
    const source = path.join(dir, "source.mp4");
    const output = path.join(dir, "ad.mp4");
    await run(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=180x320:rate=30:duration=5", "-c:v", "libx264", "-threads", "1", source]);
    const footage = await readFile(source);
    const reel = await composeVideoAd({
      footage,
      businessName: "Alain & Partners",
      headline: "مياه العين",
      supportingCopy: "Fresh water, 50% off.",
      offer: "Today’s offer",
      cta: "Shop <today>",
    });
    assert.equal(reel.toString("ascii", 4, 8), "ftyp");
    await writeFile(output, reel);

    const frame = async (time) => {
      const { stdout } = await run(ffmpeg, ["-v", "error", "-ss", time, "-i", output, "-frames:v", "1", "-c:v", "png", "-f", "image2pipe", "-"], {
        encoding: "buffer",
        maxBuffer: 12 * 1024 * 1024,
      });
      return stdout;
    };
    const opening = await frame("0.5");
    const { width, height } = await sharp(opening).metadata();
    assert.deepEqual([width, height], [1080, 1920]);
    const headingStats = async (image) => {
      const region = await sharp(image).extract({left: 60, top: 910, width: 960, height: 150}).png().toBuffer();
      return sharp(region).stats();
    };
    const title = await headingStats(opening);
    assert.ok(title.channels[0].max > 210, "the Arabic title must render on the dark card");
    assert.notDeepEqual(await frame("2"), await frame("3"), "the main footage must retain motion");
    const outro = await headingStats(await frame("7"));
    assert.ok(outro.channels[0].max > 210, "the CTA must render on the outro");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
