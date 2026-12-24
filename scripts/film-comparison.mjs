// Offline only. Prepare matching pairs, or independently blind responses supplied later.
// There is deliberately no network path and no assumption of external asset rights.
import "./film-offline.mjs";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import Ajv from "ajv";
const { conceptRequest, fromCompletion } = await import(
  "../src/lib/media/film-concept.ts"
);
const { assembleConcept } = await import("../src/lib/media/film-assembly.ts");
const { digest } = await import("../src/lib/media/film-plan.ts");
const root = resolve(process.argv[2] || "");
assert(process.argv[2], "pass an output directory outside the project");
const models = ["gpt-6-luna", "gpt-5.4"];
const rates = [
  [0.25, 0.5], // reserve even the higher cache-write rate
  [2.5, 15],
];
const cases = [
  [
    "gift",
    "متجر العطور نفسه",
    "عندي متجر عطور وبدي إعلان قصير يخلي الناس تفكر تشتري العطر كهدية لشخص مميز.",
    "perfume-bottle.png",
  ],
  [
    "product",
    "متجر عناية بالبشرة",
    "بدي إعلان يخلّي الناس تتذكر منتجي لما تجهز روتين الصبح.",
    "second-product.png",
  ],
  [
    "service",
    "خدمة صيانة آلات موسيقية",
    "بدي إعلان يقنع أصحاب الآلات يحجزوا موعد، لازم يشوفوا شغلنا الحقيقي.",
    null,
  ],
];
const save = async (file, data) =>
  writeFile(join(root, file), JSON.stringify(data, null, 2), {
    flag: "wx",
    mode: 0o600,
  });
const blind = process.argv[3];
await mkdir(root, { recursive: true });
const records = [],
  entries = [],
  cards = [],
  key = [],
  validity = [];
for (const [name, brand, direction, file] of cases) {
  const b = {
    workspace: "00000000-0000-4000-8000-000000000001",
    request: name,
    brand,
    independent: true,
    subject: "",
    audience: "",
    objective: "",
    identity: "",
    direction,
    locale: "ar",
    requireAction: name === "service",
    graphics: true,
    previous: [],
    copy: {},
    colors: [],
    music: true,
    effects: true,
  };
  const assets = file
    ? [
        {
          id: "A1",
          kind: "photo",
          workspace: b.workspace,
          origin: "original",
          bytes: await readFile("benchmarks/creative/operator/" + file),
          provenance: "local benchmark",
          protected: [],
          visualReview: "accepted",
          cleared: true,
          allowDirector: false,
        },
      ]
    : [];
  const pair = [];
  for (const [index, model] of models.entries()) {
    const body = {
      ...conceptRequest(b, assets, model),
      reasoning_effort: "none",
      service_tier: "default",
    };
    const content = body.messages[1].content;
    if (file) {
      const png = assets[0].bytes;
      assert.equal(content[2].image_url.detail, "low");
      // Already audited repository fixtures only, never arbitrary uploads.
      for (let i = 8; i < png.length; i += png.readUInt32BE(i) + 12)
        assert.ok(
          ["IHDR", "pHYs", "IDAT", "IEND"].includes(
            png.toString("ascii", i + 4, i + 8),
          ),
        );
      content[2].image_url.url =
        "data:image/png;base64," + png.toString("base64");
    }
    new Ajv().compile(body.response_format.json_schema.schema);
    const clean = structuredClone(body);
    if (file)
      clean.messages[1].content[2].image_url.url =
        "sha256:" + digest(assets[0].bytes);
    const envelopeBytes = Buffer.byteLength(JSON.stringify(clean));
    const inputCap = index ? 12000 : 24000;
    const visualReserve = file ? (index ? 1500 : 14000) : 0;
    const reserve = envelopeBytes + 4096 + visualReserve;
    assert.ok(reserve <= inputCap, "budget guard: review inputs");
    assert.equal(body.max_completion_tokens, 1800);
    const fileName = name + "-" + model + ".json";
    const maximum =
      Math.ceil(
        ((inputCap * rates[index][0] +
          body.max_completion_tokens * rates[index][1]) *
          11) /
          10,
      ) / 1e6;
    const sha = digest(JSON.stringify(body));
    pair.push(body);
    records.push({
      name,
      model,
      fileName,
      sha,
      maximum,
      envelopeBytes,
      visualReserve,
      inputCap,
      attempts: 1,
      retries: 0,
      approved: false,
      submitted: false,
    });
    if (!blind) {
      await save(fileName, body);
      if (!index) await save(name + "-readable.json", clean);
    } else {
      // Caller files must contain the request fingerprint and untouched API response.
      const record = JSON.parse(await readFile(join(blind, fileName), "utf8"));
      assert.equal(record.requestSha256, sha);
      assert.ok(
        record.response.model === model ||
          record.response.model.startsWith(model + "-"),
      );
      let concept = null,
        status = "rejected",
        reason = "invalid response";
      try {
        concept = fromCompletion(record.response);
        const r = assembleConcept(b, assets, concept, "model");
        status = r.status;
        reason = r.reason || null;
        // Retain the original concept for independent creative review even when the engine blocks it.
      } catch {
        concept = null;
      }
      entries.push({
        rawText: record.response.choices?.[0]?.message?.content ?? null,
        name,
        model,
        concept,
        status,
        reason,
        request: direction,
      });
    }
  }
  assert.deepEqual({ ...pair[0], model: null }, { ...pair[1], model: null });
}
if (blind) {
  for (let i = entries.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [entries[i], entries[j]] = [entries[j], entries[i]];
  }
  for (const [i, e] of entries.entries()) {
    const id = "R" + (i + 1);
    cards.push({
      id,
      request: e.request,
      concept: e.concept,
      unparsed: e.concept === null ? e.rawText : null,
      score: {
        originality: null,
        hook: null,
        story: null,
        persuasion: null,
        feasibilityAndIdentity: null,
        arabic: null,
      },
    });
    key.push({ id, model: e.model, name: e.name });
    validity.push({ id, programStatus: e.status, reason: e.reason });
  }
  await save("blind.json", cards);
  await save("private-key.json", key);
  await save("technical.json", validity);
} else {
  await save("protocol.json", {
    offline: true,
    externalCalls: 0,
    maximumUsd: 0.22,
    regionalBufferPercent: 10,
    outputCap: 1800,
    first: records[0].maximum,
    all: records.reduce((n, r) => n + Math.round(r.maximum * 1e6), 0) / 1e6,
    records,
  });
  console.log(
    records.map((r) => [r.name, r.model, r.envelopeBytes, r.maximum]),
  );
}
