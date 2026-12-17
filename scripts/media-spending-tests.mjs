import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") {
      return { shortCircuit: true, url: "data:text/javascript,export%20default%20%7B%7D" };
    }
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL?.includes("/src/lib/")) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

const dir = await mkdtemp(path.join(tmpdir(),"adpilot-budget-"));
process.env.NODE_ENV="test";
delete process.env.DATABASE_URL;
delete process.env.DATABASE_URL_UNPOOLED;
process.env.ADPILOT_PGLITE_DIR=dir;
process.env.FAL_TEST_BUDGET_USD="1.5";
const {sql} = await import("../src/lib/db.ts");
const {budget,paidRequest} = await import("../src/lib/media/spending.ts");
const {reserveFalJob,finishFalJob} = await import("../src/lib/media/fal-jobs.ts");
test.after(async()=>{await rm(dir,{recursive:true,force:true});});
async function customer() {
  const id=randomUUID();
  await sql("insert into customers (id,email,password_hash,name) values ($1,$2,'test','customer')",[id,id+"@local.test"]);
  return id;
}
const terms={model:"mock",prompt:"one"};
async function offer(id,price=.25) {
  const response=await paidRequest(id,terms,price,{quoteOnly:true},()=>assert.fail("Quote generation cannot submit"));
  const body=await response.json();
  return {quoteId:body.quoteId,maximumCost:price,authorizePaid:true};
}
const job=(customerId,costUsd)=>reserveFalJob({customerId,kind:"image",modelId:"mock",prompt:"one",settings:{},costUsd});
function buy(id,approval,run=async()=>{
  const reserved=await job(id,approval.maximumCost);
  await finishFalJob(reserved.id,"completed",[],null);
  return Response.json(reserved);
}) {
  return paidRequest(id,terms,approval.maximumCost,approval,run);
}
test("preview and restored verification reject new quotes and reservations",async()=>{
  const id=await customer();
  for(const flag of ["ADPILOT_TRIAL_PREVIEW","ADPILOT_RESTORE_VERIFY"]) {
    process.env[flag]="1";
    try {
      await assert.rejects(offer(id),{status:503});
      await assert.rejects(job(id,.1),{status:503});
    } finally { delete process.env[flag]; }
  }
  assert.equal((await budget(id)).remainingUsd,.25);
});
test("starter is one-time; legacy limits and historical jobs survive",async()=>{
  const a=await customer(),b=await customer();
  assert.equal((await budget(a)).remainingUsd,.25);
  await sql("update customers set media_allowance=null where id=$1",[b]);
  await sql("insert into fal_generations(id,customer_id,kind,model_id,prompt,status,cost_usd) values ($1,$2,'image','mock','previous','completed',.1)",[randomUUID(),b]);
  assert.equal((await budget(b)).remainingUsd,1.4);
  assert.equal((await budget(a)).global.spentUsd,.1);
});
test("rejects missing, modified, expired, wrong-customer and replayed approvals", async()=>{
  const a=await customer(), b=await customer(), token=await offer(a);
  await assert.rejects(job(a,.1));
  await assert.rejects(buy(a,{...token,authorizePaid:false}));
  await assert.rejects(buy(a,{...token,maximumCost:.1}));
  await assert.rejects(buy(b,token));
  await assert.rejects(paidRequest(a,{...terms,prompt:"other"},.25,token,()=>assert.fail()));
  const expired=await offer(a);
  await sql("update generation_quotes set expires_at=now()-interval '1 hour' where id=$1",[expired.quoteId]);
  await assert.rejects(buy(a,expired));
  const results=await Promise.allSettled([buy(a,token),buy(a,token)]);
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
  assert.equal((await budget(a)).remainingUsd,0);
  await assert.rejects(buy(a,await offer(a,.001)),{status:402});
});
test("reservations block other quotes; ambiguous failures stay held and confirmed rejections release",async()=>{
  const id=await customer();
  const a=await offer(id,.1);
  await buy(id,a,async()=>{
    const j=await job(id,.1);
    await finishFalJob(j.id,"failed",[],"timeout");
    return Response.json({});
  });
  assert.equal((await budget(id)).heldUsd,.1);
  const b=await offer(id,.15);
  await buy(id,b,async()=>{
    await assert.rejects(job(id,.16));
    const j=await job(id,.15);
    await finishFalJob(j.id,"failed",[],"rejected",true);
    return Response.json({});
  });
  assert.equal((await budget(id)).remainingUsd,.15);
  await assert.rejects(buy(id,b),{status:409});
  await sql("update customers set media_paused=true where id=$1",[id]);
  await assert.rejects(buy(id,await offer(id,.01)),{status:402});
});
test("global ceiling serializes different customers, including historical usage and pending holds",async()=>{
  const a=await customer(), b=await customer();
  await sql("update customers set media_allowance=20 where id in ($1,$2)",[a,b]);
  const [first,second]=await Promise.all([offer(a,6),offer(b,6)]);
  const outcomes=await Promise.allSettled([buy(a,first),buy(b,second)]);
  assert.equal(outcomes.filter(r=>r.status==="fulfilled").length,1);
  assert.equal((await budget(b)).global.remainingUsd,3.55);
  await buy(b,await offer(b,3.55));
  await assert.rejects(buy(a,await offer(a,.000001)),{status:402});
  await assert.rejects(sql("update media_spending_policy set ceiling=11"));
});
