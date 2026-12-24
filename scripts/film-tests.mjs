import "./film-offline.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import ffmpeg from "ffmpeg-static";
const { reviewFilm, assertApproved, compileFilm, aiFilm, MissingMedia } =
  await import("../src/lib/media/film-plan.ts");
const { localFilm } = await import("../src/lib/media/film-local.ts");
const { renderStudio } = await import("../src/lib/media/studio-render.ts");
const { inspectFilm } = await import("../src/lib/media/film-export.ts");
const { scoreFilm } = await import("../src/lib/media/film-audio.ts");
const { videoSpec } = await import("../src/lib/media/video-options.ts");
const workspace = "local-test-only";
const photo = {
  id: "pack",
  kind: "photo",
  bytes: await readFile("benchmarks/creative/operator/perfume-bottle.png"),
  protected: ["brand"],
  cleared: true,
  workspace,
  provenance: "repository test photo",
};
const b = {
  request: "one",
  workspace,
  brand: "Workshop",
  subject: "sculpted glass",
  identity: "amber",
  audience: "collectors",
  objective: "View the design",
  previous: [],
  colors: ["#13081b", "#8c5294"],
  direction: "glass edge reveal",
  music: true,
  effects: true,
  copy: {
    brief: "إعلان لمنتج V2",
    hero: "تصميم Amber",
    preview: "معاينة",
    action: "جرّبه الآن",
  },
};
const t = localFilm(b, [photo]);
const job = {
  workspace,
  timeline: t,
  approval: reviewFilm(t).approval,
  assets: [photo],
  format: "film-v1",
};
const g = {
  ...b,
  direction: "motion graphics, lines of sound",
  copy: { hook: "صوت Studio 2", action: "استمع الآن" },
};
const mock = (x) => async () => ({
  choices: [{ message: { content: JSON.stringify(x) }, finish_reason: "stop" }],
});
test("approved scenes reuse the executed result and original input", () => {
  assertApproved(job);
  assert.deepEqual(
    t.scenes.map((s) => s.layer),
    ["input", "hero", "gallery", "close"],
  );
  assert.deepEqual(t.scenes[2].uses, [1]);
  assert.equal(t.scenes[1].transition, "edge");
  assert.equal(t.scenes[1].text, b.copy.hero);
  assert.equal(t.scenes[1].events[0].frame, t.scenes[1].from + 9);
  assert.equal(t.scenes.at(-1).to, 240);
});
test("product-only film stays on the subject with no software layer", () => {
  const direct = localFilm(
    {
      ...b,
      direction: "macro facet",
      copy: { hero: "مجموعة V2", action: "اطلب الآن" },
    },
    [photo],
  );
  assert.deepEqual(
    direct.scenes.map((s) => s.layer),
    ["detail", "hero", "hero"],
  );
  assert.ok(direct.scenes.every((s) => s.source === photo.id));
});
test("cannot claim a third result, omit a required line or show a premature gallery", () => {
  assert.throws(
    () => compileFilm({ ...b, offerVariants: [{}, {}, {}] }, [photo], t),
    /missing design/,
  );
  assert.throws(
    () =>
      compileFilm(
        { ...b, copy: { ...b.copy, missing: "missing" } },
        [photo],
        t,
      ),
    /missing approved/,
  );
  assert.throws(
    () =>
      compileFilm(b, [photo], { ...t, scenes: [{ ...t.scenes[2], from: 0 }] }),
    /missing design/,
  );
  assert.throws(
    () => localFilm({ ...b, previous: [t.concept] }, [photo]),
    /repeated/,
  );
});
test("approval binds workspace, media bytes, rights and exact sequence", () => {
  assert.throws(() => assertApproved({ ...job, workspace: "elsewhere" }));
  for (const changes of [
    { bytes: Buffer.from("replaced") },
    { workspace: "other" },
    { cleared: false },
    { matte: Buffer.from("bad") },
    { visualReview: "rejected" },
  ])
    assert.throws(() =>
      assertApproved({ ...job, assets: [{ ...photo, ...changes }] }),
    );
  const altered = structuredClone(t);
  altered.scenes[1].from++;
  assert.throws(() => assertApproved({ ...job, timeline: altered }));
  assert.throws(() => compileFilm(b, [photo], altered), /overlapping/);
});
test("director accepts a novel service without assets and blocks invented footage", async () => {
  const { concept, proof, approach, tempo, scenes } = localFilm(g, []);
  const dec = { concept, proof, approach, tempo, scenes };
  const model = await aiFilm(g, [], "gpt-4o-mini", async (req) => {
    assert.equal(JSON.stringify(req).includes(workspace), false);
    return mock(dec)();
  });
  assert.equal(model.origin, "mock");
  const draft = await aiFilm(
    { ...g, copy: {} },
    [],
    "gpt-4o-mini",
    mock({
      ...dec,
      proposedCopy: [
        { key: "hook", text: "وتر" },
        { key: "action", text: "استمع الآن" },
      ],
    }),
  );
  assert.equal(draft.scenes[0].text, "وتر");
  for (const kind of [
    "photo",
    "footage",
    "design",
    "generated-image",
    "generated-video",
  ]) {
    const needed = structuredClone(dec);
    needed.scenes[0].source = "need:" + kind;
    await assert.rejects(
      aiFilm(g, [], "gpt-4o-mini", mock(needed)),
      (e) => e instanceof MissingMedia && e.plan[0].medium === kind,
    );
  }
  await assert.rejects(
    aiFilm(g, [], "gpt-4o-mini", async () => ({ choices: [] })),
  );
});
test("quality screening fails closed and flags sustained unintended stills", () => {
  const pixels = Buffer.alloc(96 * 170 * 240);
  assert.throws(() => inspectFilm(pixels, t), /Dark/);
  pixels.fill(110);
  assert.ok(inspectFilm(pixels, t).length > 0);
  for (let f = 0; f < 240; f++)
    pixels.fill(0, 96 * 170 * f, 96 * 170 * f + 480);
  assert.throws(() => inspectFilm(pixels, t), /padded/);
  assert.throws(() => inspectFilm(Buffer.alloc(4), t), /Incomplete/);
  assert.equal(
    scoreFilm({
      ...t,
      brief: { ...b, music: false },
      scenes: t.scenes.map((s) => ({ ...s, events: [] })),
    }).some(Boolean),
    false,
  );
});
test("original basic job renders with its original price and duration guard", async () => {
  const spec = {
    businessId: randomUUID(),
    headline: "مجموعة V2",
    offer: "",
    cta: "اطلب الآن",
    prompt: "glass product",
    duration: 5,
    resolution: "720p",
    aspect: "9:16",
    audio: false,
    tier: "basic",
    references: [randomUUID()],
  };
  assert.throws(() => videoSpec({ ...spec, duration: 8 }));
  const s = videoSpec(spec);
  assert.equal(s.usd, 0);
  const old = await renderStudio(s, null, "Workshop", null, photo.bytes, false);
  assert.equal(old.toString("ascii", 4, 8), "ftyp");
});
test("real local MP4 take preserves frames and mixed Arabic copy, never self-approves", async () => {
  const bytes = spawnSync(
    ffmpeg,
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=270x480:r=30:d=4",
      "-c:v",
      "libx264",
      "-movflags",
      "frag_keyframe+empty_moov",
      "-f",
      "mp4",
      "pipe:1",
    ],
    { maxBuffer: 5000000 },
  ).stdout;
  const clip = {
    ...photo,
    bytes,
    frames: 120,
    kind: "footage",
    visualReview: "accepted",
  };
  const graphics = localFilm(g, []);
  const idea = {
    ...graphics,
    scenes: graphics.scenes.map((s, i) =>
      i ? { ...s, from: 45 } : { ...s, to: 45, layer: "take", source: clip.id },
    ),
  };
  const timeline = compileFilm(g, [clip], idea);
  assert.throws(() =>
    compileFilm(g, [{ ...clip, visualReview: "pending" }], idea),
  );
  const rendered = await renderStudio({
    ...job,
    timeline,
    assets: [clip],
    approval: reviewFilm(timeline).approval,
  });
  assert.equal(rendered.review.status, "needs-visual-review");
  assert.equal(rendered.review.frames, 240);
});

const { painter } = await import("../src/lib/media/film-paint.ts");
const { directorRequest, resumeFilm } = await import(
  "../src/lib/media/film-plan.ts"
);
const { sourceFrames, verifyAction } = await import(
  "../src/lib/media/film-source.ts"
);
const duo = {
  ...b,
  direction:
    "Show the movement in the supplied video then end on the supplied photo",
  copy: { hero: "Product", action: "Discover" },
};
const clip24 = {
  ...photo,
  id: "raw",
  kind: "footage",
  visualReview: "accepted",
  frames: 999,
  action: { start: 65, end: 115, key: 104, description: "verified turn" },
  bytes: spawnSync(
    ffmpeg,
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=180x320:r=24:d=5",
      "-c:v",
      "libx264",
      "-movflags",
      "frag_keyframe+empty_moov",
      "-f",
      "mp4",
      "pipe:1",
    ],
    { maxBuffer: 3000000 },
  ).stdout,
};
test("honors action, then still in both orders and verifies actual duration at 30fps", () => {
  assert.equal(sourceFrames(clip24).frames, 150);
  const a = localFilm(duo, [clip24, photo]),
    c = localFilm(duo, [photo, clip24]);
  assert.deepEqual(a.scenes, c.scenes);
  const take = a.scenes[0];
  assert.equal(take.layer, "take");
  assert.equal(a.scenes.at(-1).source, photo.id);
  assert.ok(take.inFrame <= 65 && take.inFrame + take.to >= 115);
  assert.equal(take.events[0].frame, 104 - take.inFrame);
  assert.throws(
    () => verifyAction(clip24, take, Buffer.alloc(96 * 170 * 240)),
    /survive/,
  );
  assert.throws(
    () =>
      compileFilm(duo, [clip24, photo], {
        ...a,
        scenes: [{ ...take, inFrame: 88 }, ...a.scenes.slice(1)],
      }),
    /action missing/,
  );
  for (const invalid of [
    { visualReview: "rejected" },
    { action: { ...clip24.action, end: 151 } },
    { bytes: Buffer.from("bad") },
  ]) {
    assert.throws(
      () => localFilm(duo, [photo, { ...clip24, ...invalid }]),
      MissingMedia,
    );
  }
  assert.throws(() => localFilm(duo, [photo]), MissingMedia);
  assert.throws(() => localFilm(duo, [clip24]), MissingMedia);
});
test("identical metadata with changed pixels changes a real low-detail image part", async () => {
  const body = (a) =>
    directorRequest(
      { ...b, previous: ["secret@example.com"] },
      [a],
      "gpt-4o-mini",
    );
  const original = body(photo),
    changed = body({
      ...photo,
      bytes: await readFile("benchmarks/creative/operator/second-product.png"),
    });
  const url = (x) =>
    x.messages[1].content.find((i) => i.type === "image_url").image_url.url;
  assert.match(url(original), /^data:image\/jpeg;base64,/);
  assert.notEqual(url(original), url(changed));
  assert.ok(!JSON.stringify(original).includes("secret@example.com"));
  assert.throws(() => body({ ...photo, cleared: false }));
  assert.throws(() => body({ ...photo, workspace: "other" }));
  assert.throws(
    () => directorRequest(b, [photo], "gpt-4o-mini", "model"),
    /consent/,
  );
  assert.equal(
    body({ ...photo, visualReview: "rejected" }).messages[1].content.length,
    1,
  );
  const seq = body(clip24).messages[1].content;
  assert.equal(seq.filter((x) => x.type === "image_url").length, 3);
  assert.deepEqual(
    seq
      .slice(1)
      .filter((x) => x.type === "text")
      .map((x) => JSON.parse(x.text).frame),
    [65, 104, 114],
  );
});
test("unverified isolation keeps the entire photo, unused bytes are never decoded by painter", async () => {
  for (const name of ["second-product", "perfume-bottle"]) {
    const product = {
      ...photo,
      bytes: await readFile("benchmarks/creative/operator/" + name + ".png"),
    };
    const assets = [
      product,
      { ...photo, id: "unused", bytes: Buffer.from("deliberately unusable") },
    ];
    const direct = localFilm({ ...duo, direction: "soft lighting" }, assets);
    const p = await painter(direct, assets);
    await p.paint(24);
    assert.ok([...p.flags].some((s) => s.includes("full photograph")));
    const strict = localFilm(
      { ...duo, direction: "transparent background" },
      assets,
    );
    await assert.rejects(painter(strict, assets), MissingMedia);
  }
});
test("actual workshop needs a shot, explicit graphics remain opt-in", () => {
  const service = {
    ...g,
    direction: "ورّيني الفني وهو بيركّب الشاشة بمحلي، واختم بحجز موعد",
  };
  assert.throws(
    () => localFilm(service, []),
    (e) => e instanceof MissingMedia && e.request.seconds === 5,
  );
  assert.throws(() => compileFilm(service, [], localFilm(g, [])), MissingMedia);
  assert.ok(
    localFilm({ ...g, direction: "موشن جرافيك" }, []).scenes.every(
      (s) => s.layer === "graphic",
    ),
  );
});
test("mock stop round-trips proposed copy and requires review after attaching a take", async () => {
  const plan = localFilm(duo, [clip24, photo]);
  const reply = {
    ...plan,
    scenes: plan.scenes.map((s, i) =>
      i ? s : { ...s, source: "need:footage" },
    ),
    proposedCopy: Object.entries(duo.copy).map(([key, text]) => ({
      key,
      text,
    })),
  };
  let pending;
  await assert.rejects(
    aiFilm({ ...duo, copy: {} }, [photo], "gpt-4o-mini", mock(reply)),
    (e) => {
      pending = JSON.parse(JSON.stringify(e));
      return e instanceof MissingMedia;
    },
  );
  assert.deepEqual(pending.draft.brief.copy, duo.copy);
  const result = resumeFilm(pending, [photo, clip24], clip24.id);
  assert.equal(result.approved, false);
  assert.equal(result.timeline.origin, "mock");
  assert.equal(result.timeline.scenes.at(-1).text, duo.copy.action);
});
test("gallery accepts only distinct reviewed designs and reuses the exact three", () => {
  const assets = [1, 2, 3].map((i) => ({
    ...photo,
    kind: "design",
    visualReview: "accepted",
    id: "design" + i,
    bytes: Buffer.from("plan-only " + i),
    composition: "composition " + i,
    visibleAction: "material " + i,
  }));
  const choices = {
    ...b,
    direction: "approved designs",
    offerVariants: [{}, {}, {}],
    copy: { choices: "اختر التصميم", action: "اختر الآن" },
  };
  const plan = localFilm(choices, assets);
  assert.deepEqual(
    plan.scenes.find((s) => s.layer === "gallery").uses,
    [0, 1, 2],
  );
  assert.throws(
    () =>
      localFilm(
        choices,
        assets.map((a) => ({ ...a, visibleAction: "same" })),
      ),
    MissingMedia,
  );
  assert.throws(
    () =>
      localFilm(
        choices,
        assets.map((a) => ({ ...a, bytes: photo.bytes })),
      ),
    MissingMedia,
  );
});
