import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { conversationCases, fixtureWithUpload } from "./fixtures/marketing-conversations.mjs";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { shortCircuit: true, url: "data:text/javascript,export {}" };
    if (specifier.startsWith(".") && !specifier.endsWith(".ts") && context.parentURL?.includes("/src/lib/")) return next(specifier + ".ts", context);
    return next(specifier, context);
  },
});
const { runMarketingTurn } = await import("../src/lib/agent/marketing-core.ts");
const captured = JSON.parse(readFileSync(new URL("./fixtures/marketing-live-conversation-outcomes.json", import.meta.url))).cases;
const examples = Object.fromEntries(conversationCases.map((fixture) => [fixture.id, fixture]));

function accepted(caseId, turn, products) {
  const { brief, reply, strategies } = captured[caseId][turn - 1];
  return { intent: "single_ad", reply, question: null, action: "save_draft", strategies, brief: { ...brief, products } };
}

function simulate(intent, data = {}) {
  return { intent, reply: "Here is a direction to consider.", question: null, brief: null, strategies: [], action: "none", ...data };
}

function edit(previous, fields, products = []) {
  const { brief } = previous;
  return { ...brief, ...fields, products };
}

async function run(example, index, response, snapshot, writes) {
  const step = example.turns[index];
  if (step.uploadedPhoto) snapshot = fixtureWithUpload(snapshot);
  return runMarketingTurn({
    runtime: { available: true, model: "gpt-6-luna", transport: "openai-responses" },
    model: { structured: true, complete: async () => ({ outputText: JSON.stringify(response) }) },
    surface: "business", campaignId: index ? "draft" : null, language: example.language,
    customerText: typeof step === "string" ? step : step.text, history: [], snapshot, writes,
  });
}

function draftStore() {
  const saves = [];
  return {
    saves,
    writes: {
      async createDraft() { return { id: "draft", created: true }; },
      async updateDraft() { throw Error("The legacy tool must not run"); },
      async savePlan(id, data) { assert.equal(id, "draft"); saves.push(data); return true; },
    },
  };
}

test("an advice request never requires an ad brief, even if the model uses an older creative intent", async () => {
  const fixture = examples.retail;
  const result = await run(fixture, 0, simulate("campaign", {
    reply: "Show how commuters can reach the Transit Tote’s inside pocket on a daily trip.",
  }), fixture.snapshot, draftStore().writes);
  assert.equal(result.mode, "model");
  assert.match(result.reply, /inside pocket/);
  assert.equal(result.brief, null);
});

test("a validated ad gets one usable concept when an otherwise good response omits redundant strategies", async () => {
  const fixture = examples.gym;
  const response = { ...accepted("gym", 2, ["Intro Lift Session"]), strategies: [] };
  const result = await run(fixture, 1, response, fixture.snapshot, draftStore().writes);
  assert.equal(result.mode, "model");
  assert.equal(result.brief.verification, "catalog_context");
  assert.match(result.brief.cta, /WhatsApp/i);
  assert.equal(result.strategies.length, 1);
});

test("the captured audience reply cannot acknowledge an update while retaining the old product and audience", async () => {
  const fixture = examples.revision;
  const { writes, saves } = draftStore();
  const started = await run(fixture, 0, accepted("revision", 1, ["Atlas Notebook"]), fixture.snapshot, writes);
  const old = { ...fixture.snapshot, previousBrief: started.brief, selectedPhotoAssetId: "atlas-photo" };
  const product = await run(fixture, 1, simulate("revision"), old, writes);
  assert.deepEqual(product.plan.campaignPreferences.productIds, ["reed"]);
  assert.deepEqual(saves.at(-1).preferences.productAssetIds, ["reed-photo"]);
  const afterProduct = { ...old, previousBrief: product.brief, campaignPreferences: product.plan.campaignPreferences, selectedPhotoAssetId: "reed-photo" };
  const audience = await run(fixture, 2, simulate("consultation", { reply: captured.revision[2].reply }), afterProduct, writes);
  assert.equal(audience.plan.campaignPreferences.audience.toLowerCase(), "new office workers");
  assert.deepEqual(audience.plan.campaignPreferences.productIds, ["reed"]);
  assert.doesNotMatch(audience.reply, /Atlas Notebook/);
  assert.equal(saves.at(-1).preferences.audience.toLowerCase(), "new office workers");
  const ready = await run(fixture, 3, simulate("create_ad", {
    brief: edit(accepted("revision", 1, ["Atlas Notebook"]), {
      headline: "Reed Pen up close", caption: "See the Reed Pen and its black ink.", cta: "Shop on our website",
      concept: "Writing with the Reed Pen", artDirection: "A close view of the Reed Pen in a hand", supportingCopy: "",
    }, ["Reed Pen"]),
  }), { ...afterProduct, previousBrief: null, campaignPreferences: audience.plan.campaignPreferences }, writes);
  assert.ok(ready.brief.noOffers);
  assert.equal(ready.brief.audience.toLowerCase(), "new office workers");
  assert.equal(ready.brief.objective.toLowerCase(), "website purchases");
});

test("a simple chair copy revision retains the attached reference and yields an actionable brief", async () => {
  const fixture = examples.individual;
  const { writes } = draftStore();
  const response = accepted("individual", 2, []);
  const launched = await run(fixture, 1, response, fixture.snapshot, writes);
  const shortened = await run(fixture, 2, simulate("revision", {
    brief: edit(response, { headline: "Green reading chair", caption: "Message me about the chair." }),
  }), { ...fixtureWithUpload(fixture.snapshot), previousBrief: launched.brief }, writes);
  assert.equal(shortened.brief.caption, "Message me about the chair.");
  assert.deepEqual(shortened.brief.productAssetIds, launched.brief.productAssetIds);
});

test("an unconfirmed write cannot acknowledge a product change", async () => {
  const fixture = examples.revision;
  const { writes } = draftStore();
  const initial = await run(fixture, 0, accepted("revision", 1, ["Atlas Notebook"]), fixture.snapshot, writes);
  const unavailable = { ...writes, async savePlan() { return false; } };
  const result = await run(fixture, 1, simulate("update_preferences", { reply: "I've saved the new product." }), {
    ...fixture.snapshot, previousBrief: initial.brief, campaignPreferences: initial.plan.campaignPreferences,
  }, unavailable);
  assert.equal(result.reason, "draft_write_failed");
  assert.equal(result.plan.campaignPreferences, undefined);
  assert.doesNotMatch(result.reply, /saved the new product/);
});

test("a production request stays at the explicit approval boundary", async () => {
  const fixture = { ...examples.gym, turns: ["Please generate the ad"] };
  const { writes, saves } = draftStore();
  const result = await run(fixture, 0, simulate("request_production"), fixture.snapshot, writes);
  assert.equal(result.intent, "request_production");
  assert.match(result.reply, /no ad draft ready to approve/i);
  assert.equal(result.brief, null);
  assert.equal(saves.length, 0);
});

test("a calendar-only response builds an actionable month without a single ad brief", async () => {
  const fixture = examples.calendar;
  const { writes, saves } = draftStore();
  const calendar = {
    title: "The working desk", days: 30, startDate: null, frequency: "daily",
    products: ["مفكرة السطر", "قلم نون"], format: "both",
    themes: [
      ["Page detail", "Awareness", "image", "Introduce the writing surface", "Close side view"],
      ["Writing motion", "Website visits", "video", "Invite a look at the collection", "Follow a pen in motion"],
      ["Desk routine", "Consideration", "image", "Describe a weekday ritual", "Overhead desk layout"],
      ["What fits inside", "Website visits", "video", "Show how you prepare for tomorrow", "Cut from bag to table"],
    ].map(([concept, objective, format, copyDirection, visualDirection]) => ({ concept, objective, format, copyDirection, visualDirection })),
  };
  const response = simulate("create_calendar", { calendar, reply: "The month starts with close details and moves into desk routines." });
  const result = await run(fixture, 0, response, fixture.snapshot, writes);
  assert.equal(result.brief, null);
  assert.equal(result.calendar.entries.length, 30);
  assert.equal(result.calendar.entries[0].date, "2027-01-02");
  assert.equal(result.calendar.entries.at(-1).date, "2027-01-31");
  for (const [key, count] of [["concept", 4], ["copyDirection", 4], ["visualDirection", 4], ["objective", 2], ["format", 2]]) {
    assert.ok(new Set(result.calendar.entries.map((row) => row[key])).size >= count, key);
  }
  assert.equal(new Set(result.calendar.entries.flatMap((row) => row.products)).size, 2);
  assert.equal(result.calendar.purchasedEntitlement, null);
  assert.equal(result.calendar.generatesMedia, false);
  assert.ok(result.calendar.entries.every((row) => row.approvalStatus === "draft"));
  assert.equal(saves.at(-1).preferences.noOffers, true);
});

const latestCaptured = JSON.parse(readFileSync(new URL("./fixtures/marketing-provider-capture-ABEIOC.json", import.meta.url), "utf8"));

test("the captured mixed Arabic channel and URL validate as distinct fields", async () => {
  const fixture = examples["natural-arabic"];
  const { writes } = draftStore();
  const result = await run(fixture, 0, latestCaptured["natural-arabic"][1], fixture.snapshot, writes);
  assert.equal(result.mode, "model");
  assert.equal(result.brief?.channel, "instagram");
  assert.equal(result.brief?.destinationUrl, "https://satr.example.test/");
});

test("exploratory Arabic chat keeps the captured concept when a brief is incomplete", async () => {
  const fixture = examples["natural-arabic"];
  const { writes, saves } = draftStore();
  const raw = structuredClone(latestCaptured["natural-arabic"][1]);
  raw.brief.lighting = "";
  const result = await run(fixture, 0, raw, fixture.snapshot, writes);
  assert.equal(result.mode, "model");
  assert.equal(result.brief, null);
  assert.match(result.reply, /مفكرة السطر/);
  assert.match(result.reply, /قلم نون/);
  assert.equal(saves.length, 0);
});

test("captured six-theme calendar yields 30 distinct executions for the correct reference assets", async () => {
  const fixture = examples.calendar;
  const { writes } = draftStore();
  const result = await run(fixture, 0, latestCaptured.calendar[1], fixture.snapshot, writes);
  const entries = result.calendar?.entries ?? [];
  assert.equal(entries.length, 30);
  for (const field of ["concept", "visualDirection", "copyDirection"]) {
    assert.equal(new Set(entries.map((entry) => entry[field])).size, 30, field);
  }
  assert.equal(new Set(entries.map((entry) => entry.format)).size, 2);
  for (const entry of entries) {
    const product = fixture.snapshot.products.find(({ name }) => name === entry.products[0]);
    assert.deepEqual(entry.requiredAssets, [product.photoAssetId]);
    assert.doesNotMatch(entry.copyDirection, /غلاف قماشي|دفتر أفق/u);
  }
  assert.equal(entries[0].date, "2027-01-02");
  assert.equal(entries[29].date, "2027-01-31");
  assert.equal(result.calendar.generatesMedia, false);
  const revision = structuredClone(latestCaptured.calendar[2]);
  revision.calendar.products = ["قلم نون"];
  const after = await run(fixture, 1, revision, {
    ...fixture.snapshot, previousCalendar: result.calendar, campaignPreferences: result.plan.campaignPreferences,
  }, writes);
  assert.deepEqual(after.plan.campaignPreferences.productIds, result.plan.campaignPreferences.productIds);
  assert.deepEqual(after.calendar.entries.map(({ date }) => date), entries.map(({ date }) => date));
  assert.ok(after.calendar.entries.every((day, index) => day.visualDirection !== entries[index].visualDirection));
  assert.deepEqual(after.calendar.entries.map(({ requiredAssets }) => requiredAssets), entries.map(({ requiredAssets }) => requiredAssets));
  assert.equal(after.plan.campaignPreferences.noOffers, true);
});

test("a destination must match a recorded link and cannot be smuggled in the channel", async () => {
  const source = examples["natural-arabic"];
  const fixture = { ...source, turns: ["أريد إعلان صورة واحد عن مفكرة السطر وعن قلم نون."] };
  const raw = structuredClone(latestCaptured["natural-arabic"][1]);
  raw.brief.channel = "Instagram؛ الموقع: https://satr.example.test.bad.test/";
  const { writes, saves } = draftStore();
  const result = await run(fixture, 0, raw, fixture.snapshot, writes);
  assert.equal(result.reason, "unsupported_destination");
  assert.equal(result.brief, null);
  assert.equal(saves.length, 0);
});

test("a greeting inside an existing Arabic ad ignores a mistaken brief revision", async () => {
  const fixture = examples["natural-arabic"];
  const prior = { ...fixture.snapshot, previousBrief: { productIds: [], productAssetIds: [] } };
  const run = await runMarketingTurn({
    runtime: { available: true, model: "gpt-6-luna", transport: "openai-responses" },
    model: { structured: true, complete: async () => ({ outputText: JSON.stringify({
      intent: "revise_ad", reply: "الموجز غير مكتمل", question: null, brief: { channel: "Instagram" },
    }) }) },
    surface: "campaign", campaignId: "draft", language: "ar", customerText: "هلا",
    history: [], snapshot: prior, writes: draftStore().writes,
  });
  assert.equal(run.intent, "conversation");
  assert.match(run.reply, /يا هلا/);
  assert.equal(run.brief, null);
  assert.equal(run.reason, null);
});

test("Arabic shorthand resolves a uniquely selected pen and asks when two pens are plausible", async () => {
  const { contextualArabicProducts } = await import("../src/lib/agent/marketing-contract.ts");
  const sample = examples["natural-arabic"].snapshot;
  const notebook = sample.products.find(({ name }) => name.includes("مفكرة"));
  const pen = sample.products.find(({ name }) => name.includes("قلم"));
  assert.ok(pen && notebook);
  assert.deepEqual(contextualArabicProducts({ ...sample, products: [notebook, pen] }, "اعمل إعلان للقلم وخلّيه بسيط").map(({ id }) => id), [pen.id]);
  assert.deepEqual(contextualArabicProducts({ ...sample, products: [notebook, pen] }, "بدي إعلان عن القلم").map(({ id }) => id), [pen.id]);
  const other = { ...pen, id: "second-pen", name: "قلم ليان" };
  const both = { ...sample, products: [notebook, pen, other] };
  assert.equal(contextualArabicProducts(both, "بدي إعلان عن القلم").length, 2);
  const contextual = { ...both, campaignPreferences: { productIds: [notebook.id, pen.id] } };
  assert.deepEqual(contextualArabicProducts(contextual, "بدي إعلان عن القلم").map(({ id }) => id), [pen.id]);
});
