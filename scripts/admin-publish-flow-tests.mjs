import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";

test("admin publishing records confirmed posts and prevents blind retries after uncertain responses", async () => {
  const modules = {
    "server-only": "export {}",
    "../audit": "export const audit=async()=>{}",
    "./config": "export const TARGET_INSTAGRAM_USERNAME='adpilot.ae';export const normalizeInstagramUsername=v=>v.toLowerCase();export const originIsPublicHttps=()=>true;export const publicOriginFromRequest=()=> 'https://example.test'",
    "./connection": "export const readLiveConnection=async()=>({igUserId:'agency',token:'test-token'})",
    "./media-grant": "export const createMediaGrant=async()=>({url:'https://example.test/media'})",
    "./meta": "export const readOfficialIdentity=async()=>({id:'agency',username:globalThis.publishTest.username??'adpilot.ae'});export const createImageContainer=async()=> 'container';export const createReelContainer=async()=> 'container';export const waitForContainer=async()=>{};export const publishContainer=async()=>{if(globalThis.publishTest.fail)throw new Error('timeout');return 'media-id'};export const fetchPublishedMedia=async()=>({id:'media-id'});export const publicInstagramError=(e)=>e.message",
    "./publications": "export const markPublishing=async()=>globalThis.publishTest.claim;export const markPublished=async({igMediaId})=>{globalThis.publishTest.saved=igMediaId};export const markPublishFailed=async()=>{globalThis.publishTest.failed=true};export const markPublishUncertain=async()=>{globalThis.publishTest.uncertain=true};export const getPublicationRow=async()=>globalThis.publishTest.saved?{ig_media_id:globalThis.publishTest.saved}:null;export const mapPublication=(row)=>({id:row.ig_media_id})",
  };
  const hook = registerHooks({ resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/instagram/publish.ts") && modules[specifier]) {
      return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(modules[specifier])}` };
    }
    return next(specifier, context);
  } });
  try {
    const { publishAuthorizedAd } = await import("../src/lib/instagram/publish.ts");
    const input = { request: new Request("https://example.test"), adminCustomerId: "admin", publicationId: "ad" };
    globalThis.publishTest = { claim: { id: "ad", creative_id: "creative", kind: "image", caption: "Sale" } };
    assert.deepEqual(await publishAuthorizedAd(input), { id: "media-id" });
    assert.equal(globalThis.publishTest.saved, "media-id");
    globalThis.publishTest = { claim: { id: "ad" }, username: "another-account" };
    assert.equal((await publishAuthorizedAd(input)).status, 409);
    assert.equal(globalThis.publishTest.saved, undefined);
    globalThis.publishTest = { claim: { id: "ad", creative_id: "creative", kind: "image", caption: "Sale" }, fail: true };
    const uncertain = await publishAuthorizedAd(input);
    assert.match(uncertain.error, /may have accepted/);
    assert.equal(globalThis.publishTest.uncertain, true);
    assert.notEqual(globalThis.publishTest.failed, true);
    globalThis.publishTest = { claim: null };
    assert.equal((await publishAuthorizedAd(input)).status, 409);
  } finally {
    delete globalThis.publishTest;
    hook.deregister();
  }
});

test("the app publish action requires an admin and customer-approved queue item", async () => {
  const modules = {
    "@/lib/auth": "export const requireAdmin=async()=>globalThis.routeTest.admin?{customer:{id:'admin'}}:{error:new Response('',{status:403})}",
    "@/lib/http": "export const readJson=async(r)=>r.json();export const json=(v)=>Response.json(v);export const errorJson=(error,status=400)=>Response.json({error},{status})",
    "@/lib/rate-limit": "export const clientKey=()=>'';export const rateLimit=async()=>({ok:true})",
    "@/lib/instagram/publications": "export const authorizePublication=async()=>globalThis.routeTest.customerApproved?{id:'ad'}:{error:'Customer approval required',status:409};export const approveScheduledPublication=async()=>({id:'ad'});export const updatePublicationCaption=async()=>({id:'ad'});export const getPublicationRow=async()=>null;export const mapPublication=(v)=>v;export const declinePublication=async()=>({});export const revokeAuthorization=async()=>({});export const refreshPublicationInsights=async()=>null",
    "@/lib/instagram/publish": "export const publishAuthorizedAd=async()=>{globalThis.routeTest.published=true;return {id:'ad',status:'published'}}",
    "@/lib/instagram/distribution": "export const localInstagramPublishBlocked=()=>Boolean(globalThis.routeTest&&globalThis.routeTest.localBlocked)",
  };
  const hook = registerHooks({ resolve(specifier, context, next) {
    if (modules[specifier] && context.parentURL?.includes("/api/admin/instagram/publications/")) {
      return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(modules[specifier])}` };
    }
    return next(specifier, context);
  } });
  const request = () => new Request("https://example.test", { method: "POST", body: JSON.stringify({ action: "approve_and_publish" }) });
  const context = { params: Promise.resolve({ id: "ad" }) };
  try {
    const { POST } = await import("../src/app/api/admin/instagram/publications/[id]/route.ts");
    globalThis.routeTest = { admin: false, customerApproved: true };
    assert.equal((await POST(request(), context)).status, 403);
    assert.notEqual(globalThis.routeTest.published, true);
    globalThis.routeTest = { admin: true, customerApproved: false };
    assert.equal((await POST(request(), context)).status, 409);
    assert.notEqual(globalThis.routeTest.published, true);
    globalThis.routeTest = { admin: true, customerApproved: true };
    assert.equal((await (await POST(request(), context)).json()).publication.status, "published");
    assert.equal(globalThis.routeTest.published, true);
    globalThis.routeTest = { admin: true, customerApproved: true, localBlocked: true };
    const blocked = await POST(request(), context);
    assert.equal(blocked.status, 409);
    assert.match((await blocked.json()).error, /Nothing was posted/);
    assert.notEqual(globalThis.routeTest.published, true);
    const env = { ...process.env };
    try {
      process.env.ADPILOT_OPENAI_ONLY = "1";
      process.env.ADPILOT_META_PUBLISH_APPROVAL = "1";
      globalThis.routeTest = { admin: true, customerApproved: true };
      assert.equal((await POST(request(), context)).status, 503);
      assert.notEqual(globalThis.routeTest.published, true);
      const manual = new Request("https://example.test", { method: "POST", body: JSON.stringify({ action: "publish" }) });
      assert.equal((await POST(manual, context)).status, 200);
      assert.equal(globalThis.routeTest.published, true);
    } finally {
      for (const key of ["ADPILOT_OPENAI_ONLY", "ADPILOT_META_PUBLISH_APPROVAL"]) {
        if (env[key] === undefined) delete process.env[key];
        else process.env[key] = env[key];
      }
    }
  } finally {
    delete globalThis.routeTest;
    hook.deregister();
  }
});

test("OpenAI-only admin review works through the HTTP proxy without permitting Meta dispatch", async () => {
  const { startLocalHttpTestServer } = await import("./local-http-test-server.mjs");
  const business = crypto.randomUUID(), campaign = crypto.randomUUID(), ad = crypto.randomUUID(), pending = crypto.randomUUID();
  const server = await startLocalHttpTestServer({
    openAIOnly: true,
    async seed(query, owner) {
      await query(`insert into businesses (id,customer_id,name) values ($1,$2,'Shop')`, [business,owner]);
      await query(`insert into campaigns (id,customer_id,business_id,original_prompt) values ($1,$2,$3,'Ad')`, [campaign,owner,business]);
      for (const id of [ad, pending]) {
        const creative = crypto.randomUUID();
        await query(`insert into campaign_creatives (id,customer_id,campaign_id,kind,provider,prompt,mime_type,byte_size,storage_key,original_name)
          values ($1,$2,$3,'image','sunburst-text-preview','Ad','image/png',1,$1::uuid::text,'ad.png')`, [creative,owner,campaign]);
        await query(`insert into instagram_publications (id,customer_id,business_id,campaign_id,creative_id,kind,caption,customer_approved_at)
          values ($1,$2,$3,$4,$5,'image','Original',$6)`, [id,owner,business,campaign,creative,id === ad ? new Date().toISOString() : null]);
      }
    },
  });
  try {
    const post = (path, body, session) => fetch(server.origin + path, {
      method: "POST", headers: { "content-type": "application/json",
        ...(session && { authorization: "Bearer " + session.token, "x-csrf-token": session.csrf }) },
      body: JSON.stringify(body),
    });
    const login = await post("/api/auth/login", { email: "demo@adpilot.local", password: "DemoPass123" });
    assert.equal(login.status, 200);
    const admin = await login.json();
    const path = "/api/admin/instagram/publications/";
    const review = (action, id = ad, session = admin) => post(path + id, { action, caption: "Reviewed" }, session);
    assert.equal((await review("authorize", ad, null)).status, 401);
    assert.equal((await review("authorize", ad, { ...admin, csrf: "invalid" })).status, 403);
    assert.equal((await review("authorize", pending)).status, 409);
    for (const action of ["approve_and_publish", "publish", "insights"]) {
      assert.equal((await review(action)).status, 503);
    }
    assert.equal((await post("/api/admin/instagram/connect", {}, admin)).status, 503);
    const read = async () => (await (await fetch(server.origin + path + ad, {
      headers: { authorization: "Bearer " + admin.token },
    })).json()).publication;
    assert.equal((await read()).adminAuthorized, false);
    const approved = await review("authorize");
    assert.equal(approved.status, 200);
    assert.equal((await approved.json()).publication.status, "authorized");
    assert.equal((await review("publish")).status, 503);
    const saved = await read();
    assert.equal(saved.adminAuthorized, true);
    assert.equal(saved.status, "authorized");
    assert.equal(saved.caption, "Reviewed");
    assert.equal(saved.igMediaId, null);
    assert.equal(saved.publishedAt, null);
    assert.equal((await review("revoke")).status, 200);
    assert.equal((await read()).adminAuthorized, false);
  } finally {
    await server.stop();
  }
});

test("manual Instagram permits agency login only and cannot post without credentials", async () => {
  const { startLocalHttpTestServer } = await import("./local-http-test-server.mjs");
  const server = await startLocalHttpTestServer({ openAIOnly: true, manualInstagram: true });
  try {
    const headers = { "content-type": "application/json" };
    const post = (path, body) => fetch(server.origin + path, { headers, method: "POST", body: JSON.stringify(body) });
    const admin = await (await post("/api/auth/login", { email: "demo@adpilot.local", password: "DemoPass123" })).json();
    headers.authorization = "Bearer " + admin.token;
    headers["x-csrf-token"] = admin.csrf;
    const base = "/api/admin/instagram";
    const status = (await (await fetch(server.origin + base, { headers })).json()).instagram;
    assert.equal(status.publishingEnabled, true);
    assert.equal(status.canPublish, false);
    assert.equal((await post(base + "/connect", {})).status, 409);
    assert.equal((await post(base + "/intake", { confirm: true })).status, 503);
    assert.equal((await post(base + "/promotions/" + crypto.randomUUID(), { action: "approve" })).status, 503);
    assert.equal((await post(base + "/publications/" + crypto.randomUUID(), { action: "publish" })).status, 409);
    assert.equal((await post("/api/generate-image", {})).status, 503);
  } finally {
    await server.stop();
  }
});
