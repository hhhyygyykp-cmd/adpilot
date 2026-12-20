import { companyRegistration } from "./registration-fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { startLocalHttpTestServer } from "./local-http-test-server.mjs";

test("studio routes require a matching one-use quote; rejected and ambiguous submissions settle differently", {timeout:120000}, async t => {
  const server = await startLocalHttpTestServer({mockMedia:true,mockStudio:true});
  t.after(() => server.stop());
  async function post(path,body,session,status=200) {
    const headers={"content-type":"application/json"};
    if(session) Object.assign(headers,{authorization:"Bearer "+session.token,"x-csrf-token":session.csrf});
    const response=await fetch(server.origin+path,{method:"POST",headers,body:JSON.stringify(body)});
    const result=await response.json();
    assert.equal(response.status,status,path+" "+(result.error??""));
    return result;
  }
  const owner=await post("/api/auth/register",{...companyRegistration,email:"studio@local.test",language:"en",name:"Studio",password:"isolated-local-only"},null,201);
  const image="/api/generate-image", logo="/api/generate-logo", video="/api/generate-video";
  async function approve(path,prompt) {
    const review=path===video?{approvePrompt:true,approvedPrompt:prompt}:{};
    const offer=await post(path,{...review,prompt,quoteOnly:true},owner);
    assert.ok(offer.maximumCost>0);
    return {...review,prompt,quoteId:offer.quoteId,maximumCost:offer.maximumCost,authorizePaid:true};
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
  await post(video,{prompt:"clip",quoteOnly:true},owner,409);
  const studio="/api/video-studio";
  const person=await post("/api/auth/register",{email:"videoreview@local.test",language:"ar",name:"Tester",accountType:"individual",password:"isolated-local-only"},null,201);
  const {id:businessId}=await post("/api/account/personal-workspace",{unnamed:true},person,201);
  const body={businessId,adContact:{method:"none",value:"",remember:false},tier:"economy",duration:5,aspect:"9:16",resolution:"720p",audio:false,
    inputMode:"text",requestKey:crypto.randomUUID(),headline:"سماش برغر",directed:true};
  await post(studio,{...body,quoteOnly:true},person,409);
  const draft=await post(studio,{...body,draftOnly:true},person);
  assert.ok(draft.prompt.includes(body.headline));
  const reviewed={...body,reviewKey:draft.reviewKey,approvePrompt:true,approvedPrompt:draft.prompt+" Soft lighting."};
  await post(studio,{...reviewed,duration:10,quoteOnly:true},person,409);
  const price=await post(studio,{...reviewed,quoteOnly:true},person);
  assert.equal(price.maximumCost,0.35);
  await post(studio,{...reviewed,adContact:{method:"dm",value:"",remember:true},quoteOnly:true},person,409);
  assert.equal(price.budget.heldUsd,0);
  await post(studio,{...reviewed,approvedPrompt:"different",authorizePaid:true,quoteId:price.quoteId,maximumCost:price.maximumCost},person,409);
  const pair={...body,tier:"premium",duration:8,audio:true,separateOpening:true,requestKey:crypto.randomUUID()};
  const opening=await post(studio,{...pair,draftOnly:true},person);
  const reviewedPair={...pair,reviewKey:opening.reviewKey,approvePrompt:true,approvedPrompt:opening.prompt,quoteOnly:true};
  await post(studio,reviewedPair,person,409);
  const both=await post(studio,{...reviewedPair,approvedOpening:opening.opening},person);
  assert.equal(both.maximumCost,2);
  assert.equal(both.budget.heldUsd,0);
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
