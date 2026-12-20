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
const {budget,paidRequest,reservationCovered} = await import("../src/lib/media/spending.ts");
const {reserveFalJob,finishFalJob} = await import("../src/lib/media/fal-jobs.ts");
test.after(async()=>{await rm(dir,{recursive:true,force:true});});
async function customer(credit=.25) {
  const id=randomUUID();
  await sql("insert into customers (id,email,password_hash,name) values ($1,$2,'test','customer')",[id,id+"@local.test"]);
  if(credit!==null) await sql("update customers set media_allowance=$2 where id=$1",[id,credit]);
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
test("pre-funded balances, legacy limits and historical jobs survive",async()=>{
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
test("new customers must fund their own balance, even with forged admin fields",async()=>{
  const id=await customer(null);
  await sql("update customers set name='Admin' where id=$1",[id]);
  const token=await offer(id);
  assert.equal((await budget(id)).availableUsd,0);
  await assert.rejects(buy(id,{...token,adminExempt:true,isAdmin:true}),{status:402});
  assert.equal((await budget(id)).heldUsd,0);
});

test("one customer cannot exhaust another balance and double spending stays blocked",async()=>{
  const a=await customer(6), b=await customer(6);
  const offers=await Promise.all([offer(a,6),offer(a,6),offer(b,6)]);
  const outcomes=await Promise.allSettled(offers.map((token,i)=>buy(i===2?b:a,token)));
  assert.equal(outcomes.filter(r=>r.status==="fulfilled").length,2);
  assert.equal(outcomes[2].status,"fulfilled");
  const report=await budget(b);
  assert.equal(report.global.limitUsd,null);
  assert.ok(report.global.spentUsd>=12);
  assert.equal(report.remainingUsd,0);
  assert.equal((await budget(a)).remainingUsd,0);
  await assert.rejects(sql("update media_spending_policy set ceiling=5"));
});

test("admin exemption preserves credit, quotes, costs, pauses and revocation",async()=>{
  const id=await customer(null);
  process.env.ADMIN_EMAILS=id+"@local.test";
  try {
    const approved=await offer(id,12);
    await assert.rejects(buy(id,{...approved,authorizePaid:false}),{status:409});
    await buy(id,approved);
    await assert.rejects(buy(id,approved),{status:409});
    const view=await budget(id);
    assert.equal(view.adminExempt,true);
    assert.equal(reservationCovered(view,false),true);
    assert.equal(reservationCovered({...view,adminExempt:false},true),false);
    assert.equal(reservationCovered({...view,customerTotalUsd:1},false),false);
    assert.equal(view.spentUsd,12);
    assert.equal(view.customerTotalUsd,0);
    const [row]=await sql("select amount from media_spending_ledger where quote_id=$1 and event='completed'",[approved.quoteId]);
    assert.equal(Number(row.amount),12);
    await sql("update customers set media_paused=true where id=$1",[id]);
    const next=await offer(id);
    await assert.rejects(buy(id,next),{status:402});
    await sql("update customers set media_paused=false where id=$1",[id]);
    await sql("update media_spending_policy set ceiling=0");
    await assert.rejects(buy(id,next),{status:402});
    await sql("update media_spending_policy set ceiling=null");
    delete process.env.ADMIN_EMAILS;
    await sql("update customers set media_allowance=1 where id=$1",[id]);
    await assert.rejects(buy(id,next),{status:409});
    assert.equal((await budget(id)).remainingUsd,1);
    await buy(id,await offer(id,.5));
    assert.equal((await budget(id)).remainingUsd,.5);
  } finally { delete process.env.ADMIN_EMAILS; }
});

test("upgrade retires a depleted cap, preserves a stop and never rewrites prior credit or holds", async()=>{
  const { PGlite }=await import("@electric-sql/pglite");
  const { readFile }=await import("node:fs/promises");
  const migration=await readFile(new URL("../migrations/028_customer_media_balances.sql",import.meta.url),"utf8");
  const db=new PGlite();
  try {
    await db.exec(`
      create table customers(media_allowance numeric default .25);
      insert into customers values (13),(.25),(null);
      create table generation_quotes(held numeric);
      insert into generation_quotes values (.351572);
      create table media_spending_policy(id integer primary key,ceiling numeric not null check (ceiling between 0 and 10));
      insert into media_spending_policy values(1,5);
    `);
    for (const cap of [5,0]){
      await db.exec("begin");
      await db.query("update media_spending_policy set ceiling=$1",[cap]);
      await db.exec(migration);
      const [policy]=(await db.query("select * from media_spending_policy")).rows;
      assert.equal(policy.ceiling,cap===0?"0":null);
      assert.equal(Number(policy.retired_ceiling),cap);
      assert.deepEqual((await db.query("select media_allowance from customers order by media_allowance")).rows.map(r=>r.media_allowance),["0.25","13",null]);
      assert.deepEqual((await db.query("select held,admin_exempt from generation_quotes")).rows,[{held:"0.351572",admin_exempt:false}]);
      await db.exec("rollback");
    }
  } finally {await db.close();}
});
