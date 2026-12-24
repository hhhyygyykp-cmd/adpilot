import "./film-offline.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const { compileTreatment, revision, signature } = await import(
  "../src/lib/media/director-plan.ts"
);
const { parseConcept } = await import("../src/lib/media/film-concept.ts");
const { decide } = await import("./director-model.mjs");
const brief = {
  workspace: "scope",
  request: "r",
  brand: "test",
  independent: true,
  subject: "",
  identity: "",
  audience: "",
  objective: "",
  locale: "ar",
  direction: "لقطة",
  copy: {},
  previous: [],
  colors: [],
  music: true,
  effects: true,
};
const image = {
  id: "P1",
  workspace: "scope",
  kind: "photo",
  origin: "customer",
  bytes: Buffer.from("test"),
  cleared: true,
  provenance: "unit",
  protected: [],
};
const event = {
  event: "test event",
  asset: "P1",
  effect: "veil",
  camera: "steady",
  light: "fold",
  weight: 2,
  line: "",
  sound: "tone",
};
const t = {
  audience: "unit",
  idea: "technical validation fixture",
  argument: "technical timing exercise",
  question: "",
  closing: "اختبار",
  dark: "#101214",
  accent: "#ffce88",
  tempo: 99,
  events: [event],
};
const build = (x = t, list = [image], history = []) =>
  compileTreatment(brief, list, x, history);
test("director times every event to the final frame and binds the source", () => {
  const v = build({
    ...t,
    events: [event, { ...event, effect: "tide", weight: 3 }],
  });
  assert.deepEqual(
    v.scenes.map((s) => [s.from, s.to]),
    [
      [0, 97],
      [97, 240],
    ],
  );
  assert.equal(v.scenes[1].source, "P1");
  assert.equal(v.scenes[1].text, t.closing);
  assert.throws(() => build({ ...t, events: [{ ...event, asset: "no" }] }));
  assert.throws(() => build(t, [{ ...image, workspace: "other" }]));
  assert.throws(() => build(t, [{ ...image, cleared: false }]));
});
test("no fake evidence or zero-event pack shots", () => {
  assert.throws(() =>
    compileTreatment({ ...brief, requireAction: true }, [image], t, []),
  );
  assert.throws(() => build({ ...t, events: [{ ...event, effect: "clear" }] }));
  assert.throws(() => build({ ...t, question: "?" }));
  assert.throws(() => build({ ...t, closing: "عرض خاص" }));
});
test("new idea cannot just rename a sequence", () => {
  assert.throws(() =>
    build({ ...t, idea: "new name only" }, [image], [signature(t)]),
  );
  assert.throws(() =>
    build(
      {
        ...t,
        idea: "new description",
        events: [{ ...event, event: "same shots" }],
      },
      [image],
      [signature(t)],
    ),
  );
});
test("review changes just the chosen decision and preserves the prior version", () => {
  const next = revision(t, { fix: "contrast", fixIndex: 0, identity: true });
  assert.equal(next.events[0].light, "window");
  assert.equal(t.events[0].light, "fold");
  assert.equal(
    revision(t, { fix: "contrast", fixIndex: 0, identity: false }),
    undefined,
  );
});
test("screened visual descriptions do not authorize offers or contacts", () => {
  const value = {
    audience: "x",
    idea: "x",
    whatViewersShouldUnderstand: "x",
    closingLine: "x",
    beats: [
      {
        visibleEvent: "تُعرض وسيلة الحجز",
        shotDescription: "عرض نظيف للعبوة",
        assetId: "P1",
        sourceMode: "existing",
        screenLine: "",
        soundCue: "",
        change: "distinct-view",
      },
    ],
  };
  assert.deepEqual(parseConcept(value), value);
  for (const closingLine of ["عرض خاص", "عرض نظيف", "name@example.com"])
    assert.throws(() => parseConcept({ ...value, closingLine }));
});
test("Responses tool stage validates the result with no retries (mock)", async () => {
  let calls = 0;
  const input = {
    stage: "screen",
    prompt: "check",
    ids: ["P1"],
    context: { input: [{ language: "ar", constraints: {} }] },
    images: [],
    remote: {
      model: "mock",
      responses: async (body) => {
        calls++;
        assert.equal(body.store, false);
        assert.equal(body.tools[0].strict, true);
        return {
          status: "completed",
          output: [{ type: "function_call", name: "screen", arguments: "{}" }],
        };
      },
    },
  };
  await assert.rejects(decide(input));
  assert.equal(calls, 1);
});
test("queue dispatch protects the paid boundary and download checks ownership", async () => {
  const worker = await readFile("src/lib/media/video-worker.ts", "utf8");
  assert.ok(
    worker.indexOf("return runDirector(") > 0 &&
      worker.indexOf("return runDirector(") <
        worker.indexOf("await submitFalOnce("),
  );
  const route = await readFile(
    "src/app/api/video-studio/director/[id]/route.ts",
    "utf8",
  );
  assert.match(route, /customer_id=\$1 and id=\$2/);
  assert.match(route, /videoResponse\(\s*request/);
});
test("a chosen close-up resolves on the exact original with no lost frames", () => {
  const timeline = build({ ...t, framing: "texture" }, [
    { ...image, matte: Buffer.from("coverage") },
  ]);
  assert.deepEqual(
    timeline.scenes.map((s) => s.layer),
    ["detail", "hero"],
  );
  assert.equal(timeline.scenes[0].to, timeline.scenes[1].from);
  assert.equal(timeline.scenes.at(-1).to, 240);
  assert.throws(() => build({ ...t, closing: "علاج مضمون" }));
});
test("mock Responses round trip checks consent, stage, body and single use", async () => {
  const { openAITools } = await import("./director-tools.mjs");
  let holds = 0,
    bills = 0,
    requests = 0;
  const grant = {
    request: "job",
    workspace: "scope",
    key: "test-only",
    model: "gpt-5.4",
    ceilingMicros: 107000,
    expires: Date.now() + 30000,
    reserve: async (x) => {
      assert.equal(x.stage, "screen");
      holds++;
      return "bound";
    },
    record: async (ticket) => {
      assert.equal(ticket, "bound");
      bills++;
    },
  };
  assert.throws(() => openAITools({ ...grant, expires: 0 }));
  const remote = openAITools(grant);
  assert.throws(() => openAITools(grant));
  const verdict = {
    identity: false,
    readable: true,
    eventsVisible: false,
    continuity: false,
    reason: "inspect",
    fixIndex: 0,
    fix: "none",
  };
  const start = globalThis.fetch;
  try {
    globalThis.fetch = async (url, o) => {
      requests++;
      assert.equal(url, "https://api.openai.com/v1/responses");
      assert.equal(JSON.parse(o.body).service_tier, "default");
      return Response.json({
        status: "completed",
        output: [
          {
            type: "function_call",
            name: "screen",
            arguments: JSON.stringify(verdict),
          },
        ],
      });
    };
    const input = {
      stage: "screen",
      prompt: "review",
      ids: ["P1"],
      context: { input: [{ language: "ar", constraints: {} }] },
      images: [],
      remote,
    };
    await assert.rejects(
      decide({ ...input, images: ["https://example.invalid/private"] }),
    );
    assert.equal(holds, 0);
    assert.deepEqual(await decide(input), verdict);
    await assert.rejects(decide(input));
    assert.deepEqual([holds, bills, requests], [1, 1, 1]);
  } finally {
    globalThis.fetch = start;
  }
});
test("remote workflow stops before processing an unapproved customer image", async () => {
  const { executeDirector } = await import("./director-engine.mjs");
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { serialize } = await import("node:v8");
  const { tmpdir } = await import("node:os");
  const dir = await mkdtemp(tmpdir() + "/test-director-");
  try {
    await writeFile(
      dir + "/request.bin",
      serialize({ brief, assets: [image], history: [] }),
    );
    await assert.rejects(
      executeDirector(dir, { request: "r", workspace: "scope" }),
      /not authorized/,
    );
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});
test("image tool uses the existing OpenAI edit contract only with approved provenance (mock)", async () => {
  const { openAITools } = await import("./director-tools.mjs");
  const { OPENAI_REFERENCE_IMAGE_MODEL } = await import(
    "../src/lib/creative/reference-image.ts"
  );
  const sharp = (await import("sharp")).default;
  const raw = await sharp({
    create: { width: 80, height: 80, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  let count = 0;
  const grant = {
    request: "job",
    workspace: "scope",
    key: "test-only",
    model: "gpt-5.4",
    imageModel: OPENAI_REFERENCE_IMAGE_MODEL,
    ceilingMicros: 250000,
    expires: Date.now() + 30000,
    reserve: async (x) => {
      assert.equal(x.micros, 250000);
      return "ticket";
    },
    record: async () => {},
    accept: async ({ digest }) => ({
      digest,
      allowDirector: true,
      review: "accepted",
    }),
  };
  const remote = openAITools(grant),
    plan = { artSource: "P1", artDirection: "light" };
  await assert.rejects(remote.art(plan, [image]));
  const start = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      count++;
      assert.equal(url, "https://api.openai.com/v1/images/edits");
      return Response.json({ data: [{ b64_json: raw.toString("base64") }] });
    };
    const ref = { ...image, bytes: raw, allowDirector: true };
    const result = await remote.art(plan, [ref]);
    assert.equal(result.origin, "generated-image");
    await assert.rejects(remote.art(plan, [ref]));
    assert.equal(count, 1);
  } finally {
    globalThis.fetch = start;
  }
});

const { motion, wipe } = await import("../src/lib/media/director-motion.ts");
const { produce, evidencePass } = await import("./director-production.mjs");
const { schemaFor } = await import("./director-model.mjs");
const { identity } = await import("./director-grant.mjs");
const xy = { x: "0.5", y: "0.48", width: "0.42", rotate: "0", opacity: "1" };
const block = {
  ...xy,
  source: "P1",
  path: "",
  color: "#105090",
  x: "0.36+0.26*t",
};
const action = {
  beat: "a",
  weight: 1,
  background: "#102344",
  take: "",
  inFrame: 0,
  layers: [block],
  effect: "clear",
  transition: "",
  angle: 0,
  line: "اختبار",
  type: { ...xy, y: ".8" },
  ink: "#FFFFFF",
  sound: "pulse",
  at: 0.4,
  event: "a test layer moves horizontally",
};
const story = {
  audience: "unit",
  visualIdea: "technical motion check",
  progression: "test event to check motion",
  beats: [{ id: "a", visible: action.event, evidence: "composition" }],
  missing: "",
  artwork: [],
  video: [],
};
const composition = {
  version: "scene-v2",
  audience: "unit",
  idea: story.visualIdea,
  argument: story.progression,
  score: "melodic",
  dark: "#0a1014",
  accent: "#aaeeff",
  tempo: 93,
  events: [action],
  closing: "اختبار",
  problem: "",
  artwork: [],
  video: [],
};
const approved = { ...image, allowDirector: true, visualReview: "accepted" };
const judgments = {
  identity: true,
  readable: true,
  truthful: true,
  continuity: true,
  distinct: true,
  persuasive: true,
  proof: [{ beat: "a", frame: 120, observed: "motion in frame" }],
  artwork: [],
  reason: "technical",
  fix: "",
};
test("no arbitrary execution; finite numeric motion with a custom wipe", () => {
  assert.equal(motion("2*Math.sin(t*Math.PI)")(0.5), 2);
  for (const text of [
    "require('fs')",
    "process.env",
    "Math.constructor(1)",
    "1/0",
    "globalThis",
    "1+t;0",
  ])
    assert.throws(() => motion(text)(0.4));
  assert.equal(wipe("3*t", 30)[15], 1);
  assert.throws(() => wipe("0.1*t", 50));
});
test("local and external share a free creative brief and a renderable per-beat contract", () => {
  assert.equal(
    schemaFor("concept", []).properties.beats.items.properties.visible.enum,
    undefined,
  );
  assert.equal(
    schemaFor("compose", ["P1"]).properties.events.items.properties.line.enum,
    undefined,
  );
  const a = build(composition, [approved]);
  assert.equal(a.scenes[0].program.layers[0].x, block.x);
  assert.equal(a.scenes[0].events[0].frame, 96);
  for (const bad of [
    { ...block, x: ".5", width: "0.4+.2*t" },
    { ...block, x: "1.2" },
    { ...block, source: "cut:P1" },
    { ...block, source: "P2" },
  ])
    assert.throws(() =>
      build({ ...composition, events: [{ ...action, layers: [bad] }] }, [
        approved,
      ]),
    );
  const next = {
    ...composition,
    idea: "different campaign headline",
    argument: "new words for the same image",
    events: [
      { ...action, event: "renamed", effect: "tide", background: "#7788aa" },
    ],
  };
  assert.throws(
    () => build(next, [approved], [signature(composition)]),
    /blocking/,
  );
});
test("editorial evidence must belong to the promised scene in the decoded MP4", () => {
  const report = {
    review: { findings: [] },
    timeline: build(composition, [approved]),
    editorial: [],
    frames: [120, 239],
  };
  assert.ok(evidencePass(judgments, story, report));
  for (const v of [
    { distinct: false },
    { truthful: false },
    { persuasive: false },
    { proof: [] },
    { proof: [{ beat: "a", frame: 4, observed: "not decoded" }] },
  ])
    assert.equal(evidencePass({ ...judgments, ...v }, story, report), false);
});
test("consent hash binds workspace, parent, language, edit, customer media and version history", () => {
  const j = { brief, assets: [approved], history: [] };
  for (const change of [
    { brief: { ...brief, workspace: "other" } },
    { edit: "amend" },
    { parent: composition },
    { history: [signature(composition)] },
    { assets: [{ ...approved, bytes: Buffer.from("other") }] },
  ])
    assert.notEqual(identity(j), identity({ ...j, ...change }));
});
test("planner sees every candidate, reworks rejected art, replans invalid scenes, and sees the repaired film (mock)", async () => {
  const seen = [],
    saved = [];
  let renders = 0,
    composes = 0,
    images = 0,
    inspected = 0,
    answer;
  const req = { beat: "a", source: "P1", direction: "test only" };
  const fake = {
    art: async ({ artSource }) => {
      images++;
      if (images === 2) assert.equal(artSource, "G1");
      return {
        ...approved,
        bytes: Buffer.from("candidate" + images),
        id: "G" + images,
        origin: "generated-image",
      };
    },
  };
  await produce({
    brief,
    assets: [approved],
    history: [
      { concept: "previous", events: ["previous"], effects: ["P1:clear"] },
    ],
    remote: fake,
    receipts: [],
    describe: () => [{ constraints: {} }],
    preview: (a) => [a.id],
    save: async (a) => saved.push(a.id),
    stage: async () => {},
    sign: signature,
    tool: async (name, _, ctx, views) => {
      seen.push(name);
      assert.equal(ctx.alternate, true);
      if (name === "concept")
        return { ...story, artwork: [req, { ...req, source: "new" }] };
      if (name === "inspect") {
        assert.equal(views.at(-1), "G" + images);
        return {
          decision: ++inspected === 1 ? "edit" : "accept",
          reason: "test",
          direction: "correction",
        };
      }
      if (name === "compose") {
        if (!composes++) return { ...composition, events: [] };
        assert.ok(ctx.feedback);
        if (renders) assert.ok(views.includes("decoded 1"));
        return {
          ...composition,
          events: [
            {
              ...action,
              layers: [
                { ...block, source: "G2" },
                { ...block, source: "G3" },
                { ...block, x: renders ? "0.4+.2*t" : block.x },
              ],
            },
          ],
        };
      }
      assert.equal(name, "audit");
      return { ...judgments, readable: renders === 2 };
    },
    validate: (t) =>
      build(t, [
        approved,
        { ...approved, id: "G2" },
        { ...approved, id: "G3" },
      ]),
    render: async (t) => ({
      mp4: Buffer.from("mock"),
      imgs: ["decoded " + ++renders],
      report: {
        frames: [120],
        review: { findings: [] },
        editorial: [],
        timeline: { scenes: [{ from: 0, to: 240, program: t.events[0] }] },
      },
    }),
    submit: async (value) => {
      answer = value;
    },
  });
  assert.equal(answer.state, "preview");
  assert.deepEqual(saved, ["G2", "G3"]);
  assert.deepEqual(seen, [
    "concept",
    "inspect",
    "inspect",
    "inspect",
    "compose",
    "compose",
    "audit",
    "compose",
    "audit",
  ]);
});
test("preflight is opt-in, metadata-only and never a grant", async () => {
  const { checkDirectorAccess } = await import("./director-preflight.mjs");
  let hits = 0;
  const get = async (url, o) => {
    hits++;
    assert.equal(o.method, "GET");
    assert.equal(o.body, undefined);
    assert.equal(o.redirect, "error");
    return Response.json({ id: url.split("/").at(-1) });
  };
  await checkDirectorAccess("", true, get);
  await checkDirectorAccess("fake", false, get);
  assert.equal(hits, 0);
  const ready = await checkDirectorAccess("fake", true, get);
  assert.equal(hits, 2);
  assert.equal(ready.available.length, 2);
  assert.equal(ready.canSpend, false);
});
test("unaccepted artwork is editable only by the originating session and budget (mock)", async () => {
  const { openAITools } = await import("./director-tools.mjs");
  const sharp = (await import("sharp")).default;
  const png = await sharp({
    create: { width: 128, height: 128, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  let n = 0;
  const grant = {
    workspace: brief.workspace,
    request: "unit",
    key: "fake",
    model: "gpt-5.4",
    imageModel: "gpt-image-2.6-sunburst",
    production: true,
    images: 2,
    calls: 4,
    imageReservationMicros: 250000,
    ceilingMicros: 500000,
    expires: Date.now() + 90000,
    reserve: async (x) => String(x.sequence),
    record: async () => {},
  };
  const host = openAITools(grant);
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url, opts) => {
      n++;
      if (n === 1) assert.ok(url.endsWith("/images/generations"));
      else {
        assert.ok(url.endsWith("/images/edits"));
        assert.equal(opts.body.getAll("image[]").length, 1);
      }
      return Response.json({
        data: [{ b64_json: png.toString("base64") }],
        usage: {
          input_tokens: 1,
          output_tokens: 2,
          input_tokens_details: { text_tokens: 1, image_tokens: 0 },
          output_tokens_details: { image_tokens: 2 },
        },
      });
    };
    const first = await host.art(
      { artSource: "new", artDirection: "asset" },
      [],
    );
    const req = { artSource: first.id, artDirection: "alter crop" };
    assert.equal(first.cleared, false);
    await assert.rejects(host.art(req, [{ ...first }]));
    await assert.rejects(openAITools({ ...grant }).art(req, [first]));
    const second = await host.art(req, [first]);
    assert.equal(second.id, "G2");
    await assert.rejects(
      host.art({ ...req, artDirection: "another change" }, [first]),
    );
    assert.equal(n, 2);
    assert.equal(host.quota().remainingMicros, 0);
  } finally {
    globalThis.fetch = original;
  }
});
test("optional source requests are reconsidered; necessary video requests stop before acquisition", async () => {
  const request = {
    source: "P1",
    beat: "a",
    direction: "record real movement",
  };
  let count = 0;
  const output = await produce({
    brief,
    assets: [approved],
    history: [],
    receipts: [],
    describe: () => [{ constraints: {} }],
    preview: () => [],
    stage: async () => {},
    submit: async (x) => x,
    tool: async (name, prompt, ctx) => {
      assert.equal(name, "concept");
      if (++count === 1) return { ...story, missing: "Optional scene?" };
      if (count === 2) {
        assert.equal(ctx.feedback.question, "Optional scene?");
        return { ...story, video: [request] };
      }
      assert.ok(ctx.feedback.incorrectRequests);
      return {
        ...story,
        beats: [{ ...story.beats[0], evidence: "realistic motion" }],
        video: [request],
      };
    },
  });
  assert.equal(count, 3);
  assert.equal(output.state, "material");
  assert.deepEqual(output.videoRequests, [request]);
});

test("director can author spatial transitions without executable closures or file access", async () => {
  const { revealField } = await import("../src/lib/media/director-motion.ts");
  const field = revealField("4*t|Math.abs(x-.5)+Math.abs(y-.5)");
  assert.ok(field(0.5, 0.5) < 0.01);
  assert.equal(field(1, 1), 1);
  assert.ok(field(0.6, 0.7) < field(0.4, 0.9));
  for (const invalid of ["4*t|1", "4*t|t+x", "4*t|1/x", "4*t|globalThis.x"])
    assert.throws(() => revealField(invalid));
});

test("extra preferences or invented requirements cannot become customer blockers", async () => {
  const { necessaryQuestion } = await import("./director-production.mjs");
  const request = "أظهر توقيع العقد";
  const plan = {
    missing: "ممكن ترفق تسجيل توقيع العقد؟",
    requiredBy: "توقيع العقد",
  };
  assert.equal(necessaryQuestion(plan, request), true);
  assert.equal(necessaryQuestion(plan, "أريد إعلاناً", request), true);
  assert.equal(necessaryQuestion(plan, "أريد إعلاناً"), false);
  for (const missing of [
    "هل ترغب في إضافة سعر؟",
    "هل تريد تغيير الهوية؟",
    "هل توفر تصويراً؟ أم ترغب بصور أخرى؟",
    "Would you like more details?",
  ])
    assert.equal(necessaryQuestion({ ...plan, missing }, request), false);
});
