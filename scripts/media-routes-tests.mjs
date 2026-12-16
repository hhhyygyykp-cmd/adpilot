import assert from "node:assert/strict";
import test from "node:test";
import { startLocalHttpTestServer } from "./local-http-test-server.mjs";

test("studio routes require a matching one-use quote; rejected and ambiguous submissions settle differently", {timeout:120000}, async t => {
  const server = await startLocalHttpTestServer({mockMedia:true});
  t.after(() => server.stop());
  async function post(path,body,session,status=200) {
    const headers={"content-type":"application/json"};
    if(session) Object.assign(headers,{authorization:"Bearer "+session.token,"x-csrf-token":session.csrf});
    const response=await fetch(server.origin+path,{method:"POST",headers,body:JSON.stringify(body)});
    const result=await response.json();
    assert.equal(response.status,status,path+" "+(result.error??""));
    return result;
  }
  const owner=await post("/api/auth/register",{email:"studio@local.test",language:"en",name:"Studio",password:"isolated-local-only"},null,201);
  const image="/api/generate-image", logo="/api/generate-logo", video="/api/generate-video";
  async function approve(path,prompt) {
    const offer=await post(path,{prompt,quoteOnly:true},owner);
    assert.ok(offer.maximumCost>0);
    return {prompt,quoteId:offer.quoteId,maximumCost:offer.maximumCost,authorizePaid:true};
  }
  const first=await approve(image,"one");
  await post(image,{prompt:"one",authorizePaid:true},owner,409);
  await post(image,{...first,prompt:"two"},owner,409);
  await post(logo,first,owner,409);
  const result=await post(image,first,owner);
  assert.equal(result.job.status,"completed");
  assert.equal(result.budget.spentUsd,first.maximumCost);
  await post(image,first,owner,409);
  const second=await approve(logo,"brand");
  assert.equal((await post(logo,second,owner)).job.status,"completed");
  const expensive=await approve(video,"clip");
  await post(video,expensive,owner,402);
  const rejected=await approve(image,"reject");
  await post(image,rejected,owner,502);
  const uncertain=await approve(image,"timeout");
  await post(image,uncertain,owner,502);
  const check=await post(image,{prompt:"balance",quoteOnly:true},owner);
  assert.equal(check.budget.heldUsd,uncertain.maximumCost);
  assert.equal(check.budget.spentUsd,Number((first.maximumCost+second.maximumCost).toFixed(6)));
});
