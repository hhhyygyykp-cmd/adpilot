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
import { hashPassword } from "../src/lib/crypto.ts";
import { marketingValidationStore } from "./fixtures/marketing-validation-store.mjs";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));

test("Full Live routes new conversations through guarded Luna and identify local and failed turns", { timeout: 120_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-live-dispatch."));
  let server;
  let log = "";
  try {
    for (const entry of ["src", "migrations", "scripts/fixtures", "scripts/inspect-lettering.mjs", "assets", "package.json", "next.config.ts", "tsconfig.json"]) {
      await cp(path.join(repo, entry), path.join(dir, entry), { recursive: true });
    }
    await symlink(path.join(repo, "node_modules"), path.join(dir, "node_modules"), "dir");
    const mediaTester = "individual@dispatch.test";
    const password = "Local-only123!";
    const database = path.join(dir, "db");
    const { query, close } = await marketingValidationStore(database);
    try {
      // This isolated scenario exercises paid generation with funded fixtures,
      // including registrations made by the native flow during the test.
      await query("alter table customers alter column media_allowance set default 1");
      await query(`insert into customers (id, email, name, password_hash, preferred_language, account_type, paid_generation_approved)
        values ($1,$2,'Fixture Customer',$3,'en','individual',true)`, [randomUUID(), mediaTester, await hashPassword(password)]);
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
        NODE_OPTIONS: "--import=./scripts/fixtures/ios-full-live-dispatch-stub.mjs",
      },
    });
    for (const pipe of [server.stdout, server.stderr]) pipe.on("data", (chunk) => { log += chunk; });
    const mode = "/api/local-test-mode";
    const request = async (url, { body, session, method = body === undefined ? "GET" : "POST", status = 200, source } = {}) => {
      const response = await fetch(origin + url, {
        method, redirect: "error", signal: AbortSignal.timeout(15_000),
        headers: {
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(session ? { authorization: "Bearer " + session.token, "x-csrf-token": session.csrf } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const result = await response.json();
      assert.equal(response.status, status, `${url}: ${JSON.stringify(result).slice(0, 280)}`);
      if (source) {
        assert.equal(response.headers.get("x-adpilot-turn-source"), source);
        assert.match(response.headers.get("x-adpilot-turn-id") ?? "", /^[\da-f-]{36}$/);
      }
      return result;
    };

    for (let attempt = 0; attempt < 80 && !log.includes("Ready in"); attempt++) {
      assert.equal(server.exitCode, null, log);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const health = await request(mode);
    assert.equal(health.runtime.configured, true);
    assert.equal(health.runtime.marketingModel, "gpt-6-luna");
    assert.equal(health.runtime.imageModel, "gpt-image-2.6-sunburst");
    const register = (type, language) => request("/api/auth/register", { status: 201,
      body: { email: `${type}@dispatch.test`, password: "Local-only123!", name: "Fixture Customer", ...(type === "company" ? companyRegistration : {accountType:type}), language },
    });
    const owner = await register("company", "ar");
    const individual = await request("/api/auth/login", { body: { email: mediaTester, password } });
    const { business } = await request("/api/businesses", { session: owner, body: {}, status: 201 });
    assert.equal(business.name, "");
    assert.equal(business.onboardingState.awaiting, "name");
    const workspace = "/api/businesses/" + business.id;
    assert.equal((await request(workspace + "/catalog", { session: owner })).products.length, 0);
    const createThread = async () => (await request(workspace + "/conversations", { session: owner, body: {}, status: 201 })).conversation.id;
    const thread = await createThread();
    const send = (text, choices = {}) => request(workspace + "/conversation", {
      session: owner, body: { text, conversationId: thread }, source: "provider", ...choices,
    });
    const greeting = await send("مرحبا");
    assert.equal(greeting.conversation.messages.at(-1).text, "أهلاً، يسعدني الحديث معك.");
    assert.equal(greeting.conversation.messages.at(-1).responseSource, "provider");
    await send("Call me Lina.");
    assert.equal((await request(workspace + "/memory", { session: owner })).preferences.preferredName, "Lina");
    await send("We sell handbound notebooks.");
    assert.equal((await send("What did I tell you I sell?")).conversation.messages.at(-1).text, "You sell handbound notebooks.");
    await send("تمام");
    const asked = await send("What information do you need?");
    assert.equal(asked.conversation.pendingQuestion.about, "objective");
    const answered = await send("I want more store visits.");
    assert.equal(answered.conversation.pendingQuestion, null);
    const idea = await send("Can you recommend an advertising idea?");
    assert.match(idea.conversation.messages.at(-1).text, /short story/);
    const ad = await send("Create an ad for handbound notebooks.");
    assert.ok(ad.conversation.campaignId);
    const { campaign } = await request("/api/campaigns/" + ad.conversation.campaignId, { session: owner });
    assert.equal(campaign.marketingPlan.creativeBrief.headline, "Start on a fresh page");
    assert.equal(campaign.paidImageCount, 0);
    await request("/api/campaigns/" + campaign.id + "/message", {
      session: owner, body: { text: "How should I open the story?" }, source: "provider",
    });
    const independent = await createThread();
    await send("Is this an independent conversation?", { body: { conversationId: independent, text: "Is this an independent conversation?" } });
    await send("What do you call me?");
    await request(workspace, { session: owner, method: "PATCH", body: { name: "Example Bindery" } });
    assert.equal((await request(workspace + "/catalog", { session: owner })).products.length, 0);
    await send("Products are handbound notebooks.");
    await request(workspace + "/conversation", { session: owner, body: { text: "What should I say about my business?" }, source: "provider" });
    const { id: personalWorkspace } = await request("/api/account/personal-workspace", { session: individual, body: {}, status: 201 });
    const personal = "/api/businesses/" + personalWorkspace;
    const { conversation: personalThread } = await request(personal + "/conversations", { session: individual, body: {}, status: 201 });
    await request(personal + "/conversation", { session: individual, body: { text: "Hello", conversationId: personalThread.id }, source: "provider" });
    const callCount = async () => (await request(mode)).budget.providers.reduce((sum, row) => sum + row.calls, 0);
    const beforeLocal = await callCount();
    await send("Where is my saved ad?", { source: "local_action" });
    await send("", { source: "validation_error", status: 400 });
    await send("Hello", { session: individual, source: "validation_error", status: 404 });
    assert.equal(await callCount(), beforeLocal);
    const beforeFailure = (await request(workspace + "/conversations/" + thread, { session: owner })).conversation.messages;
    for (const text of ["Simulate a provider outage.", "Simulate an empty response."]) {
      const failure = await send(text, { source: "provider_failure", status: 503 });
      assert.equal(failure.code, "assistant_unavailable");
    }
    const wait = await send("Simulate provider throttling.", { source: "provider_failure", status: 429 });
    assert.equal(wait.code, "provider_rate_limit");
    assert.equal(wait.retryAfterSec, 3);
    const afterFailure = (await request(workspace + "/conversations/" + thread, { session: owner })).conversation.messages;
    assert.deepEqual(afterFailure, beforeFailure);
    assert.equal(await callCount(), beforeLocal + 3);
    assert.match(log, /"event":"assistant_turn".*"source":"provider"/);
    assert.match(log, /"event":"assistant_turn".*"source":"local_action"/);
    assert.match(log, /"event":"assistant_turn".*"source":"validation_error"/);
    assert.match(log, /"event":"assistant_turn".*"source":"provider_failure"/);
    assert.doesNotMatch(log, /Call me Lina\.|test-only-no-network/);

    const sendPersonal = (text, source = "provider") => request(personal + "/conversation", {
      session: individual, body: { text, conversationId: personalThread.id }, source,
    });
    for (const text of ["I want to create an advertisement.", "AdPilot", "I want you to advertise for yourself."]) {
      assert.equal((await sendPersonal(text)).conversation.campaignId, null);
    }
    const generatedRequest = await sendPersonal("Generate the ad");
    const appDraft = generatedRequest.conversation.campaignId;
    assert.ok(appDraft);
    assert.equal(generatedRequest.conversation.messages.at(-1).reviewCampaignId, appDraft);
    const beforeNavigation = await callCount();
    const locate = await sendPersonal("\u200fWhere?", "local_action");
    assert.equal(locate.conversation.messages.at(-1).reviewCampaignId, appDraft);
    assert.match(locate.conversation.messages.at(-1).text, /ad card/);
    assert.equal(locate.conversation.pendingQuestion, null);
    assert.equal(await callCount(), beforeNavigation);
    const appPath = "/api/campaigns/" + appDraft;
    const { campaign: app } = await request(appPath, { session: individual });
    assert.deepEqual(app.marketingPlan.creativeBrief.subject, { name: "AdPilot", kind: "app" });
    assert.deepEqual(app.referenceAssetIds, []);
    assert.equal(app.status, "brief_ready");
    assert.equal(app.mediaQuote.textImage.model, "gpt-image-2.6-sunburst");
    assert.equal(app.mediaQuote.textImage.usd, 0.25);
    assert.equal(app.mediaQuote.referenceEdit, undefined);
    const body = { authorizePaid: true, referencePreview: { action: "generate", imageMode: "text",
      model: app.mediaQuote.textImage.model, usd: app.mediaQuote.textImage.usd, assetIds: [] } };
    const isImage = (path) => fetch(origin + path, { headers: { authorization: "Bearer " + individual.token } });
    await request(appPath + "/generate", { session: individual, body, status: 409 });
    await request(appPath + "/concept", { session: individual, body: { useRecommended: true } });
    await request(appPath + "/confirm", { session: individual, body: {adContact:{method:"none",value:"",remember:false}} });
    await request(appPath + "/generate", { session: individual, body: { referencePreview: body.referencePreview }, status: 409 });
    const offer = await request(appPath + "/generate",{session:individual,body:{quoteOnly:true,referencePreview:body.referencePreview}});
    assert.equal(offer.maximumCost,.25);
    Object.assign(body,{maximumCost:offer.maximumCost,quoteId:offer.quoteId});
    await request(appPath + "/generate", { session: individual, status:409,
      body: { ...body, referencePreview: { ...body.referencePreview, usd: 0.01 } } });
    assert.equal(await callCount(), beforeNavigation);
    const artwork = await request(appPath + "/generate", { session: individual, body });
    assert.equal(artwork.generation.status, "review_required", artwork.generation.note);
    const preview = artwork.campaign.creatives[0];
    assert.equal(preview.provider, "sunburst-text-preview");
    assert.equal((await isImage("/api/creatives/" + preview.id)).headers.get("content-type"), "image/jpeg");
    await request("/api/creatives/" + preview.id, { session: owner, status: 404 });
    const receipt = (await request(mode)).budget.providers.find(({ model }) => model === "gpt-image-2.6-sunburst");
    assert.equal(receipt.calls, 1);
    assert.equal(receipt.estimatedSpentUsd, 0.0605);
    const revision = await request(appPath + "/generate", { session: individual,
      body: { referencePreview: { action: "render", headline: "Make your next idea visible." } } });
    assert.equal(revision.generation.status, "review_required", revision.generation.note);
    const revised = revision.campaign.creatives[0];
    assert.equal(revision.campaign.hasSavedReference, true);
    assert.notEqual(revised.id, preview.id);
    assert.equal((await isImage("/api/creatives/" + revised.id)).status, 200);
    await request(appPath + "/fidelity", { session: individual, body: { creativeId: revised.id, action: "review" }, status: 404 });
    const approved = await request(appPath + "/fidelity", { session: individual, body: { creativeId: revised.id, action: "approve" } });
    assert.equal(approved.campaign.creatives[0].previewApproved, true);
    await request(appPath + "/approve", { session: individual, body: { creativeId: revised.id }, status: 403 });
    await request(appPath + "/generate", { session: individual, body, status:409 });
    assert.equal(await callCount(), beforeNavigation + 1);
    assert.equal((await sendPersonal("Where is my saved ad?", "local_action")).conversation.messages.at(-1).advertisements[0].campaignId, appDraft);

    const arabicThread = await createThread();
    const sendArabic = (text, source = "provider") => send(text, { body: { text, conversationId: arabicThread }, source });
    const service = await sendArabic("اعمل إعلان لخدمة تنظيف نوافذ نور");
    const serviceId = service.conversation.campaignId;
    assert.ok(serviceId, JSON.stringify(service.conversation.messages.at(-1)));
    assert.equal((await sendArabic("ولّد الإعلان", "local_action")).conversation.messages.at(-1).reviewCampaignId, serviceId);
    assert.equal((await sendArabic("وين؟", "local_action")).conversation.messages.at(-1).reviewCampaignId, serviceId);
    const { campaign: serviceAd } = await request("/api/campaigns/" + serviceId, { session: owner });
    assert.deepEqual(serviceAd.marketingPlan.creativeBrief.subject, { name: "نور", kind: "service" });
    assert.equal(serviceAd.mediaQuote.textImage.model, "gpt-image-2.6-sunburst");
    const servicePath = "/api/campaigns/" + serviceId;
    await request(servicePath + "/concept", { session: owner, body: { useRecommended: true } });
    await request(servicePath + "/confirm", { session: owner, body: {adContact:{method:"none",value:"",remember:false}} });
    const serviceQuote = { ...body.referencePreview, model: serviceAd.mediaQuote.textImage.model, usd: serviceAd.mediaQuote.textImage.usd };
    await request(servicePath + "/generate", { session: owner, body: { referencePreview: serviceQuote }, status: 409 });
    const beforeService = await callCount();
    const serviceOffer = await request(servicePath + "/generate",{session:owner,body:{quoteOnly:true,referencePreview:serviceQuote}});
    assert.equal(serviceOffer.maximumCost,serviceQuote.usd);
    const serviceArtwork = await request(servicePath + "/generate", { session: owner, body: { authorizePaid: true, referencePreview: serviceQuote,maximumCost:serviceOffer.maximumCost,quoteId:serviceOffer.quoteId } });
    assert.equal(serviceArtwork.generation.status, "review_required", serviceArtwork.generation.note);
    assert.equal(serviceArtwork.campaign.customerId, owner.customer.id);
    const servicePreview = serviceArtwork.campaign.creatives[0];
    assert.equal(servicePreview.provider, "sunburst-text-preview");
    assert.equal((await fetch(origin + "/api/creatives/" + servicePreview.id, { headers: { authorization: "Bearer " + owner.token } })).status, 200);
    assert.equal((await fetch(origin + "/api/creatives/" + servicePreview.id, { headers: { authorization: "Bearer " + individual.token } })).status, 404);
    assert.equal(await callCount(), beforeService + 1);
    const legacyProduct = (await request("/api/campaigns/" + campaign.id, { session: owner })).campaign;
    assert.equal(legacyProduct.mediaQuote.textImage, undefined);
  } catch (error) {
    console.error(log.split("\n").slice(-35).join("\n"));
    throw error;
  } finally {
    if (server?.exitCode === null) {
      server.kill("SIGTERM");
      await once(server, "exit");
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
});
