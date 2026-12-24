import "./film-offline.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import Ajv from "ajv";
const { reviewStudioDraft } = await import("../src/lib/media/film-studio.ts");
const { cameraPath } = await import("../src/lib/media/film-paint.ts");
const { aiFilm, MissingMedia, directorRequest } = await import(
  "../src/lib/media/film-plan.ts"
);
const { videoSpec } = await import("../src/lib/media/video-options.ts");
const workspace = randomUUID();
const a = {
  workspace,
  id: "A1",
  kind: "photo",
  protected: [],
  allowDirector: true,
  cleared: true,
  visualReview: "accepted",
  provenance: "offline",
  bytes: await readFile("benchmarks/creative/operator/second-product.png"),
};
const brief = {
  workspace,
  request: "offline",
  brand: "test",
  subject: "",
  identity: "",
  audience: "",
  objective: "",
  independent: true,
  graphics: true,
  locale: "ar",
  direction: "اعرض القطعة",
  previous: ["must stay local"],
  colors: [],
  copy: {},
  music: true,
  effects: true,
};
const mock = {
  strategy: {
    product: "test",
    audience: "test",
    goal: "test",
    hook: "test",
    message: "test",
    mutedStory: "test",
    identity: "test",
    score: "ambient",
    music: "test",
    palette: ["#445566", "#112233"],
  },
  proposedCopy: [{ key: "action", text: "اطلب الآن" }],
  concept: "technical contract check",
  proof: "test only proof",
  approach: "test",
  tempo: 87,
  scenes: [
    {
      from: 0,
      to: 240,
      layer: "hero",
      source: "A1",
      copy: "action",
      transition: "cut",
      cue: "click",
      light: "metal",
      move: "steady",
      purpose: "contract check",
      x: 0.5,
      height: 0.6,
      inFrame: 0,
      curves: [],
      direction: {
        camera: "test",
        environment: "test",
        subjectMotion: "test",
        lighting: "test",
        continuity: "test",
        localWork: "test",
        edit: "test",
        cueFrame: 75,
        requires: "flat",
        imagePrompt: "",
        videoPrompt: "",
      },
    },
  ],
};
function send(data) {
  return async (body) => {
    const schema = body.response_format.json_schema.schema;
    const validate = new Ajv().compile(schema);
    assert.ok(validate(data), JSON.stringify(validate.errors));
    assert.equal(body.store, false);
    assert.equal(body.messages[1].content.length, 3);
    assert.ok(!JSON.stringify(body).includes("must stay local"));
    return {
      choices: [
        { finish_reason: "stop", message: { content: JSON.stringify(data) } },
      ],
    };
  };
}
const run = (data) => aiFilm(brief, [a], "gpt-4o-mini", send(data), "mock");
test("independent director contract; bind palette, text and absolute cue", async () => {
  const t = await run(mock);
  assert.equal(t.scenes[0].events[0].frame, 75);
  assert.deepEqual(t.brief.colors, mock.strategy.palette);
  assert.throws(
    () =>
      directorRequest(
        brief,
        [{ ...a, allowDirector: false }],
        "gpt-4o-mini",
        "model",
      ),
    /consent/,
  );
  const bad = structuredClone(mock);
  bad.scenes[0].direction.cueFrame = 240;
  await assert.rejects(run(bad), /timing/);
});
test("never simulate perspective or action on a flat still", async () => {
  for (const requires of ["perspective", "physical", "proof"]) {
    const data = structuredClone(mock);
    data.scenes[0].direction.requires = requires;
    await assert.rejects(
      run(data),
      (err) =>
        err instanceof MissingMedia &&
        err.request.source === "need:footage" &&
        err.request.shot.includes("240"),
    );
  }
});
test("generation manifests require dedicated prompts, stay unapproved, never use purpose as a prompt", async () => {
  for (const medium of ["image", "video"]) {
    const data = structuredClone(mock),
      s = data.scenes[0];
    s.source = "need:generated-" + medium;
    s.layer = medium === "image" ? "hero" : "take";
    await assert.rejects(run(data), /provider prompt/);
    const prompt = "A synthetic background for a contract test only.";
    s.direction[medium + "Prompt"] = prompt;
    await assert.rejects(
      run(data),
      (e) =>
        e instanceof MissingMedia &&
        e.plan[0].acquisition.input.prompt === prompt &&
        e.plan[0].acquisition.approvalRequired &&
        !e.draft.approved,
    );
  }
});
test("glide, track, rise and hold have distinct positions, continuous end and seek-independent ease", () => {
  const pose = (move) =>
    cameraPath([
      { layer: "hero", source: "A", from: 0, to: 152, move },
      { layer: "hero", source: "A", from: 152, to: 240, move: "steady" },
    ]);
  const [first, last] = pose("glide");
  assert.equal(first(151).x - first(0).x, 88);
  assert.deepEqual(last(0), first(151));
  assert.deepEqual(last(87), last(0));
  assert.equal(pose("track")[0](0).x, 44);
  assert.equal(pose("rise")[0](151).y, -32);
  assert.deepEqual(pose("steady")[0](100), { x: 0, y: 0 });
});
test("mixed restricted text is reported safely to review before transport", async () => {
  for (const prompt of [
    "اعرض المنتج مع عَرْض خاص",
    "اعرض الجهاز ٠٥٠١٢٣٤٥٦٧",
    "أعرض المنتج وعروض الشهر",
    "اعرض المنتج بخصم 30%",
    "اعرض المنتج test@example.com",
  ]) {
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
      references: [],
      clips: [],
    });
    const context = {
      subject: "test",
      goal: "test",
      style: "test",
      previous: 0,
      previousIdea: "",
      avoid: "",
      audience: "test",
    };
    const result = await reviewStudioDraft(
      { spec, context, artwork: false, source: "brief" },
      { cuts: [3, 6] },
      { ...brief, independent: false },
      [],
      {
        mode: "mock",
        model: "offline",
        complete: () => assert.fail("transport"),
      },
    );
    assert.equal(result.status, "needs-review");
    assert.ok(!JSON.stringify(result).includes(prompt));
  }
});

test("a plausible schema with an untimed CTA or only a lit still cannot become a real director result", async () => {
  const { editorialRisks } = await import("../src/lib/media/film-plan.ts");
  const data = structuredClone(mock);
  data.proposedCopy = [
    { key: "line", text: "خطوة أقرب" },
    { key: "cta", text: "اختر الآن" },
  ];
  data.scenes[0].copy = "line";
  assert.deepEqual(editorialRisks(data, ["line", "cta"]), [
    "missing-final-action",
    "unmapped-copy",
    "static-photo-only",
  ]);
  await assert.rejects(
    aiFilm(brief, [a], "gpt-4o-mini", send(data), "model"),
    /missing call to action/,
  );
  await assert.rejects(
    aiFilm(brief, [a], "gpt-4o-mini", send(mock), "model"),
    /insufficient visual progression/,
  );
  const motion = structuredClone(mock);
  motion.scenes[0].move = "glide";
  await assert.rejects(
    aiFilm(brief, [a], "gpt-4o-mini", send(motion), "model"),
    /insufficient visual progression/,
  );
});
