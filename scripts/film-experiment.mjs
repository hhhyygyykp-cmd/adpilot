// Offline transport only. The synthetic replies are test choices, not model outputs.
import "./film-offline.mjs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const { videoSpec } = await import("../src/lib/media/video-options.ts");
const { planShots } = await import("../src/lib/media/shot-plan.ts");
const { draftStudioFilm, renderReviewedFilm } = await import(
  "../src/lib/media/film-studio.ts"
);
const { MissingMedia, executionPlan, digest } = await import(
  "../src/lib/media/film-plan.ts"
);
const [target, settings] = process.argv.slice(2);
const cases = JSON.parse(await readFile(settings, "utf8"));
await mkdir(target, { recursive: true });
for (const sample of cases) {
  const { name, customer, files, reply } = sample;
  assert.match(name, /^[\w-]+$/);
  const workspace = randomUUID();
  const assets = await Promise.all(
    files.map(async (f) => ({
      ...f,
      id: randomUUID(),
      cleared: true,
      workspace,
      visualReview: "accepted",
      bytes: await readFile(f.path),
      provenance: f.provenance,
    })),
  );
  const { brand, prompt, subject, goal, audience, identity, colors } = customer;
  const spec = videoSpec({
    tier: "premium",
    businessId: workspace,
    duration: 8,
    aspect: "9:16",
    resolution: "1080p",
    style: "auto",
    language: "ar",
    audio: false,
    soundtrack: true,
    directed: true,
    smartDirector: true,
    autoNarrate: false,
    prompt,
    headline: "",
    references: assets.filter((a) => a.kind !== "footage").map((a) => a.id),
    clips: assets.filter((a) => a.kind === "footage").map((a) => a.id),
  });
  const context = {
    audience,
    goal,
    subject,
    brand,
    style: identity,
    previous: 0,
    previousIdea: "",
    avoid: "",
  };
  const shots = await planShots(
    spec,
    context,
    { labels: [], category: "", precomposed: false },
    assets.find((a) => a.kind === "photo")?.bytes,
  );
  const save = (ext, value) =>
    writeFile(
      join(target, name + ext),
      Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2),
    );
  await save(".customer.json", customer);
  let calls = 0;
  const director = {
    mode: "mock",
    model: "gpt-4o-mini",
    async complete(body) {
      assert.equal(++calls, 1);
      assert.equal(body.store, false);
      const seen = body.messages[1].content;
      assert.equal(
        seen.filter((f) => f.type === "image_url").length,
        assets.reduce((n, a) => n + (a.kind === "footage" ? 3 : 1), 0),
      );
      const redacted = structuredClone(body);
      let index = 0;
      for (const f of redacted.messages[1].content) {
        if (f.type !== "image_url") continue;
        const bytes = Buffer.from(f.image_url.url.split(",")[1], "base64");
        const suffix = ".evidence-" + ++index + ".jpg";
        await save(suffix, bytes);
        f.image_url.url = name + suffix;
      }
      await save(".director.json", redacted);
      const mock = structuredClone(reply);
      for (const s of mock.scenes)
        if (typeof s.source === "number") s.source = assets[s.source].id;
      await save(".mock.json", mock);
      return {
        choices: [
          { finish_reason: "stop", message: { content: JSON.stringify(mock) } },
        ],
      };
    },
  };
  try {
    const { timeline, review } = await draftStudioFilm(
      {
        spec,
        context,
        artwork: false,
        source: spec.references.length ? "photo" : "brief",
      },
      shots,
      {
        workspace,
        request: name,
        brand,
        subject,
        audience,
        objective: goal,
        colors,
        copy: {},
        music: true,
        effects: true,
      },
      assets,
      director,
    );
    assert.equal(timeline.origin, "mock");
    assert.equal(calls, 1);
    await save(".timeline.json", timeline);
    await save(".execution.json", executionPlan(assets, timeline));
    await save(".review.json", {
      ...review,
      authorization: "Local preview only. No customer or spending approval.",
    });
    if (sample.planOnly) continue;
    const result = await renderReviewedFilm(
      workspace,
      timeline,
      assets,
      review.approval,
    );
    await save(".mp4", result.mp4);
    await save(".qc.json", {
      ...result.review,
      sha256: digest(result.mp4),
      source: timeline.origin,
      technicalOnly: !!sample.technicalOnly,
    });
    console.log(name, result.review);
  } catch (e) {
    if (!(e instanceof MissingMedia) || !sample.expectMissing) throw e;
    await save(".pending.json", e);
    console.log(name, e.request);
  }
}
