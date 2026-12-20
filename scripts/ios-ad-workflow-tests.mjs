import { companyRegistration } from "./registration-fixture.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { hashPassword } from "../src/lib/crypto.ts";
import { marketingValidationStore } from "./fixtures/marketing-validation-store.mjs";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL?.includes("/src/lib/")) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});
const { describedItem, asksForCampaignProgress, customerWantsDraftNow, validateCampaignProposal } = await import("../src/lib/agent/marketing-contract.ts");
const { campaignState, campaignStateReply, replyContradictsCampaign } = await import("../src/lib/agent/campaign-state.ts");
const { runMarketingTurn } = await import("../src/lib/agent/marketing-core.ts");
const { responsesRequestBody } = await import("../src/lib/creative/model-request.ts");

const repo = fileURLToPath(new URL("../", import.meta.url));

test("questions about the current ad are recognised in English and Arabic", () => {
  for (const text of ["where is the ad", "Where is the ad?", "where's my ad", "show me the ad", "is it ready?", "what's next",
    "Generate the ad", "\u200fWhere?", "وين الإعلان", "وين الاعلان؟", "أين الإعلان", "ورجيني الإعلان", "شو صار", "ولّد الإعلان"]) {
    assert.equal(asksForCampaignProgress(text), true, text);
  }
  for (const text of ["Where should I advertise my car?", "make the headline shorter", "I want a new ad for my bakery",
    "وين لازم أعلن؟", "خلص", "this is all the info"]) {
    assert.equal(asksForCampaignProgress(text), false, text);
  }
});

test("the campaign state never offers a quote that does not exist", () => {
  const campaign = (overrides) => ({
    id: "c1", status: "confirmed", generationStatus: "not_started", creatives: [], referenceAssetIds: [], productName: null,
    marketingPlan: { creativeBrief: { headline: "2026 Audi for Sale", subject: { name: "2026 Audi", kind: "vehicle" } } },
    mediaQuote: { keyConfigured: false, waitingForKey: true, wantsVideo: false, totalUsd: 0, still: { remaining: 3 }, video: null,
      textImage: { model: "gpt-image-2.6-sunburst", label: "OpenAI Sunburst", usd: 0.25, available: true, illustrative: true } },
    ...overrides,
  });
  const ready = campaignState(campaign({}), true);
  assert.equal(ready.stage, "approve_quote");
  assert.match(campaignStateReply(ready, "en"), /up to \$0\.25.*Review image quote.*illustrative/s);
  const unapproved = campaignState(campaign({}), false);
  assert.equal(unapproved.blocker, "paid_generation_not_approved");
  assert.doesNotMatch(campaignStateReply(unapproved, "en"), /Review image quote/);
  assert.match(campaignStateReply(unapproved, "en"), /Nothing has been charged/);
  const noSubject = campaignState(campaign({ mediaQuote: { ...campaign({}).mediaQuote, textImage: undefined, imageBlocker: "needs_subject" } }), true);
  assert.equal(noSubject.stage, "blocked");
  assert.match(campaignStateReply(noSubject, "ar"), /أخبرني بما تعلن عنه/);
  const generating = campaignState(campaign({ generationStatus: "generating" }), true);
  assert.match(campaignStateReply(generating, "en"), /being generated/);
  const preview = campaignState(campaign({ creatives: [{ id: "p", kind: "image", provider: "sunburst-text-preview", previewApproved: false }] }), true);
  assert.equal(preview.stage, "review_preview");
});

const workspaceAudience = "Fragrance enthusiasts in the UAE";
const workspaceGoal = "Introduce the perfume collection";
const vehicleAudience = "Drivers shopping for a used Audi";
const localizedVehicle = {
  subject: { name: "أودي ٢٠٢٦", kind: "vehicle", sourceName: "Audi 2026" },
  products: ["Amber Oud"], audience: vehicleAudience, objective: "Find a buyer",
  concept: "Ready for its next driver", artDirection: "Show a sedan in warm afternoon light",
  composition: "Car in the lower half", lighting: "Soft afternoon light",
  headline: "Ready for its next driver", caption: "Send me a message about my Audi.",
  cta: "Send Message", format: "image", aspectRatio: "4:5", channel: "instagram",
};
const fragranceSnapshot = {
  name: "Scent Studio", category: "Fragrance", description: "", productsServices: "",
  targetCustomers: workspaceAudience, marketingGoals: workspaceGoal,
  website: "", brandColors: {}, assets: [],
  products: [{ id: "p1", name: "Amber Oud", createdAt: "2026-01-01" }],
  draftFacts: { productName: null, audience: workspaceAudience, objective: workspaceGoal, offer: null, format: null },
};

test("Customer descriptions survive a short reply, without guessing a brand or mixing products",()=>{
  const turns=["بدي اعلان لنظاراتي","شمسيه"];
  const copy="اختيار النظارات كلمسة تعبّر عن أسلوبك";
  assert.equal(describedItem(turns,copy).name,"نظارات شمسية");
  assert.equal(describedItem([...turns,"وينه","اسمها ريبان","؟"],copy).name,"نظارات شمسية ريبان");
  assert.equal(describedItem(["Make an ad for my glasses","sunglasses","the brand is Ray-Ban"],"glasses in sunlight").name,"sunglasses Ray-Ban");
  assert.equal(describedItem(["بدي اعلان ل Blue Hoodie","الماركة Nova"],"Blue Hoodie on a rack").name,"Blue Hoodie Nova");
  assert.equal(describedItem([...turns,"بدي اعلان جديد"],copy),undefined);
  assert.equal(describedItem(["وينه","اسمها ريبان"],copy),undefined);
  assert.equal(describedItem(turns,"Fresh coffee"),undefined);
  assert.equal(replyContradictsCampaign("معك حق، المسودة ما انحفظت",{stage:"blocked"}),true);
  const spec={...localizedVehicle,subject:null,products:[],concept:copy,artDirection:"تفاصيل النظارات",headline:"إطلالتك",caption:"شاركنا رأيك"};
  for (const native of [true,false]) {
    const checked=validateCampaignProposal(spec,fragranceSnapshot,turns[1],"ar",[turns[0]],[],new Set(),native);
    assert.equal(checked.brief?.subject?.name,"نظارات شمسية",JSON.stringify(checked));
    const invented=validateCampaignProposal({...spec,subject:{kind:"product",name:"نظارات شمسية Gucci"}},fragranceSnapshot,turns[1],"ar",[turns[0]],[],new Set(),native);
    assert.equal(invented.error,"unverified_subject");
  }
});

test("a grounded localized subject beats model-suggested catalog products and unrelated workspace defaults", () => {
  const proposal = validateCampaignProposal(localizedVehicle, fragranceSnapshot, "Create the ad", "ar", ["I’m selling my Audi ٢٠٢٦"]);
  assert.ok(proposal.brief, JSON.stringify(proposal));
  assert.deepEqual(proposal.brief.subject, { name: "Audi 2026", kind: "vehicle" });
  assert.deepEqual(proposal.brief.productIds, []);
  assert.equal(proposal.brief.audience, vehicleAudience);
  assert.equal(proposal.brief.objective, "Find a buyer");

  const copiedAudience = validateCampaignProposal({ ...localizedVehicle, audience: workspaceAudience }, fragranceSnapshot,
    "Create the ad", "ar", ["I’m selling my Audi ٢٠٢٦"]);
  assert.deepEqual(copiedAudience, { error: "incomplete_brief", field: "audience" });

  const revision = validateCampaignProposal({ ...localizedVehicle, audience: "Audi fans" },
    { ...fragranceSnapshot, previousBrief: proposal.brief }, "Shorten the caption", "ar");
  assert.equal(revision.brief?.audience, vehicleAudience);
});

test("standalone fallback never grounds an invented year or overrides a customer's catalog selection", () => {
  const ungrounded = validateCampaignProposal({
    ...localizedVehicle, subject: { name: "2027 Audi", kind: "vehicle", sourceName: "Audi 2027" },
  }, fragranceSnapshot, "Create an ad for my Audi 2026", "en");
  assert.deepEqual(ungrounded, { error: "unverified_subject" });
  const inventedYear = validateCampaignProposal({
    ...localizedVehicle, subject: { name: "أودي ٢٠٢٧", kind: "vehicle", sourceName: "Audi 2026" },
  }, fragranceSnapshot, "Create an ad for my Audi 2026", "en");
  assert.deepEqual(inventedYear, { error: "unverified_subject" });

  const selected = validateCampaignProposal({
    ...localizedVehicle, headline: "Make the evening yours", caption: "Discover Amber Oud and message us for details.",
  }, { ...fragranceSnapshot, customerSelection: { productId: "p1" } },
  "Create an ad for Amber Oud", "en", ["I’m selling my Audi 2026"]);
  assert.deepEqual(selected.brief?.productIds, ["p1"]);
  assert.equal(selected.brief?.subject, undefined);
  assert.equal(selected.brief?.audience, workspaceAudience);
});

test("a BMW conversation gathers details before one brief and can revise that same brief", async () => {
  assert.equal(customerWantsDraftNow("BMW 318i"), false);
  assert.equal(customerWantsDraftNow("I’d like to create an advertisement."), false);
  assert.equal(customerWantsDraftNow("do ad"), true);
  assert.equal(customerWantsDraftNow("Create an ad for my bike"), true);
  assert.equal(customerWantsDraftNow("You decide and prepare the ad"), true);
  const brief = {
    subject: { name: "BMW 318i", kind: "vehicle" }, products: [], objective: "Find a buyer", audience: "Local drivers",
    concept: "A straightforward sale", artDirection: "A clean daylight photo of the car", composition: "Car in the lower half",
    lighting: "Daylight", environment: "A quiet street", headline: "BMW 318i", supportingCopy: "2004, 180000 km, 8500 AED",
    caption: "A silver 2004 BMW 318i with 180000 km, priced at 8500 AED.", cta: "Send Message", format: "image", aspectRatio: "4:5", channel: "instagram",
  };
  const answered = (reply) => ({ outputText: JSON.stringify({ intent: "create_ad", reply, brief, action: "save_draft" }), toolCalls: [] });
  const requests = [];
  const model = { structured: true, async complete(request) {
    requests.push(request);
    const bytes = Buffer.byteLength(JSON.stringify(responsesRequestBody({ ...request, responseSchema: request.responseSchema })));
    assert.ok(bytes <= 15_500, `Luna request is ${bytes} bytes`);
    const text = request.input.at(-1).content;
    if (text.includes("BMW 318i") && !text.includes("prepare the ad") && !text.includes("silver")) return answered("What year is the BMW 318i, and are you selling it?");
    if (text.includes("prepare the ad")) return answered("I’ll prepare the brief from the details you gave me.");
    return answered("I’ll add the silver color to this same brief.");
  }};
  const writes = { drafts: [], plans: [], async createDraft() { this.drafts.push("created"); return { id: "bmw", created: true }; }, async updateDraft() { return { ok: true }; }, async savePlan(id, plan) { this.plans.push({ id, plan }); return true; } };
  const snapshot = {
    customerId: "customer", businessId: "business", name: "Scent Studio", category: "Fragrance", description: "A shop", productsServices: "perfumes",
    targetCustomers: "Fragrance enthusiasts in the UAE", location: "Dubai", website: "", brandPersonality: "", marketingGoals: "Introduce the collection",
    brandColors: {}, assets: [], products: [{ id: "p1", name: "Amber Oud", description: "A fragrance", createdAt: "2026-01-01", verifiedFacts: ["50 ml"] }],
    campaigns: [], paidImageCount: 0, paidVideoCount: 0, imageLimit: 3, videoLimit: 1, paidGenerationApproved: true,
    draftFacts: { productName: null, audience: "Fragrance enthusiasts in the UAE", objective: "Introduce the collection", offer: null, format: null },
  };
  const runtime = { available: true, model: "gpt-6-luna", transport: "openai-responses" };
  const mentioned = await runMarketingTurn({ runtime, model, surface: "business", campaignId: null, language: "en", customerText: "BMW 318i", history: [], snapshot, writes, requireLiveReply: true });
  assert.equal(mentioned.brief, null);
  assert.equal(writes.drafts.length, 0);
  assert.match(mentioned.reply, /What year is the BMW 318i/);
  const history = [
    { role: "customer", text: "BMW 318i" },
    { role: "agent", text: mentioned.reply },
    { role: "customer", text: "It is a 2004 with 180000 km and the price is 8500 AED." },
    { role: "agent", text: "Thanks. I can use those details when you want the brief." },
  ];
  const delegated = await runMarketingTurn({ runtime, model, surface: "business", campaignId: null, language: "en", customerText: "You decide and prepare the ad", history, snapshot, writes, requireLiveReply: true });
  assert.equal(writes.drafts.length, 1);
  assert.equal(delegated.brief.subject.name, "BMW 318i");
  assert.match(delegated.brief.caption, /180000 km/);
  assert.match(delegated.brief.caption, /8500 AED/);
  assert.equal(delegated.brief.productIds.length, 0);
  const revised = await runMarketingTurn({
    runtime, model, surface: "business", campaignId: "bmw", language: "en", customerText: "It is silver.",
    history: [...history, { role: "customer", text: "You decide and prepare the ad" }, { role: "agent", text: delegated.reply }],
    snapshot: { ...snapshot, previousBrief: delegated.brief, activeCampaign: { id: "bmw", stage: "approve_quote", blocker: null, headline: "BMW 318i", subject: "BMW 318i", quoteUsd: 0.25, illustrative: true, photoAttached: false, lastGenerationFailed: false, video: false } },
    writes, requireLiveReply: true,
  });
  assert.equal(writes.drafts.length, 1);
  assert.equal(writes.plans.at(-1).id, "bmw");
  assert.equal(writes.plans.at(-1).plan.reopenConfirmedBrief, true);
  assert.match(revised.brief.caption, /silver/i);
  const bulky = Array.from({ length: 12 }, () => ({ role: "agent", text: "حاضر. ".repeat(300) }));
  await runMarketingTurn({ runtime, model, surface: "business", campaignId: "bmw", language: "ar", customerText: "الممشى 180000 كم والسعر 8500 درهم", history: bulky, snapshot: { ...snapshot, products: Array.from({ length: 20 }, (_, index) => ({ id: String(index), name: `عطر ${index}`, description: "وصف طويل جداً", createdAt: "2026-01-01", verifiedFacts: ["مكون", "سعة"] })), previousBrief: delegated.brief }, writes, requireLiveReply: true });
  assert.equal(requests.length, 4);
});

test("a finished ad stays available while later conversation and revisions remain open", async () => {
  assert.equal(replyContradictsCampaign("Your Audi ad image is ready!", { stage: "blocked" }), true);
  assert.equal(replyContradictsCampaign("What should the revision change?", { stage: "ready" }), false);
  const ready = { id: "bmw", stage: "ready", blocker: null, headline: "BMW 318i", subject: "BMW 318i", quoteUsd: 0.25, illustrative: true, photoAttached: false, lastGenerationFailed: false, video: false, pendingVisualRevision: false };
  const snapshot = {
    customerId: "customer", businessId: "business", name: "Scent Studio", category: "Fragrance", description: "A shop", productsServices: "perfumes",
    targetCustomers: "Drivers", location: "Dubai", website: "", brandPersonality: "", marketingGoals: "Sell the car", brandColors: {}, assets: [], products: [],
    campaigns: [], paidImageCount: 1, paidVideoCount: 0, imageLimit: 3, videoLimit: 1, paidGenerationApproved: true,
    draftFacts: { productName: "BMW 318i", audience: "Local drivers", objective: "Find a buyer", offer: null, format: "image" },
    previousBrief: { subject: { name: "BMW 318i", kind: "vehicle" }, headline: "BMW 318i", caption: "Send a message.", cta: "Send Message", objective: "Find a buyer", audience: "Local drivers", concept: "Sale", artDirection: "Daylight", composition: "Low", lighting: "Daylight", environment: "Street", format: "image", aspectRatio: "4:5", channel: "instagram", verification: "catalog_context", productIds: [], productAssetIds: [] },
    activeCampaign: ready,
  };
  const runtime = { available: true, model: "gpt-6-luna", transport: "openai-responses" };
  const writes = { plans: [], async createDraft() { return { id: "bmw", created: true }; }, async updateDraft() { return { ok: true }; }, async savePlan(id, plan) { this.plans.push({ id, plan }); return true; } };
  const revise = await runMarketingTurn({
    runtime, surface: "business", campaignId: "bmw", language: "en", customerText: "I'd like to revise.", history: [], snapshot, writes, requireLiveReply: true,
    model: { structured: true, async complete() { return { outputText: JSON.stringify({ intent: "conversation", reply: "What should the revision change?", revision: "none", action: "show_campaign" }), toolCalls: [] }; } },
  });
  assert.equal(revise.reply, "What should the revision change?");
  assert.equal(revise.showCampaign, true);
  assert.equal(writes.plans.length, 0);
  const choice = { about: "format", text: "Do you want multiple angles in one ad or separate ads?" };
  const ambiguous = await runMarketingTurn({
    runtime, surface: "business", campaignId: "bmw", language: "en", customerText: "Yes.", history: [], snapshot: { ...snapshot, pendingQuestion: choice }, writes, requireLiveReply: true,
    model: { structured: true, async complete() { return { outputText: JSON.stringify({ intent: "revise_ad", reply: "I'll revise the existing ad.", revision: "new_image", brief: snapshot.previousBrief, action: "save_draft" }), toolCalls: [] }; } },
  });
  assert.equal(ambiguous.brief, null);
  assert.equal(ambiguous.reply, choice.text);
  assert.equal(writes.plans.length, 0);
  const quoted = await runMarketingTurn({
    runtime, surface: "business", campaignId: "bmw", language: "en", customerText: "Make separate ads for each side.", history: [], snapshot, writes, requireLiveReply: true,
    model: { structured: true, async complete() { return { outputText: JSON.stringify({ intent: "revise_ad", reply: "Each additional angle needs its own image. The quote is on the card; the saved image is unchanged.", revision: "new_image", action: "none" }), toolCalls: [] }; } },
  });
  assert.equal(quoted.showCampaign, true);
  assert.match(quoted.reply, /saved image is unchanged/);
  assert.equal(writes.plans.at(-1).plan.preferences.pendingVisualRevision, true);
  assert.equal(writes.plans.at(-1).plan.brief, null);
  assert.equal(replyContradictsCampaign("Your finished ad is in the card below.", { stage: "ready", pendingVisualRevision: true }), true);
  const fromHistory = await runMarketingTurn({
    runtime, surface: "business", campaignId: "bmw", language: "en", customerText: "Yes.", history: [{ role: "agent", text: choice.text }], snapshot, writes, requireLiveReply: true,
    model: { structured: true, async complete() { return { outputText: JSON.stringify({ intent: "revise_ad", reply: "I'll revise the existing ad.", revision: "new_image", action: "save_draft" }), toolCalls: [] }; } },
  });
  assert.equal(fromHistory.brief, null);
  assert.equal(fromHistory.reply, choice.text);
  const overlay = await runMarketingTurn({
    runtime, surface: "business", campaignId: "bmw", language: "en", customerText: "Change the headline to Drive the 318i.", history: [], snapshot, writes, requireLiveReply: true,
    model: { structured: true, async complete() { return { outputText: JSON.stringify({ intent: "revise_ad", reply: "I can put “Drive the 318i” on the saved image. No new photograph is needed.", revision: "text", brief: { ...snapshot.previousBrief, headline: "Drive the 318i" }, action: "save_draft" }), toolCalls: [] }; } },
  });
  assert.equal(overlay.revision, "text");
  assert.equal(overlay.brief.headline, "Drive the 318i");
  assert.equal(writes.plans.at(-1).plan.textOverlay, true);
  assert.equal(writes.plans.at(-1).plan.preferences.pendingVisualRevision, undefined);
});

test("a car sale ad goes from conversation to quote, approval, generation and the finished ad", { timeout: 180_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-ad-workflow."));
  let server;
  let log = "";
  try {
    for (const entry of ["src", "migrations", "scripts/fixtures", "scripts/inspect-lettering.mjs", "assets", "package.json", "next.config.ts", "tsconfig.json"]) {
      await cp(path.join(repo, entry), path.join(dir, entry), { recursive: true });
    }
    await symlink(path.join(repo, "node_modules"), path.join(dir, "node_modules"), "dir");
    const oldOwner=randomUUID(), oldBiz=randomUUID(), oldThread=randomUUID(), oldCampaign=randomUUID();
    const approvedEmail = "approved@workflow.test";
    const password = "Local-only123!";
    const { query, close } = await marketingValidationStore(path.join(dir, "db"));
    try {
      // This isolated scenario exercises paid generation with funded fixtures,
      // including registrations made by the native flow during the test.
      await query("alter table customers alter column media_allowance set default 1");
      await query(`insert into customers (id, email, name, password_hash, preferred_language, account_type, paid_generation_approved)
        values ($1,$2,'Approved Seller',$3,'en','company',true)`, [oldOwner, approvedEmail, await hashPassword(password)]);
      await query("insert into businesses(id,customer_id,name) values($1,$2,'Shop')",[oldBiz,oldOwner]);
      const history=["بدي اعلان لنظاراتي","شمسيه","وينه","اسمها ريبان","؟"].map(text=>({id:randomUUID(),role:"customer",text,at:new Date().toISOString()}));
      const plan={creativeBrief:{verification:"catalog_context",productIds:[],productAssetIds:[],format:"image",
        concept:"اختيار النظارات",artDirection:"صورة تبرز النظارات",headline:"إطلالتك",cta:"راسلنا"},campaignPreferences:{productName:null,format:"image",productIds:[],productAssetIds:[]}};
      await query("insert into assistant_conversations(id,business_id,customer_id,title,messages) values ($1,$2,$3,'Glasses',$4::jsonb)",[oldThread,oldBiz,oldOwner,JSON.stringify(history)]);
      await query("insert into campaigns(id,customer_id,business_id,status,original_prompt,format_preference,assistant_conversation_id,marketing_plan) values($1,$2,$3,'confirmed','شمسيه','image',$4,$5::jsonb)",[oldCampaign,oldOwner,oldBiz,oldThread,JSON.stringify(plan)]);
      await query("update assistant_conversations set campaign_id=$2 where id=$1",[oldThread,oldCampaign]);
    } finally {
      await close();
    }
    const listener = createServer().listen(0, "127.0.0.1");
    await once(listener, "listening");
    const port = listener.address().port;
    await new Promise((resolve) => listener.close(resolve));
    const origin = `http://127.0.0.1:${port}`;
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], {
      cwd: dir, stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH, TMPDIR: dir, NEXT_TELEMETRY_DISABLED: "1", ADPILOT_LICENSE_KEY: randomUUID(),
        ADPILOT_PGLITE_DIR: path.join(dir, "db"), ADPILOT_LOCAL_TEST_MODE: "full-live",
        ADPILOT_LOCAL_AI_APPROVAL: "1.00", ADPILOT_LOCAL_FULL_LIVE_LEDGER: path.join(dir, "ledger.sqlite"),
        ADPILOT_REFERENCE_IMAGE_EDITS: "1", ADPILOT_SUNBURST_TEXT_IMAGES: "1", ADPILOT_REFERENCE_IMAGE_PROVIDER: "openai",
        OPENAI_AGENT_MODEL: "gpt-6-luna", OPENAI_API_KEY: "test-only-no-network",
        NODE_OPTIONS: "--import=./scripts/fixtures/ios-ad-workflow-stub.mjs",
      },
    });
    for (const pipe of [server.stdout, server.stderr]) pipe.on("data", (chunk) => { log += chunk; });
    const request = async (url, { body, session, method = body === undefined ? "GET" : "POST", status = 200, source } = {}) => {
      const response = await fetch(origin + url, {
        method, redirect: "error", signal: AbortSignal.timeout(60_000),
        headers: {
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(session ? { authorization: "Bearer " + session.token, "x-csrf-token": session.csrf } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const result = await response.json();
      assert.equal(response.status, status, `${url}: ${JSON.stringify(result).slice(0, 400)}`);
      if (source) assert.equal(response.headers.get("x-adpilot-turn-source"), source, url);
      return result;
    };
    for (let attempt = 0; attempt < 120 && !log.includes("Ready in"); attempt++) {
      assert.equal(server.exitCode, null, log);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const mode = "/api/local-test-mode";
    const callCount = async () => (await request(mode)).budget.providers.reduce((sum, row) => sum + row.calls, 0);
    const workspaceFor = async (session, { populateCatalog = false } = {}) => {
      const { business } = await request("/api/businesses", { session, body: {}, status: 201 });
      const workspace = "/api/businesses/" + business.id;
      if (populateCatalog) {
        await request(workspace, { session, method: "PATCH", body: { name: "Scent Studio", targetCustomers: workspaceAudience, marketingGoals: workspaceGoal } });
        for (const name of ["Amber Oud", "Radiance Serum"]) {
          await request(workspace + "/catalog", { session, body: { action: "add", name } });
        }
      }
      const newThread = async () => (await request(workspace + "/conversations", { session, body: {}, status: 201 })).conversation.id;
      const thread = await newThread();
      const send = async (text, source = "provider", conversationId = thread) => (await request(workspace + "/conversation", {
        session, body: { text, conversationId }, source,
      })).conversation;
      return { newThread, send };
    };
    // The exact customer conversation that previously stalled after the brief was confirmed.
    const carAd = async (send) => {
      for (const text of ["I’d like to create an advertisement.", "my car", "selling it, it's an audi ٢٠٢٦"]) {
        assert.equal((await send(text)).campaignId, null, text);
      }
      const drafted = await send("do ad");
      assert.ok(drafted.campaignId, JSON.stringify(drafted.messages.at(-1)));
      assert.equal(drafted.messages.at(-1).reviewCampaignId, drafted.campaignId);
      return drafted.campaignId;
    };

    const owner = await request("/api/auth/register", { status: 201,
      body: { email: "seller@workflow.test", password, name: "Car Seller", ...companyRegistration, language: "en" } });
    assert.equal(owner.customer.paidGenerationApproved, true);
    const { newThread, send } = await workspaceFor(owner);
    const campaignId = await carAd(send);
    const campaignPath = "/api/campaigns/" + campaignId;
    const { campaign: draft } = await request(campaignPath, { session: owner });
    assert.deepEqual(draft.marketingPlan.creativeBrief.subject, { name: "2026 Audi", kind: "vehicle" });
    assert.deepEqual(draft.marketingPlan.creativeBrief.productIds, []);
    assert.deepEqual(draft.referenceAssetIds, []);
    assert.equal(draft.status, "brief_ready");
    assert.equal(draft.mediaQuote.textImage.usd, 0.25);
    assert.equal(draft.mediaQuote.textImage.illustrative, true);
    assert.equal(draft.mediaQuote.imageBlocker, undefined);

    const beforeLocal = await callCount();
    const beforeConfirm = (await send("where is the ad", "local_action")).messages.at(-1);
    assert.equal(beforeConfirm.reviewCampaignId, campaignId);
    assert.match(beforeConfirm.text, /Approve brief/);
    assert.equal("advertisements" in beforeConfirm, false);

    await request(campaignPath + "/concept", { session: owner, body: { useRecommended: true } });
    const { campaign: confirmed } = await request(campaignPath + "/confirm", { session: owner, body: {adContact:{method:"none",value:"",remember:false}} });
    const confirmation = confirmed.conversation.at(-1).text;
    assert.match(confirmation, /costs up to \$0\.25/);
    assert.match(confirmation, /Review image quote/);
    assert.match(confirmation, /approve the charge/);
    assert.doesNotMatch(confirmation, /Nothing has been charged/);
    assert.doesNotMatch(confirmation, /paid generation isn’t enabled/);
    assert.equal(confirmed.generationStatus, "not_started");
    assert.equal(confirmed.creatives.length, 0);
    assert.equal(confirmed.paidImageCount, 0);

    const blocked = (await send("where is the ad", "local_action")).messages.at(-1);
    assert.equal(blocked.reviewCampaignId, campaignId);
    assert.match(blocked.text, /costs up to \$0\.25/);
    assert.match(blocked.text, /Review image quote/);
    assert.doesNotMatch(blocked.text, /paid generation isn’t enabled/);
    assert.equal("advertisements" in blocked, false);
    assert.equal(await callCount(), beforeLocal);

    const overstated = (await send("So what happens now with my Audi ad?")).messages.at(-1);
    assert.equal(overstated.reviewCampaignId, campaignId);
    assert.doesNotMatch(overstated.text, /is ready!/);
    assert.match(overstated.text, /Review image quote/);
    assert.doesNotMatch(overstated.text, /paid generation isn’t enabled/);

    // The same conversation for a customer approved for paid generation reaches the finished ad.
    const approved = await request("/api/auth/login", { body: { email: approvedEmail, password } });
    const seller = await workspaceFor(approved, { populateCatalog: true });
    const paidId = await carAd(seller.send);
    const paidPath = "/api/campaigns/" + paidId;
    const { campaign: approvedDraft } = await request(paidPath, { session: approved });
    assert.deepEqual(approvedDraft.marketingPlan.creativeBrief.subject, { name: "Audi 2026", kind: "vehicle" });
    assert.equal(approvedDraft.productName, "Audi 2026");
    assert.deepEqual(approvedDraft.marketingPlan.creativeBrief.productIds, []);
    assert.equal(approvedDraft.marketingPlan.creativeBrief.audience, "Local drivers looking for a premium car");
    assert.equal(approvedDraft.marketingPlan.creativeBrief.objective, "Find a buyer");
    await request(paidPath + "/concept", { session: approved, body: { useRecommended: true } });
    await request(paidPath + "/confirm", { session: approved, body: {}, status: 400 });
    await request(paidPath + "/confirm", { session: approved, body: { adContact: {method:"phone",value:"123",remember:true} }, status: 400 });
    const adContact = {method:"phone",value:"+971501234567",remember:true};
    const { campaign: paid } = await request(paidPath + "/confirm", { session: approved, body: { adContact } });
    assert.equal(paid.marketingPlan.adContact.value, adContact.value);
    assert.ok(paid.suggestedCaption.includes(adContact.value));
    const optionsPath = "/api/ad-contact?businessId=" + paid.businessId;
    assert.deepEqual((await request(optionsPath, {session:approved})).saved, adContact);
    await request(optionsPath, {session:owner, status:404});
    assert.match(paid.conversation.at(-1).text, /costs up to \$0\.25/);
    const quoted = (await seller.send("Where is the ad?", "local_action")).messages.at(-1);
    assert.equal(quoted.reviewCampaignId, paidId);
    assert.match(quoted.text, /costs up to \$0\.25/);
    assert.match(quoted.text, /Review image quote/);
    assert.match(quoted.text, /illustrative/);

    const quote = paid.mediaQuote.textImage;
    const offered = await request(paidPath + "/generate",{session:approved,body:{
      quoteOnly:true,referencePreview:{action:"generate",imageMode:"text",model:quote.model,usd:quote.usd,assetIds:[]}
    }});
    assert.equal(offered.maximumCost,quote.usd);
    const generated = await request(paidPath + "/generate", { session: approved, body: {
      authorizePaid: true, maximumCost: quote.usd, quoteId:offered.quoteId,
      referencePreview: { action: "generate", imageMode: "text", model: quote.model, usd: quote.usd, assetIds: [] },
    } });
    assert.equal(generated.generation.status, "review_required", generated.generation.note);
    assert.equal(generated.campaign.marketingPlan.referenceRenderCopy.elements.cta, true);
    const preview = generated.campaign.creatives[0];
    assert.equal(preview.provider, "sunburst-text-preview");
    const image = await fetch(origin + "/api/creatives/" + preview.id, { headers: { authorization: "Bearer " + approved.token } });
    assert.equal(image.headers.get("content-type"), "image/jpeg");
    assert.match((await seller.send("is it ready?", "local_action")).messages.at(-1).text, /Approve it to save and share/);

    await request(paidPath + "/fidelity", { session: approved, body: { creativeId: preview.id, action: "approve" } });
    const finished = (await seller.send("وين الإعلان", "local_action")).messages.at(-1);
    assert.equal(finished.reviewCampaignId, paidId);
    assert.match(finished.text, /إعلانك النهائي/);
    const saved = (await seller.send("Where is my saved ad?", "local_action")).messages.at(-1);
    assert.equal(saved.advertisements[0].campaignId, paidId);
    const receipt = (await request(mode)).budget.providers.find(({ model }) => model === "gpt-image-2.6-sunburst");
    assert.equal(receipt.calls, 1);

    // Arabic real estate, without a catalog product or a photo.
    const arabic = await newThread();
    const property = await send("بدي اعلان لبيع شقتي في عمان", "provider", arabic);
    assert.ok(property.campaignId);
    const { campaign: flat } = await request("/api/campaigns/" + property.campaignId, { session: owner });
    assert.deepEqual(flat.marketingPlan.creativeBrief.subject, { name: "شقتي في عمان", kind: "real_estate" });
    assert.equal(flat.mediaQuote.textImage.illustrative, true);
    const located = (await send("وين الاعلان؟", "local_action", arabic)).messages.at(-1);
    assert.equal(located.reviewCampaignId, property.campaignId);
    assert.match(located.text, /اعتماد الموجز/);

    // A subject the customer never mentioned is not accepted, so no quote is offered.
    const invented = await newThread();
    const bike = await send("Create an ad for my bike", "provider", invented);
    const bikePath = "/api/campaigns/" + bike.campaignId;
    const { campaign: bikeAd } = await request(bikePath, { session: owner });
    assert.equal(bikeAd.marketingPlan.creativeBrief.subject, undefined);
    assert.equal(bikeAd.mediaQuote.textImage, undefined);
    assert.equal(bikeAd.mediaQuote.imageBlocker, "needs_subject");
    await request(bikePath + "/concept", { session: owner, body: { useRecommended: true } });
    const { campaign: bikeConfirmed } = await request(bikePath + "/confirm", { session: owner, body: {adContact:{method:"none",value:"",remember:false}} });
    assert.match(bikeConfirmed.conversation.at(-1).text, /what the ad shows/);
    assert.doesNotMatch(bikeConfirmed.conversation.at(-1).text, /Review image quote/);
    const glasses=await newThread();
    await send("بدي اعلان لنظاراتي","provider",glasses);
    const review=await send("شمسيه","provider",glasses);
    assert.ok(review.campaignId,JSON.stringify(review.messages.at(-1)));
    const glassesPath="/api/campaigns/"+review.campaignId;
    await request(glassesPath+"/concept",{session:owner,body:{useRecommended:true}});
    const {campaign: sunglasses}=await request(glassesPath+"/confirm",{session:owner,body:{adContact:{method:"none",value:"",remember:false}}});
    assert.equal(sunglasses.productName,"نظارات شمسية");
    assert.equal(sunglasses.mediaQuote.textImage?.available,true);
    assert.equal(sunglasses.generationStatus,"not_started");
    const beforeResume=await callCount();
    const status=await send("وينه","local_action",glasses);
    assert.match(status.messages.at(-1).text,/راجع تكلفة الصورة/);
    const oldPath="/api/campaigns/"+oldCampaign;
    const resume=text=>request("/api/businesses/"+oldBiz+"/conversation",{session:approved,body:{text,conversationId:oldThread},source:"local_action"});
    await resume("وينه");
    assert.equal((await request(oldPath,{session:approved})).campaign.mediaQuote.imageBlocker,"needs_subject");
    const resumed=await resume("كمّل");
    assert.equal(resumed.conversation.campaignId,oldCampaign);
    const restored=(await request(oldPath,{session:approved})).campaign;
    assert.equal(restored.productName,"نظارات شمسية ريبان");
    assert.equal(restored.marketingPlan.creativeBrief.headline,"إطلالتك");
    assert.equal(restored.status,"brief_ready");
    assert.equal(restored.mediaQuote.textImage?.available,true);
    assert.equal(restored.paidImageCount,0);
    await resume("كمل");
    assert.equal((await request(oldPath,{session:approved})).campaign.updatedAt,restored.updatedAt);
    assert.equal(await callCount(),beforeResume);
    assert.doesNotMatch(log, /test-only-no-network/);
  } catch (error) {
    console.error(log.split("\n").slice(-40).join("\n"));
    throw error;
  } finally {
    if (server?.exitCode === null) {
      server.kill("SIGTERM");
      await once(server, "exit");
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
});
