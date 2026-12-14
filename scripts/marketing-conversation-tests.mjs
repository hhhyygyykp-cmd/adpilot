import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { conversationCases, fixtureWithUpload, retainFixtureBrief } from "./fixtures/marketing-conversations.mjs";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { shortCircuit: true, url: "data:text/javascript,export {}" };
    if (specifier.startsWith(".") && !specifier.endsWith(".ts") && context.parentURL?.includes("/src/lib/")) return next(specifier + ".ts", context);
    return next(specifier, context);
  },
});
const { runMarketingTurn, emptyWrites } = await import("../src/lib/agent/marketing-core.ts");
const { selectMarketingModel } = await import("../src/lib/agent/runtime.ts");

function fixture(id) { return conversationCases.find((entry) => entry.id === id); }
function proposal(fields = {}) {
  const brief = {
    products: [], objective: "Awareness", audience: "Interested buyers", concept: "Up close",
    artDirection: "Photograph the subject beside a side-lit window", composition: "Leave space above the subject",
    lighting: "Soft daylight", environment: "Studio", headline: "Look closer", supportingCopy: "",
    caption: "Take a look at the details in daylight.", cta: "See details", format: "image", aspectRatio: "4:5", channel: "instagram",
    ...fields.brief,
  };
  return {
    reply: "I suggest a close product view to introduce the details.", intent: "single_ad", question: null, action: "none",
    strategies: [{ title: brief.concept, headline: brief.headline, cta: brief.cta, visualDirection: brief.artDirection, format: brief.format === "video" ? "video" : "image" }],
    recurrence: null, ...fields, brief,
  };
}

async function turn(example, { snapshot = example.snapshot, text = typeof example.turns[0] === "string" ? example.turns[0] : example.turns[0].text, history = [], response, inspect, surface = "campaign", draftId = example.id, writes = emptyWrites() } = {}) {
  let requests = 0;
  const result = await runMarketingTurn({
    runtime: { available: true, model: "gpt-6-luna", transport: "openai-responses" },
    model: { structured: true, complete: async (request) => {
      requests += 1;
      assert.deepEqual(request.tools, []);
      if (inspect) inspect(request);
      return { outputText: JSON.stringify(response) };
    } },
    surface, campaignId: draftId, language: example.language, customerText: text, history, snapshot, writes,
  });
  assert.equal(requests, 1);
  return result;
}

test("the marketing default is Luna and the server can select an explicit comparison or planning model", () => {
  assert.equal(selectMarketingModel({}), "gpt-6-luna");
  assert.equal(selectMarketingModel({ OPENAI_AGENT_MODEL: "gpt-5.4-mini" }), "gpt-5.4-mini");
  assert.equal(selectMarketingModel({ OPENAI_AGENT_PLANNING_MODEL: "gpt-5.4-mini" }, true), "gpt-5.4-mini");
  assert.equal(selectMarketingModel({ OPENAI_AGENT_PLANNING_MODEL: "gpt-5.4-mini" }), "gpt-6-luna");
});

test("model-generated concepts use neutral IDs, and optional directions have grounded provenance", async () => {
  const base = fixture("revision");
  const result = await turn(base, { response: proposal({
    brief: {
      products: ["Atlas Notebook"], sellingProposition: "80 pages", message: "Show the page layout",
      insight: "A close look at the pages may help shoppers decide", mood: "restrained", palette: ["#262320"],
    },
  }) });
  assert.equal(result.brief?.verification, "catalog_context");
  assert.match(result.concepts.concepts[0].id, /^strategy-/);
  assert.equal(result.brief.sellingProposition, "80 pages");
  assert.equal(result.brief.message, "Show the page layout");
  assert.equal(result.brief.mood, "restrained");
  assert.deepEqual(result.brief.palette, ["#262320"]);
  assert.equal(result.plan.measuredInsights[0].available, false);
  assert.equal(result.plan.hypotheses[0].claim, "A close look at the pages may help shoppers decide");
});

const themes = [
    { concept: "Page detail", objective: "Awareness", format: "image", copyDirection: "Describe a clean page beside a pen", visualDirection: "Close side view of a notebook" },
    { concept: "Writing motion", objective: "Website visits", format: "video", copyDirection: "Invite viewers to see how the pen looks in use", visualDirection: "Track a hand across a sheet" },
    { concept: "On the desk", objective: "Consideration", format: "image", copyDirection: "Show where the item sits during a workday", visualDirection: "Overhead composition with daylight" },
    { concept: "Before the meeting", objective: "Website visits", format: "video", copyDirection: "Tell a short story about gathering desk items", visualDirection: "Three edits from bag to table" },
];

test("a 30-day daily draft varies concepts, products, objectives, formats and copy directions", async () => {
  const base = fixture("calendar");
  const result = await turn(base, { response: proposal({
    intent: "subscription_series", recurrence: { days: 30, startDate: "2027-01-02", frequency: "daily", themes },
    brief: { products: ["مفكرة السطر", "قلم نون"], format: "both" },
  }) });
  assert.equal(result.calendar?.entries.length, 30);
  assert.equal(result.calendar?.entries.at(-1).date, "2027-01-31");
  for (const [field, min] of [["concept", 4], ["objective", 2], ["format", 2], ["copyDirection", 4]]) {
    assert.ok(new Set(result.calendar.entries.map((entry) => entry[field])).size >= min, field);
  }
  assert.equal(new Set(result.calendar.entries.flatMap((entry) => entry.products)).size, 2);
  assert.ok(result.calendar.entries.every((entry) => entry.approvalStatus === "draft"));
  assert.equal(result.calendar.generatesMedia, false);
  assert.equal(result.calendar.purchasedEntitlement, null);
});

test("an individual can use their explicitly uploaded photograph without inventing a company or needing a catalog", async () => {
  const base = fixture("individual");
  const withPhoto = fixtureWithUpload(base.snapshot);
  const result = await turn(base, { snapshot: withPhoto, text: base.turns[1].text, response: proposal({
    brief: { objective: "Inquiries from local buyers", audience: "Local buyers", cta: "Message me about the chair", headline: "Green reading chair" },
  }) });
  assert.equal(result.question, null);
  assert.deepEqual(result.brief?.productIds, []);
  assert.deepEqual(result.brief?.productAssetIds, [withPhoto.selectedPhotoAssetId]);
  assert.equal(result.brief?.cta, "Message me about the chair");
});

async function conversation(example, responses, options = {}) {
  let snapshot = structuredClone(example.snapshot);
  let draftId = options.surface === "business" ? null : example.id;
  const history = [];
  const results = [];
  for (const [index, step] of example.turns.entries()) {
    if (step.uploadedPhoto) snapshot = fixtureWithUpload(snapshot);
    const text = typeof step === "string" ? step : step.text;
    const result = await turn(example, {
      ...options, draftId, snapshot, text, history, response: responses[index],
    });
    results.push(result);
    draftId = result.campaignId;
    snapshot = retainFixtureBrief(snapshot, result);
    history.push({ role: "customer", text }, { role: "agent", text: result.reply });
  }
  return results;
}

function consultation(reply, question = null) {
  return { reply, question, intent: "consultation", action: "none", brief: null };
}

test("five natural Arabic turns update one draft, keep the new products and honor the final veto", async () => {
  const created = [];
  const saves = [];
  const writes = {
    ...emptyWrites(),
    async createDraft(prompt) { created.push(prompt); return { id: "arabic-draft", created: true }; },
    async savePlan(id, plan) { saves.push({ id, plan }); },
  };
  const draft = (mood, recurrence) => proposal({
    intent: "subscription_series", action: "save_draft", reply: "رتبت لك مسودة شهر فيها تنويع بين مفكرة السطر وقلم نون.",
    brief: {
      products: ["مفكرة السطر", "قلم نون"], objective: "التعريف بالتشكيلة", audience: "محبو القرطاسية في الإمارات",
      headline: "تفاصيل تستحق نظرة", caption: "شوف كيف تبدو المفكرة والقلم على مكتبك.", cta: "اكتشف التشكيلة", mood, format: "both",
    }, recurrence,
  });
  const arabicThemes = [
    ["تفاصيل الورق", "التعريف", "صورة مقرّبة من زاوية جانبية", "عرّف الناس بصفحات المفكرة"],
    ["خط على الورق", "زيارة الموقع", "لقطة حركة قصيرة لقلم فوق الورقة", "ادعُ المشاهد للتعرّف على القلم"],
    ["على المكتب", "الاهتمام", "لقطة علوية في ضوء الصباح", "اقترح طريقة لترتيب القرطاسية"],
    ["قبل الاجتماع", "التعريف", "تتابع هادئ من الحقيبة إلى الطاولة", "ابدأ بلحظة التحضير للاجتماع"],
  ].map(([concept, objective, visualDirection, copyDirection], index) => ({ concept, objective, visualDirection, copyDirection, format: index % 2 ? "video" : "image" }));
  const recurrence = { days: 30, startDate: "2027-01-02", frequency: "daily", themes: arabicThemes };
  const result = await conversation(fixture("natural-arabic"), [
    consultation("هلا! نبلّش بمفكرة السطر وقلم نون، أحدث منتجين بالكتالوج."),
    consultation("خلّينا نعرّف الناس بالمفكرة بلقطة قريبة، ونخلي القلم محور إعلان فيه حركة."),
    draft("هادئ", recurrence),
    draft("فخم", recurrence),
    draft("مرح", null),
  ], { surface: "business", writes });
  assert.equal(created.length, 1);
  assert.deepEqual(saves.map(({ id }) => id), Array(3).fill("arabic-draft"));
  assert.ok(result.every((item) => !item.question && item.mode === "model" && /\p{Script=Arabic}/u.test(item.reply)));
  const preferences = result.at(-1).plan.campaignPreferences;
  assert.deepEqual(new Set(preferences.productIds), new Set(["studio-notebook", "studio-pen"]));
  assert.equal(preferences.noOffers, true);
  assert.equal(preferences.verifiedOffer, null);
  assert.equal(preferences.mood, "فخم");
  assert.equal(result.at(-1).calendar.entries.length, 30);
  assert.equal(result.at(-1).calendar.entries[0].date, result[2].calendar.entries[0].date);
});

test("product, audience and objective revisions preserve other settings and replace the owned reference", async () => {
  const base = fixture("revision");
  const altered = { channel: "facebook", aspectRatio: "9:16", format: "video", audience: "Unrelated audience", objective: "Views" };
  const actual = await conversation(base, [
    proposal({ brief: { products: ["Atlas Notebook"], audience: "College students", objective: "Product awareness" } }),
    proposal({ intent: "revision", brief: { ...altered, products: ["Reed Pen"] } }),
    proposal({ intent: "revision", brief: { ...altered, products: ["Reed Pen"], audience: "New office workers" } }),
    proposal({ intent: "revision", brief: { ...altered, products: ["Reed Pen"], objective: "Website purchases", cta: "Shop on our website" } }),
  ]);
  assert.ok(actual.every(({ brief }) => brief?.format === "image" && brief.channel === "instagram" && brief.aspectRatio === "4:5" && brief.noOffers));
  assert.deepEqual(actual.map(({ brief }) => brief.productAssetIds[0]), ["atlas-photo", "reed-photo", "reed-photo", "reed-photo"]);
  assert.deepEqual(actual.map(({ brief }) => brief.audience), ["College students", "College students", "New office workers", "New office workers"]);
  assert.deepEqual(actual.map(({ brief }) => brief.objective), ["Product awareness", "Product awareness", "Product awareness", "Website purchases"]);
});

test("an individual answers one material question and retains the upload on follow-up", async () => {
  const base = fixture("individual");
  const ad = proposal({
    brief: { headline: "Green reading chair", audience: "Local buyers", objective: "Get inquiries", cta: "Message me about the chair" },
  });
  const result = await conversation(base, [
    consultation("I can help you advertise it locally. How should local buyers get in touch?", { about: "objective", text: "How should local buyers get in touch?" }),
    ad,
    { ...ad, intent: "revision", question: { about: "assets", text: "Do you have a photo?" } },
  ]);
  assert.equal(result[0].question.about, "objective");
  assert.equal(result[0].reply.split(result[0].question.text).length, 2);
  assert.ok(result.slice(1).every(({ question, brief }) => !question && brief?.productAssetIds.length === 1 && brief.productIds.length === 0));
  assert.deepEqual(result[1].brief.productAssetIds, result[2].brief.productAssetIds);
});

for (const [id, name, cta, fact, format] of [
  ["restaurant", "Roast Chicken Bowl", "Order lunch on our website", "Available at lunch", "image"],
  ["gym", "Intro Lift Session", "Book your intro session via WhatsApp", "45-minute session", "video"],
  ["retail", "Transit Tote", "See the pocket and browse our website", "Has an inside pocket", "image"],
  ["service", "زيارة رايق", "راسلنا على واتساب للحجز", "خدمة داخل أبوظبي", "image"],
]) {
  test(`${id} consultation uses its own catalog evidence and contact channel`, async () => {
    const base = fixture(id);
    const reply = id === "service" ? "أنصح نعرّف الناس بزيارة رايق داخل أبوظبي." : `I’d feature the ${name} and show why it suits this audience.`;
    const actual = await conversation(base, [
      consultation(reply),
      proposal({ reply, brief: { products: [name], headline: name, sellingProposition: fact, cta, format } }),
    ]);
    assert.equal(actual[0].reply, reply);
    assert.equal(actual[1].brief?.cta, cta);
    assert.equal(actual[1].brief?.sellingProposition, fact);
    assert.equal(actual[1].brief?.format, format);
    assert.deepEqual(actual[1].brief?.productAssetIds, [base.snapshot.products[0].photoAssetId]);
  });
}

test("an unavailable contact and a false measured insight cannot enter the brief", async () => {
  const base = fixture("retail");
  const missingChannel = await turn(base, { text: base.turns[1], response: proposal({ brief: { cta: "Order via WhatsApp" } }) });
  assert.equal(missingChannel.reason, "unsupported_cta");
  const claim = await turn(base, { text: base.turns[1], response: proposal({
    brief: { insight: "Customers already click this 90% more", insightBasis: "Last month", sellingProposition: "Waterproof" },
  }) });
  assert.equal(claim.brief?.insight, null);
  assert.equal(claim.brief?.sellingProposition, null);
  assert.deepEqual(claim.plan.hypotheses, []);
});

test("a request for both products asks which pair when a larger catalog does not identify it", async () => {
  const base = fixture("natural-arabic");
  const result = await turn(base, {
    text: "بدي إعلان جديد حطلي فيه المنتجين",
    response: proposal({ brief: { products: ["مفكرة السطر", "قلم نون"] } }),
  });
  assert.equal(result.brief, null);
  assert.equal(result.question?.about, "product");
  assert.match(result.reply, /أي منتجين/);
});

test("a known pair needs a separate owned photo for each product", async () => {
  const base = fixture("natural-arabic");
  const products = base.snapshot.products.slice(0, 2);
  const result = await turn(base, {
    snapshot: { ...base.snapshot, products, assets: [{ id: products[0].photoAssetId, kind: "product_photo" }] },
    text: "بدي إعلان جديد حطلي فيه المنتجين",
    response: proposal({ brief: { products: products.map(({ name }) => name) } }),
  });
  assert.equal(result.brief, null);
  assert.equal(result.question?.about, "assets");
  assert.match(result.reply, /صورة أصلية منفصلة/);
});

test("Luna receives a short reply with the pending question and editable memory as separate context", async () => {
  const base = fixture("revision");
  const pendingQuestion = { about: "format", text: "Would you like a single image for this ad?" };
  const customerName = "Nora";
  const persistentPreferences = { preferredName: customerName, voice: "warm and concise", noOffers: true };
  const result = await turn(base, {
    snapshot: { ...base.snapshot, customerName, persistentPreferences, pendingQuestion },
    text: "تمام",
    response: { intent: "conversation", reply: "Sounds good. We’ll work with one image." },
    inspect: ({ input }) => {
      const { context, request } = JSON.parse(input.at(-1).content);
      assert.deepEqual(context.pendingQuestion, pendingQuestion);
      assert.deepEqual(context.customer.preferences, persistentPreferences);
      assert.equal(context.customer.name, customerName);
      assert.equal(request, "تمام");
    },
  });
  assert.equal(result.brief, null);
  assert.equal(result.intent, "conversation");
});
