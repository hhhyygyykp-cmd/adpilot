import "./film-offline.mjs";
import sharp from "sharp";
import path from "node:path";
import fs from "node:fs/promises";
const { reviewFilm, digest, executionPlan } = await import(
  "../src/lib/media/film-plan.ts"
);
const { localFilm } = await import("../src/lib/media/film-local.ts");
const { renderStudio } = await import("../src/lib/media/studio-render.ts");

const [kit, config, out, ...ids] = process.argv.slice(2);
const { cases } = JSON.parse(await fs.readFile(path.join(kit, "briefs.json")));
const { mattes, colors, others = [] } = JSON.parse(await fs.readFile(config));
await fs.mkdir(out, { recursive: true });
for (const c of [...cases, ...others]) {
  if (ids.length && !ids.includes(c.id)) continue;
  if (!/^[\w-]+\.mp4$/.test(c.output)) throw Error("Unsafe output");
  const name = path.join(out, c.output.slice(0, -4));
  const assets = [];
  if (c.asset) {
    if (!/^inputs\/[\w-]+\.png$/.test(c.asset))
      throw Error("Only original PNG assets");
    const bytes = await fs.readFile(path.join(kit, c.asset));
    const { width, height } = await sharp(bytes).metadata();
    const mask = mattes[c.asset];
    if (mask && !/^[MLHVQCZ0-9 .,-]+$/i.test(mask))
      throw Error("Unexpected contour");
    const matte = mask
      ? await sharp(
          Buffer.from(
            `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><path fill="white" d="${mask}"/></svg>`,
          ),
        )
          .png()
          .toBuffer()
      : undefined;
    assets.push({
      workspace: "offline",
      id: "source",
      kind: "photo",
      protected: c.protected,
      bytes,
      matte,
      provenance: c.asset,
      cleared: true,
    });
  }
  const b = {
    workspace: "offline",
    request: c.id,
    brand: c.advertiser,
    subject: c.subject || c.protected.join(", "),
    audience: c.audience || "Arabic-speaking buyers",
    objective: c.intent,
    identity: c.identity || c.advertiser,
    direction: c.direction || c.directions.map((v) => v.art).join(" / "),
    previous: [],
    copy: { ...c.copy },
    colors: colors[c.id] || c.colors,
    illustrations: c.illustrations,
    music: true,
    effects: true,
    offerVariants: c.directions,
  };
  c.directions?.forEach((v, i) => (b.copy["variant" + i] = v.title));
  const timeline = localFilm(b, assets);
  const preview = reviewFilm(timeline);
  await fs.writeFile(
    name + ".timeline.json",
    JSON.stringify(timeline, null, 2),
  );
  await fs.writeFile(
    name + ".plan.json",
    JSON.stringify(
      {
        category: c.category,
        concept: preview.concept,
        proof: preview.proof,
        execution: executionPlan(assets, timeline),
      },
      null,
      2,
    ),
  );
  if (c.planOnly) continue;
  const started = Date.now();
  const result = await renderStudio({
    format: "film-v1",
    workspace: "offline",
    timeline,
    assets,
    approval: preview.approval,
  });
  await fs.writeFile(name + ".mp4", result.mp4);
  for (const design of result.designs)
    await fs.writeFile(name + "-" + design.i + ".png", design.png);
  const receipt = {
    ...result.review,
    approval: preview.approval,
    sha256: digest(result.mp4),
    seconds: (Date.now() - started) / 1000,
  };
  await fs.writeFile(name + ".review.json", JSON.stringify(receipt, null, 2));
  console.log(c.id, receipt);
}
