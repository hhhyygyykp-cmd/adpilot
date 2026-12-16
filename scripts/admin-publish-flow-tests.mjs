import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";

test("admin publishing records confirmed posts and prevents blind retries after uncertain responses", async () => {
  const modules = {
    "server-only": "export {}",
    "../audit": "export const audit=async()=>{}",
    "./config": "export const originIsPublicHttps=()=>true;export const publicOriginFromRequest=()=> 'https://example.test'",
    "./connection": "export const readLiveConnection=async()=>({igUserId:'agency',token:'test-token'})",
    "./media-grant": "export const createMediaGrant=async()=>({url:'https://example.test/media'})",
    "./meta": "export const createImageContainer=async()=> 'container';export const createReelContainer=async()=> 'container';export const waitForContainer=async()=>{};export const publishContainer=async()=>{if(globalThis.publishTest.fail)throw new Error('timeout');return 'media-id'};export const fetchPublishedMedia=async()=>({id:'media-id'});export const publicInstagramError=(e)=>e.message",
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
  } finally {
    delete globalThis.routeTest;
    hook.deregister();
  }
});
