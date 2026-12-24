import "./film-offline.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import Ajv from "ajv";
import { spawnSync } from "node:child_process";
import ffmpeg from "ffmpeg-static";
const { conceptRequest } = await import("../src/lib/media/film-concept.ts");
const { assembleConcept, resumeConcept } = await import(
  "../src/lib/media/film-assembly.ts"
);
const { draftConceptFilm } = await import("../src/lib/media/film-studio.ts");
const { assertApproved } = await import("../src/lib/media/film-plan.ts");
const workspace = randomUUID();
const b = {
  workspace,
  request: "unit",
  direction: "اعرض  الحركة في الفيديو\nثم اختم بالصورة",
  brand: "اختبار",
  subject: "اختبار تقني",
  objective: "اختبار الحفظ",
  audience: "فريق الاختبار",
  identity: "",
  colors: ["#000000", "#ffffff"],
  copy: {},
  previous: [],
  music: true,
  effects: true,
  locale: "ar",
};
const base = { ...b, direction: "أعرض التغيير" };
const photo = {
  workspace,
  id: "A",
  kind: "photo",
  cleared: true,
  visualReview: "accepted",
  protected: [],
  composition: "تكوين أمامي",
  provenance: "test",
  bytes: await readFile("benchmarks/creative/operator/second-product.png"),
};
// A moving test signal is a codec fixture, never product or service evidence.
const bytes = spawnSync(
  ffmpeg,
  [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=180x320:rate=30:duration=5",
    "-pix_fmt",
    "yuv420p",
    "-c:v",
    "libx264",
    "-movflags",
    "frag_keyframe+empty_moov",
    "-f",
    "mp4",
    "pipe:1",
  ],
  { maxBuffer: 8000000 },
).stdout;
const clip = {
  ...photo,
  id: "B",
  kind: "footage",
  bytes,
  action: { start: 15, key: 45, end: 120, description: "حركة إشارة الفحص" },
};
const event = {
  visibleEvent: "تتحرك إشارة الفحص",
  sourceMode: "existing",
  assetId: "B",
  change: "real-event",
  shotDescription: "تظهر الإشارة كاملة من دون قطع",
  screenLine: "",
  soundCue: "نقرة",
};
const still = {
  ...event,
  assetId: "A",
  visibleEvent: "تظهر الصورة الأصلية",
  change: "hold",
  shotDescription: "تبقى العبوة كاملة",
  screenLine: "صورة واضحة",
};
const plan = (...beats) => ({
  audience: "فريق الاختبار",
  idea: "مقارنة الإشارة قبل التثبيت وبعده",
  whatViewersShouldUnderstand: "الانتقال من الحركة إلى السكون",
  beats,
  closingLine: "شاهد النتيجة",
});
const requested = { ...event, sourceMode: "requested-footage", assetId: "" };
const mock = (idea) => async () => ({
  choices: [
    { finish_reason: "stop", message: { content: JSON.stringify(idea) } },
  ],
});
test("concept request round trip preserves original whitespace, aliases no CTA as motion, contains no host state", async () => {
  const req = conceptRequest(b, [photo], "gpt-4o-mini");
  const checked = new Ajv().compile(req.response_format.json_schema.schema);
  assert.ok(checked(plan(event, still)));
  assert.ok(!checked({ ...plan(event), proposedCopy: [] }));
  const raw = JSON.stringify(req);
  for (const term of [
    workspace,
    "provenance",
    "inFrame",
    "cueFrame",
    "proposedCopy",
    "timing-source",
    "previous",
  ])
    assert.ok(!raw.includes(term));
  const body = JSON.parse(req.messages[1].content[0].text);
  assert.equal(body.request, b.direction);
  assert.ok(
    body.constraints.requiresRealFootage && body.constraints.mustEndOnPhoto,
  );
  assert.ok(!Object.hasOwn(body.constraints, "action"));
  assert.throws(
    () => conceptRequest(b, [photo], "gpt-5.4", "external"),
    /consent/,
  );
  assert.throws(() =>
    conceptRequest(
      { ...b, direction: "اعرض المنتج 0501234567" },
      [],
      "gpt-4o-mini",
    ),
  );
  const r = await draftConceptFilm(b, [clip, photo], {
    model: "gpt-4o-mini",
    mode: "mock",
    complete: mock(plan(event, still)),
  });
  assert.equal(r.status, "draft", r.reason);
  assert.equal(r.timeline.scenes.at(-1).to, 240);
  assert.deepEqual(
    r.timeline.scenes.map((s) => s.copy),
    ["", "line2", "action"],
  );
  assert.equal(r.timeline.scenes[0].events[0].frame, 45);
  assert.equal(r.timeline.scenes.at(-1).source, "A");
  assert.equal(r.timeline.scenes.at(-1).text, "شاهد النتيجة");
  assert.equal(r.approved, false);
});
test("rejects orphan data, malformed replies, missing CTA and duplicated closing copy before planning", async () => {
  const run = (x) => assembleConcept(base, [clip], x);
  assert.equal(run({ ...plan(event), orphan: "extra" }).status, "rejected");
  assert.equal(run(plan({ ...event, other: 1 })).status, "rejected");
  assert.equal(run({ ...plan(event), closingLine: " " }).status, "review");
  assert.equal(
    run(plan({ ...event, screenLine: "شاهد النتيجة" })).status,
    "review",
  );
  assert.equal(run(plan({ ...event, visibleEvent: "" })).status, "review");
  assert.equal(
    (
      await draftConceptFilm(base, [], {
        model: "gpt-4o-mini",
        mode: "mock",
        complete: async () => ({ choices: [] }),
      })
    ).status,
    "rejected",
  );
});
test("block contact, invented claims, unsupported script, identity conflict or changed locked text", () => {
  for (const line of ["ضمان مضمون", "Buy now", "اتصل ٠٥٠١٢٣٤٥٦٧"]) {
    const r = assembleConcept(base, [clip], {
      ...plan(event),
      closingLine: line,
    });
    assert.notEqual(r.status, "draft");
    assert.ok(!r.pending);
  }
  assert.equal(
    assembleConcept(
      { ...base, copy: { action: "احجز الآن" } },
      [clip],
      plan(event),
    ).status,
    "review",
  );
  assert.equal(
    assembleConcept(
      { ...base, subjectId: "one" },
      [{ ...clip, subjectId: "two" }],
      plan(event),
    ).status,
    "rejected",
  );
  assert.equal(
    assembleConcept(base, [{ ...clip, workspace: "foreign" }], plan(event))
      .status,
    "rejected",
  );
  assert.equal(
    assembleConcept(base, [{ ...clip, origin: "generated-video" }], plan(event))
      .status,
    "rejected",
  );
  assert.equal(assembleConcept(base, [], plan(event)).status, "rejected");
});
test("a single verified moving take is valid, closing line is emitted exactly once", () => {
  const r = assembleConcept(base, [clip], plan(event));
  assert.equal(r.status, "draft", r.reason);
  assert.equal(r.timeline.scenes[0].layer, "take");
  assert.equal(r.timeline.scenes.filter((s) => s.copy === "action").length, 1);
  assert.equal(r.timeline.scenes[0].to, 150);
  const job = {
    workspace,
    assets: [clip],
    timeline: r.timeline,
    approval: r.review.approval,
  };
  assertApproved(job);
  assert.throws(() => assertApproved({ ...job, approval: "changed" }));
});
test("real source required, dry-run restores through original gates, never auto-approves", () => {
  const r = assembleConcept(b, [photo], plan(requested, still));
  assert.equal(r.status, "needs-media", r.reason);
  assert.equal(r.pending[0].approved, false);
  const saved = JSON.parse(JSON.stringify(r.saved));
  const resume = (x, a = [photo, clip]) =>
    resumeConcept(x, r.revision, workspace, a, { 0: "B" });
  const restored = resume(saved);
  assert.equal(restored.status, "draft", restored.reason);
  assert.equal(restored.approved, false);
  assert.equal(restored.timeline.scenes.at(-1).source, "A");
  assert.equal(resume({ ...saved, concept: plan(still) }).status, "rejected");
  for (const replacement of [
    { visualReview: "pending" },
    { origin: "generated-video" },
    { cleared: false },
    { kind: "design" },
  ]) {
    assert.equal(
      resume(saved, [photo, { ...clip, ...replacement }]).status,
      "rejected",
    );
  }
  assert.equal(resume(saved, [{ ...photo, bytes }, clip]).status, "rejected");
  assert.equal(
    resume(saved, [photo, { ...clip, action: undefined }]).status,
    "review",
  );
  assert.equal(
    resumeConcept(saved, r.revision, "other", [photo]).status,
    "rejected",
  );
});
test("same photo different IDs and repeated crop cannot prove change, including on restore", () => {
  const first = { ...still, change: "distinct-view" },
    second = {
      ...first,
      assetId: "C",
      visibleEvent: "تتغير حالة المشهد",
      screenLine: "",
    };
  const other = { ...photo, id: "C", composition: "تكوين جانبي" };
  assert.equal(
    assembleConcept(base, [photo, other], plan(first, second)).status,
    "review",
  );
  const pending = assembleConcept(
    base,
    [photo],
    plan(first, { ...second, assetId: "", sourceMode: "requested-photo" }),
  );
  assert.equal(pending.status, "needs-media");
  assert.equal(
    resumeConcept(pending.saved, pending.revision, workspace, [photo, other], {
      1: "C",
    }).status,
    "review",
  );
  assert.equal(
    assembleConcept(
      base,
      [],
      plan({ ...first, sourceMode: "generated-image", assetId: "" }),
    ).status,
    "review",
  );
});
test("unreadable timeline retains original idea and brief without buying anything", () => {
  const shot = {
    ...event,
    change: "typography",
    sourceMode: "local-graphics",
    assetId: "",
  };
  const c = plan(
    ...Array.from({ length: 4 }, (_, i) => ({
      ...shot,
      visibleEvent: "تظهر كلمة " + "ابجد"[i],
      screenLine: "القراءة تحتاج وقتا كافيا لاستيعاب المحتوى " + "ابجد"[i],
    })),
  );
  const r = assembleConcept({ ...base, graphics: true }, [], c);
  assert.equal(r.status, "review");
  assert.match(r.reason, /reading/);
  assert.deepEqual(r.privateDraft.concept, c);
  assert.equal(r.privateDraft.brief.direction, base.direction);
});
test("inspect the actual silent video payload without sending it and block text-only identity", () => {
  const s = {
    ...event,
    assetId: "",
    change: "illustrative-motion",
    sourceMode: "generated-video",
  };
  const r = assembleConcept(base, [], plan(s));
  assert.equal(r.status, "needs-media", r.reason);
  const p = r.pending[0];
  assert.equal(p.estimateUsd, 0.8);
  assert.equal(p.submitted, false);
  assert.equal(p.proposal.model, "fal-ai/veo3.1/fast");
  assert.equal(p.proposal.input.generate_audio, false);
  assert.equal(p.proposal.input.duration, "8s");
  assert.ok(!p.proposal.input.image_urls);
  const denied = assembleConcept(
    { ...base, identity: "original packaging" },
    [],
    plan(s),
  );
  assert.equal(denied.status, "needs-media");
  assert.equal(denied.pending[0].source, "footage");
  assert.ok(!denied.pending[0].proposal);
  assert.notEqual(
    assembleConcept({ ...base, requireAction: true }, [], plan(s)).status,
    "needs-media",
  );
});

test("new illustrative assets are not acquired; a failed original take is never replaced automatically", () => {
  const first = {
    ...event,
    sourceMode: "generated-video",
    assetId: "",
    change: "illustrative-motion",
  };
  const next = {
    ...still,
    assetId: "",
    sourceMode: "generated-image",
    change: "distinct-view",
  };
  const r = assembleConcept(base, [], plan(first, next));
  assert.equal(r.status, "needs-media", r.reason);
  assert.deepEqual(
    r.pending.map((p) => p.estimateUsd),
    [0.8, 0.25],
  );
  assert.ok(
    r.pending.every((p) => !p.approved && !p.submitted && p.description),
  );
  assert.equal(r.pending[1].proposal.count, 1);
  assert.equal(
    assembleConcept(base, [photo], plan({ ...event, assetId: "A" })).status,
    "review",
  );
});
test("an illustrative provider shot with protected identity needs original footage and fresh human approval", () => {
  const idea = plan({
    ...event,
    sourceMode: "generated-video",
    assetId: "",
    change: "illustrative-motion",
  });
  const r = assembleConcept({ ...base, subjectId: "one" }, [], idea);
  assert.equal(r.pending[0].source, "footage");
  const attach = (a) =>
    resumeConcept(r.saved, r.revision, workspace, [a], { 0: "B" });
  assert.equal(
    attach({ ...clip, subjectId: "one", origin: "generated-video" }).status,
    "rejected",
  );
  assert.equal(attach({ ...clip, subjectId: "two" }).status, "rejected");
  const t = attach({ ...clip, subjectId: "one" });
  assert.equal(t.status, "draft", t.reason);
  assert.equal(t.approved, false);
});
test("a second declared identity or composition is not evidence when no event has changed", async () => {
  const x = { ...still, change: "distinct-view" },
    y = { ...x, assetId: "D", screenLine: "" };
  const second = {
    ...photo,
    id: "D",
    composition: "تكوين مختلف",
    bytes: await readFile("benchmarks/creative/operator/perfume-bottle.png"),
  };
  assert.equal(
    assembleConcept(base, [photo, second], plan(x, y)).status,
    "review",
  );
});

test("protected identity is visible in the actual outbound constraints and restored photos require distinct evidence", async () => {
  const request = conceptRequest(base, [photo], "gpt-4o-mini");
  assert.equal(
    JSON.parse(request.messages[1].content[0].text).constraints
      .identityRequired,
    true,
  );
  const x = { ...still, change: "distinct-view" },
    y = {
      ...x,
      screenLine: "",
      assetId: "D",
      visibleEvent: "تظهر نتيجة الفحص",
    };
  const second = {
    ...photo,
    composition: "تكوين مختلف",
    id: "D",
    bytes: await readFile("benchmarks/creative/operator/perfume-bottle.png"),
  };
  const data = plan(x, y);
  assert.equal(assembleConcept(base, [photo, second], data).status, "review");
  const done = assembleConcept(
    base,
    [
      { ...photo, visibleAction: "فحص الصورة" },
      { ...second, visibleAction: "نتيجة الفحص" },
    ],
    data,
  );
  assert.equal(done.status, "draft", done.reason);
});
