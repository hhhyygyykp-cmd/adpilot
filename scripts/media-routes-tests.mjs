import { companyRegistration } from "./registration-fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { startLocalHttpTestServer } from "./local-http-test-server.mjs";

test("studio routes require a matching one-use quote; rejected and ambiguous submissions settle differently", {timeout:120000}, async t => {
  const server = await startLocalHttpTestServer({mockMedia:true,mockStudio:true});
  t.after(() => server.stop());
  async function post(path,body,session,status=200,method="POST") {
    const headers={"content-type":"application/json"};
    if(session) Object.assign(headers,{authorization:"Bearer "+session.token,"x-csrf-token":session.csrf});
    const response=await fetch(server.origin+path,{method,headers,body:JSON.stringify(body)});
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
  const admin=await post("/api/auth/login",{email:"demo@adpilot.local",password:"DemoPass123"},null);
  const manage=(changes,user=admin,status=200)=>post("/api/admin/spending",{reason:"test",...changes},user,status,"PATCH");
  await manage({globalPaused:false},owner,403);
  await manage({limitUsd:5},admin,400);
  await manage({globalPaused:false,customerId:owner.customer.id},admin,400);
  assert.equal((await manage({globalPaused:true})).global.paused,true);
  const adminOffer=await post(image,{prompt:"admin",quoteOnly:true},admin);
  assert.equal(adminOffer.budget.adminExempt,true);
  const signed={prompt:"admin",quoteId:adminOffer.quoteId,maximumCost:adminOffer.maximumCost,authorizePaid:true};
  await post(image,signed,admin,402);
  assert.equal((await manage({globalPaused:false})).global.paused,false);
  const exempt=await post(image,signed,admin);
  assert.equal(exempt.budget.remainingUsd,0);
  assert.equal(exempt.budget.spentUsd,signed.maximumCost);
  const first=await approve(image,"one");
  await post(image,first,owner,402);
  await manage({customerId:owner.customer.id,limitUsd:.25});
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
  await server.setMockVideoCredit(0);
  const blocked=await post(studio,{...reviewed,quoteOnly:true},person,503);
  assert.match(blocked.error,/لم يُرسل الطلب/);
  assert.doesNotMatch(blocked.error,/fal/i);
  assert.equal(blocked.quoteId,undefined);
  await server.setMockVideoCredit(0.35);
  const price=await post(studio,{...reviewed,quoteOnly:true},person);
  await server.setMockVideoCredit(0);
  const approval={...reviewed,authorizePaid:true,quoteId:price.quoteId,maximumCost:price.maximumCost};
  await post(studio,approval,person,503);
  assert.deepEqual((await post(studio,undefined,person,200,"GET")).jobs,[]);
  await server.setMockVideoCredit(1.2);
  assert.equal(price.maximumCost,0.35);
  await post(studio,{...reviewed,adContact:{method:"dm",value:"",remember:true},quoteOnly:true},person,409);
  assert.equal(price.budget.heldUsd,0);
  await post(studio,{...reviewed,approvedPrompt:"different",authorizePaid:true,quoteId:price.quoteId,maximumCost:price.maximumCost},person,409);
  const pair={...body,tier:"premium",duration:8,audio:true,separateOpening:true,requestKey:crypto.randomUUID()};
  const opening=await post(studio,{...pair,draftOnly:true},person);
  const reviewedPair={...pair,reviewKey:opening.reviewKey,approvePrompt:true,approvedPrompt:opening.prompt,quoteOnly:true};
  await post(studio,reviewedPair,person,409);
  await post(studio,{...reviewedPair,approvedOpening:opening.opening},person,503);
  await server.setMockVideoCredit(2);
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

test("Create from text never saves the black local card and sends the named model only after approval", {timeout:120000}, async t => {
  const server = await startLocalHttpTestServer({mockTextImages:true});
  t.after(() => server.stop());
  const headers = {"content-type":"application/json"};
  async function call(path,body,status=200) {
    const res = await fetch(server.origin+path,{headers,method:body?"POST":"GET",body:JSON.stringify(body)});
    const data = await res.json();
    assert.equal(res.status,status,path+" "+(data.error??""));
    return data;
  }
  const user = await call("/api/auth/register",{name:"Test",accountType:"individual",language:"ar",
    email:"vehicle@local.test",password:"offline-only-test"},201);
  Object.assign(headers,{authorization:"Bearer "+user.token,"x-csrf-token":user.csrf});
  const {id:businessId}=await call("/api/account/personal-workspace",{unnamed:true},201);
  const prompt="Ad title: BMW 318i, 2020\nAd brief: White BMW 318i, 2020 for sale\nRequested format: image\nCreative: create an image for this ad.";
  const {campaign} = await call("/api/campaigns",{businessId,prompt},201);
  const path="/api/campaigns/"+campaign.id;
  await call(path+"/concept",{useRecommended:true});
  await call(path+"/confirm",{adContact:{method:"none",value:"",remember:false}});
  await call(path+"/generate",{authorizePaid:false,video:false},409);
  const current=(await call(path)).campaign;
  assert.equal(current.creatives.length,0);
  assert.notEqual(current.generationStatus,"ready");
  const quote=current.mediaQuote.textImage;
  assert.ok(quote?.available && quote.illustrative);
  const referencePreview={action:"generate",imageMode:"text",artStyle:"luxury",frame:"story",brandFont:"editorial",model:quote.model,usd:quote.usd,assetIds:[],campaignRevision:current.updatedAt};
  await call(path+"/generate",{quoteOnly:true,referencePreview:{...referencePreview,frame:"landscape"}},400);
  const offer=await call(path+"/generate",{quoteOnly:true,referencePreview});
  assert.equal(offer.maximumCost,0.25);
  assert.deepEqual(await server.mockImages(),[]);
  const approval={authorizePaid:true,maximumCost:offer.maximumCost,quoteId:offer.quoteId,referencePreview};
  await call(path+"/generate",approval,402);
  assert.deepEqual(await server.mockImages(),[]);
  const admin=await call("/api/auth/login",{email:"demo@adpilot.local",password:"DemoPass123"});
  const funded=await fetch(server.origin+"/api/admin/spending",{
    method:"PATCH", headers:{"content-type":"application/json",authorization:"Bearer "+admin.token,"x-csrf-token":admin.csrf},
    body:JSON.stringify({reason:"offline test",customerId:user.customer.id,limitUsd:0.25}),
  });
  assert.equal(funded.status,200);
  await call(path+"/generate",{...approval,referencePreview:{...referencePreview,frame:"square"}},409);
  assert.deepEqual(await server.mockImages(),[]);
  const result=await call(path+"/generate",approval);
  assert.equal(result.generation.status,"review_required", result.generation.note);
  assert.equal(result.campaign.creatives[0]?.provider,"sunburst-text-preview",result.generation.note);
  assert.equal(result.campaign.hasSavedReference,true);
  await call(path+"/generate",approval,409);
  const images=await server.mockImages();
  assert.equal(images.length,1);
  assert.match(images[0].prompt,/BMW 318i,? 2020/i);
  assert.doesNotMatch(images[0].prompt,/AdPilot|hoodie/i);
  assert.equal(images[0].size,"1008x1792");
  assert.match(images[0].prompt,/rim lighting/i);
  const resized=await call(path+"/generate",{referencePreview:{action:"render",frame:"square",backdrop:"dark"}});
  assert.equal(resized.campaign.marketingPlan.referenceRenderCopy.frame,"square",resized.generation.note);
  assert.equal(resized.campaign.marketingPlan.referenceRenderCopy.brandFont,"editorial");
  assert.equal(resized.campaign.marketingPlan.referenceRenderCopy.backdrop,"dark");
  const other=await call("/api/campaigns",{businessId,prompt:"Ad title: عطر الورد\nAd brief: زجاجة عطر الورد فوق الرخام\nRequested format: image"},201);
  assert.equal(other.campaign.mediaQuote.textImage?.usd,0.25);
  assert.equal(other.campaign.creatives.length,0);
  assert.equal((await server.mockImages()).length,1);
});
