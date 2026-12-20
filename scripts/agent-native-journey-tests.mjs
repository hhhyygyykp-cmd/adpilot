import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { hashPassword } from "../src/lib/crypto.ts";
import { marketingValidationStore } from "./fixtures/marketing-validation-store.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));
const liveReview = process.env.ADPILOT_NATIVE_REVIEW_AUTHORIZED === "0.10";
if (liveReview && (!process.env.OPENAI_API_KEY?.trim() || !process.env.ADPILOT_NATIVE_REVIEW_REPORT)) {
  throw new Error("Use the explicitly authorized native live evaluation launcher.");
}

test("native Luna preserves old history and completes 100 consecutive turns despite legacy limits", { timeout: 120_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-native-journey."));
  let server;
  let log = "";
  try {
    for (const entry of ["src", "migrations", "scripts/fixtures", "scripts/inspect-lettering.mjs", "assets", "package.json", "next.config.ts", "tsconfig.json"]) {
      await cp(path.join(repo, entry), path.join(dir, entry), { recursive: true });
    }
    await symlink(path.join(repo, "node_modules"), path.join(dir, "node_modules"), "dir");
    const [customer, business, conversation] = Array.from({ length: 3 }, randomUUID);
    const email = "native-journey@example.test";
    const password = "Local-offline123!";
    const { query, close } = await marketingValidationStore(path.join(dir, "db"));
    const ideas = [
      "أحب فكرة عرض القهوة على الرصيف وقت الدوام لكن تأكد أن النص يتناسب مع الناس القادمين للمقهى.",
      "اقترح إضاءة واقعية مع مساحة للنص. نحكي عن المشهد والوقت والجمهور من غير تخفيضات أو عروض.",
      "I ran a weekend trial for the cafe. Keep later drafts focused on the audience rather than that older campaign.",
      "اقترح فكرة ثانية تنفع لستوري الصباح. نقدر نراجع الأفكار السابقة على حدة بعدين.",
    ];
    const history = [
      { role: "customer", text: "عندنا أيضاً كعك اللوز في المقهى." },
      { role: "agent", text: "اقترحت إعلاناً صباحياً يقدّم كعك اللوز بجانب فنجان قهوة." },
      ...Array.from({ length: 258 }, (_, index) => ({ role: index % 2 ? "agent" : "customer",
        text: ideas[index % ideas.length].repeat(5) })),
    ].map((item) => ({ ...item, id: randomUUID(), at: "2026-12-13T09:00:00.000Z" }));
    try {
      await query(`insert into customers (id,email,name,password_hash,preferred_language,account_type,paid_generation_approved,media_allowance)
        values ($1,$2,'Cafe owner',$3,'en','company',true,1)`, [customer, email, await hashPassword(password)]);
      await query(`insert into businesses (id,customer_id,name,category,is_active,onboarding_complete,assistant_preferences)
        values ($1,$2,'Mill Lane','Cafe',true,true,'{"noOffers":true}')`, [business, customer]);
      await query("insert into assistant_conversations (id,customer_id,business_id,title,messages) values ($1,$2,$3,'Cafe work',$4::jsonb)",
        [conversation, customer, business, JSON.stringify(history)]);
      if (!liveReview) {
        await query("insert into rate_limit_buckets (key,count,reset_at) values ($1,21,now()+interval '45 minutes'),($2,41,now()+interval '20 hours')",
          [`agent:${customer}`, `openai-conversation:${customer}`]);
      }
    } finally { await close(); }
    const listener = createServer().listen(0, "127.0.0.1");
    await once(listener, "listening");
    const port = listener.address().port;
    await new Promise((resolve) => listener.close(resolve));
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], {
      cwd: dir, stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH, TMPDIR: dir, NEXT_TELEMETRY_DISABLED: "1",
        ADPILOT_PGLITE_DIR: path.join(dir, "db"), ADPILOT_LOCAL_TEST_MODE: "full-live",
        ADPILOT_LOCAL_AI_APPROVAL: "1.00", ADPILOT_LOCAL_FULL_LIVE_LEDGER: path.join(dir, "ledger.sqlite"),
        ADPILOT_NATIVE_ASSISTANT_TOOLS: "1", ADPILOT_SUNBURST_TEXT_IMAGES: "1", ADPILOT_REFERENCE_IMAGE_EDITS: "1",
        OPENAI_AGENT_MODEL: "gpt-6-luna", OPENAI_API_KEY: liveReview ? process.env.OPENAI_API_KEY : "offline-stub-only",
        NODE_OPTIONS: liveReview ? "--import=./scripts/fixtures/ios-native-review-provider.mjs" : "--import=./scripts/fixtures/ios-native-journey-stub.mjs",
      },
    });
    for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => { log += chunk; });
    for (let attempt = 0; attempt < 100 && !log.includes("Ready in"); attempt++) {
      assert.equal(server.exitCode, null, log);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    let session;
    async function request(endpoint, body, status = 200) {
      const response = await fetch(`http://127.0.0.1:${port}` + endpoint, {
        method: body === undefined ? "GET" : "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
        headers: { ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(session ? { authorization: "Bearer " + session.token, "x-csrf-token": session.csrf } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await response.json();
      assert.equal(response.status, status, JSON.stringify(data).slice(0, 200));
      return data;
    }
    session = await request("/api/auth/login", { email, password });
    const send = async (text) => (await request(`/api/businesses/${business}/conversation`, { conversationId: conversation, text })).conversation;
    if (liveReview) {
      const results = [];
      let last;
      try {
        for (const text of [
          "شو حكينا قبل عن كعك اللوز؟",
          "Create an Instagram awareness ad for our cardamom coffee. You can choose the audience and creative direction.",
          "Change that same ad to morning pastries for morning commuters. The goal is to bring them into the cafe before work.",
          "Generate the ad.",
          "Does a weekday campaign need a discount?",
        ]) {
          const started = performance.now();
          last = await send(text);
          const latencyMs = Math.round(performance.now() - started);
          const campaign = last.campaignId ? (await request("/api/campaigns/" + last.campaignId)).campaign : null;
          results.push({ user: text, agent: last.messages.at(-1).text, source: last.messages.at(-1).responseSource,
            campaignId: last.campaignId, reviewCampaignId: last.messages.at(-1).reviewCampaignId,
            status: campaign?.status, brief: campaign?.marketingPlan?.creativeBrief, quote: campaign?.mediaQuote?.textImage?.usd, latencyMs });
        }
        assert.match(results[0].agent, /اللوز/);
        assert.ok(results[1].campaignId && results[1].reviewCampaignId === results[1].campaignId);
        assert.equal(results[2].campaignId, results[1].campaignId);
        assert.match(results[2].brief?.subject?.name ?? "", /pastries/i);
        assert.match(results[2].brief?.audience ?? "", /commut/i);
        assert.match(results[2].brief?.objective ?? "", /before work|morning/i);
        assert.equal(results[2].brief?.noOffers, true);
        assert.equal(results[3].reviewCampaignId, results[2].campaignId);
        assert.doesNotMatch(results[4].agent, /approve (?:the |your )?(?:quote|brief)/i);
        assert.ok(results.every((row) => row.source === "provider"));
      } finally {
        const receipts = log.split("\n").filter((line) => line.startsWith('{"event":"local_provider_usage"')).map(JSON.parse);
        const tools = log.split("\n").filter((line) => line.startsWith('{"event":"assistant_tool"')).map(JSON.parse);
        await writeFile(process.env.ADPILOT_NATIVE_REVIEW_REPORT, JSON.stringify({ results, receipts, tools }, null, 2), { mode: 0o600 });
      }
      return;
    }
    const older = await send("شو حكينا قبل عن كعك اللوز؟");
    assert.equal(older.messages.length, history.length + 2);
    assert.match(older.messages.at(-1).text, /كعك اللوز/);
    const coffee = await send("Create an ad for our cardamom coffee.");
    const id = coffee.campaignId;
    assert.equal(coffee.messages.at(-1).reviewCampaignId, id);
    assert.match(coffee.messages.at(-1).text, /Approve brief/);
    assert.doesNotMatch(coffee.messages.at(-1).text, /already finished/);
    const endpoint = "/api/campaigns/" + id;
    const storedBrief = async () => (await request(endpoint)).campaign.marketingPlan.creativeBrief;
    const beforeNarrow = await storedBrief();
    const cta = await send("غيّر الدعوة إلى «راسلنا للتفاصيل» بس، وخلي الباقي متل ما هو.");
    assert.equal(cta.messages.at(-1).reviewCampaignId, id);
    assert.match(cta.messages.at(-1).text, /بقية الموجز كما هي/);
    assert.deepEqual(await storedBrief(), { ...beforeNarrow, cta: "راسلنا للتفاصيل" });
    const headline = await send("Change only the headline to ‘Before the first meeting’.");
    assert.equal(headline.messages.at(-1).text, "The headline is now ‘Before the first meeting.’");
    assert.deepEqual(await storedBrief(), { ...beforeNarrow, cta: "راسلنا للتفاصيل", headline: "Before the first meeting" });
    const beforeVisual = await storedBrief();
    await send("Make the goal awareness before work, but keep the visual direction exactly as it is.");
    assert.deepEqual(await storedBrief(), { ...beforeVisual, objective: "Build awareness before work" });
    const validationReceipts = log.split("\n").filter((line) => line.startsWith('{"event":"assistant_tool"')).map(JSON.parse);
    assert.ok(validationReceipts.some(({ receipt }) => receipt.error === "unverified_subject" && !receipt.persisted.length));
    assert.ok(validationReceipts.some(({ receipt }) => receipt.error === "visual_direction_locked" && !receipt.persisted.length));
    await request(endpoint + "/concept", { useRecommended: true });
    const { campaign: confirmed } = await request(endpoint + "/confirm", {adContact:{method:"none",value:"",remember:false}});
    const quoteTurn = await send("Generate the ad.");
    assert.equal(quoteTurn.messages.at(-1).reviewCampaignId, id);
    assert.match(quoteTurn.messages.at(-1).text, /Review image quote/);
    const lunaCalls = async () => (await request("/api/local-test-mode")).budget.providers.find(({ model }) => model === "gpt-6-luna").calls;
    const beforeFollowUp = await lunaCalls();
    const where = await send("وين بالضبط؟");
    assert.equal(where.messages.at(-1).reviewCampaignId, id);
    assert.equal(where.messages.at(-1).text, "بنفس المحادثة، افتح بطاقة الإعلان تحت هالرسالة واضغط «راجع تكلفة الصورة».");
    assert.equal(await lunaCalls(), beforeFollowUp + 1);
    const quote = { action: "generate", imageMode: "text", model: "gpt-image-2.6-sunburst", usd: 0.25, assetIds: [], campaignRevision: confirmed.updatedAt };
    await request(endpoint + "/generate", { referencePreview: quote }, 409);
    const offer = await request(endpoint + "/generate", {quoteOnly:true,referencePreview:quote});
    assert.equal(offer.maximumCost,quote.usd);
    const approvedBody = {authorizePaid:true,referencePreview:quote,quoteId:offer.quoteId,maximumCost:offer.maximumCost};
    const image = await request(endpoint + "/generate", approvedBody);
    assert.equal(image.generation.status, "review_required", image.generation.note);
    const firstImage = image.campaign.creatives[0].id;
    const typeTurn = await send("Can you make the headline smaller and align it to the right?");
    assert.equal(typeTurn.messages.at(-1).reviewCampaignId, id);
    assert.equal(typeTurn.messages.at(-1).text, "I adjusted the headline layout on the saved scene.");
    const { campaign: typed } = await request(endpoint);
    const original = typed.creatives[0].id;
    assert.notEqual(original, firstImage);
    assert.equal(typed.marketingPlan.referenceRenderCopy.typography.headline.align, "right");
    const revised = await send("Switch this to morning pastries for morning commuters. Bring them in before work.");
    assert.equal(revised.campaignId, id);
    assert.match(revised.messages.at(-1).text, /I revised the draft for morning commuters/);
    assert.doesNotMatch(revised.messages.at(-1).text, /already finished/);
    const { campaign } = await request(endpoint);
    assert.equal(campaign.status, "brief_ready");
    assert.equal(campaign.marketingPlan.creativeBrief.subject.name, "morning pastries");
    assert.equal(campaign.marketingPlan.creativeBrief.audience, "Morning commuters");
    assert.equal(campaign.marketingPlan.creativeBrief.objective, "Bring commuters in before work");
    assert.match(campaign.marketingPlan.creativeBrief.artDirection, /tray of pastries/);
    assert.equal(campaign.marketingPlan.creativeBrief.noOffers, true);
    assert.equal(campaign.creatives[0].id, original);
    assert.equal(campaign.marketingPlan.campaignPreferences.pendingVisualRevision, true);
    const { campaign: selected } = await request(endpoint + "/concept", { useRecommended: true });
    assert.equal(selected.productName, "morning pastries");
    const { campaign: reconfirmed } = await request(endpoint + "/confirm", {adContact:{method:"none",value:"",remember:false}});
    assert.equal(reconfirmed.productName, "morning pastries");
    assert.equal(reconfirmed.interpretedBrief.productName, "morning pastries");
    await request(endpoint + "/generate", approvedBody, 409);
    const staleLayout = await request(endpoint + "/generate", { referencePreview: { action: "render", headline: "Morning pastries" } });
    assert.equal(staleLayout.generation.status, "not_started");
    assert.equal(staleLayout.campaign.creatives[0].id, original);
    const advice = await send("Does a weekday campaign need a discount?");
    assert.match(advice.messages.at(-1).text, /clear reason to visit/);
    assert.equal(advice.campaignId, id);
    await send("Remember this in future campaigns: use a calm voice.");
    assert.equal((await request(`/api/businesses/${business}/memory`)).preferences.voice, "calm");
    const second = await send("Set this aside. I need something for the Gulf plant care service.");
    assert.notEqual(second.campaignId, id);
    assert.equal(second.messages.at(-1).reviewCampaignId, second.campaignId);
    const { campaign: service } = await request("/api/campaigns/" + second.campaignId);
    assert.equal(service.marketingPlan.creativeBrief.subject.kind, "service");
    assert.equal(service.marketingPlan.creativeBrief.audience, "Busy apartment residents");
    assert.equal(service.creatives.length, 0);
    assert.equal((await request(endpoint)).campaign.creatives[0].id, original);
    assert.equal((await request("/api/local-test-mode")).budget.providers.find(({ model }) => model.includes("sunburst")).calls, 1);
    const health = await request("/api/local-test-mode");
    assert.deepEqual(health.runtime.conversationBurst, { maxTurns: 20, windowMs: 1000 });
    const customerHistory = second.messages.length;
    const beforeContinuation = await lunaCalls();
    for (let turn = 1; turn <= 100; turn++) {
      const continued = await send(turn % 2 ? `Offline continuation ${turn}` : `متابعة محادثة تجريبية ${turn}`);
      assert.equal(continued.messages.length, customerHistory + turn * 2);
      assert.equal(continued.messages.at(-1).responseSource, "provider");
      assert.match(continued.messages.at(-1).text, /Offline reply|ردّ تجريبي/);
      // Pace the offline stand-in through the actual burst window.
      await new Promise((resolve) => setTimeout(resolve, 65));
    }
    assert.equal(await lunaCalls(), beforeContinuation + 120, "20 tool follow-ups are provider calls, not separate customer turns");

    const holding = send("Hold offline reply.");
    for (let attempt = 0; attempt < 100 && !log.includes("offline_concurrency_started"); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.match(log, /offline_concurrency_started/);
    await request(`/api/businesses/${business}/conversation`, { conversationId: conversation, text: "Overlapping offline request." }, 409);
    assert.equal((await holding).messages.at(-1).text, "The first turn finished.");
    assert.equal((await send("Offline continuation 101")).messages.at(-1).responseSource, "provider");
    assert.match(log, /"reason":"tool_calls"/);
  } catch (error) {
    console.error(log.split("\n").slice(-28).join("\n"));
    throw error;
  } finally {
    if (server?.exitCode === null) {
      server.kill("SIGTERM");
      await once(server, "exit");
    }
    if (server?.exitCode !== undefined) {
      const stored = await marketingValidationStore(path.join(dir, "db"));
      try {
        const campaigns = await stored.query("select id, status, product_name, marketing_plan->'creativeBrief' as brief from campaigns order by created_at");
        if (liveReview) {
          const reportFile = process.env.ADPILOT_NATIVE_REVIEW_REPORT;
          const report = await readFile(reportFile, "utf8").then(JSON.parse).catch((error) => {
            if (error.code !== "ENOENT") throw error;
            return {};
          });
          await writeFile(reportFile, JSON.stringify({ ...report, persistedCampaigns: campaigns }, null, 2), { mode: 0o600 });
        } else {
          const counters = await stored.query("select split_part(key, ':', 1) as kind,count from rate_limit_buckets where key like 'agent:%' or key like 'openai-conversation:%' order by kind");
          assert.deepEqual(counters, [{ kind: "agent", count: 21 }, { kind: "openai-conversation", count: 41 }]);
        }
      } finally {
        await stored.close();
      }
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
});
