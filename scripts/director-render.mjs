// Fixed entry point. No model-authored programs, file names, URLs or ffmpeg options.
import "./film-offline.mjs";
import { writeSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { deserialize } from "node:v8";
import { spawnSync } from "node:child_process";
import { checkCodecs, sentinel } from "./director-smoke.mjs";

const input = await readFile("work.bin");
// Serialized jobs cannot match this private control value. Record only the
// current stage in the temporary probe, never the contents of a real job.
const probing = input.equals(Buffer.from(sentinel));
const mark = name => { if (probing) writeSync(2, "probe-" + name + "\n"); };
mark("ffmpeg-module");
const { default: ffmpeg } = await import("ffmpeg-static");
mark("studio");
const { renderStudio } = await import("../src/lib/media/studio-render.ts");
mark("plan");
const { compileTreatment } = await import("../src/lib/media/director-plan.ts");
const { reviewFilm } = await import("../src/lib/media/film-plan.ts");

if (probing) {
  mark("encode");
  await checkCodecs(ffmpeg);
  process.exit(0);
}
const { brief, assets, treatment, old, narration, mode } = deserialize(input);
const timeline = compileTreatment(brief, assets, treatment, old, mode);
const check = reviewFilm(timeline);
const { mp4, review } = await renderStudio({
  format: "film-v1",
  workspace: brief.workspace,
  timeline,
  assets,
  approval: check.approval,
  narration,
});
await writeFile("preview.mp4", mp4);
const moments = new Set([0, 239]);
for (const s of timeline.scenes) {
  for (const at of [
    s.from + 2,
    s.from + Math.min(17, Math.floor((s.to - s.from) * 0.19)),
    Math.floor((s.from + s.to) / 2),
    s.to - 1,
  ])
    moments.add(at);
}
const sample = [...moments].sort((a, b) => a - b);
const capture = spawnSync(
  ffmpeg,
  [
    "-nostdin",
    "-v",
    "error",
    "-i",
    "preview.mp4",
    "-vf",
    "select=" +
      sample.map((f) => "eq(n\\," + f + ")").join("+") +
      ",scale=288:512",
    "-fps_mode",
    "passthrough",
    "-q:v",
    "2",
    "frame%02d.jpg",
  ],
  { timeout: 18000 },
);
if (capture.status !== 0) throw Error("Review frames unavailable");
await writeFile(
  "result.json",
  JSON.stringify({
    timeline,
    review,
    editorial: check.editorialRisks,
    frames: sample,
  }),
);
