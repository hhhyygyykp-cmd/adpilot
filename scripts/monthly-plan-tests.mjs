import test from "node:test";
import assert from "node:assert/strict";
import { startLocalHttpTestServer } from "./local-http-test-server.mjs";
import { packages, counts, suggestPlan, monthLength, parsePlan } from "../src/lib/monthly-plan.ts";

test("monthly catalog has exact AED prices, image and tier quotas, assistant and Instagram counts",()=>{
  assert.deepEqual(packages.map(p=>[p.aed,...p.quotas,p.messages,p.accounts]),[
    [149,20,10,5,0,0,200,1],[399,60,30,15,10,0,600,3],[899,150,100,30,20,10,2000,5]
  ]);
  assert.deepEqual(["2028-02","2027-02","2027-04","2027-13","2027-2","2027-01"].map(monthLength),[29,28,30,0,0,31]);
});

test("suggestions use the full package evenly, fill around customer entries and respect the start date",()=>{
  for (const p of packages) {
    const existing={day:1,kind:"image",goal:"حجز تجربة قيادة"};
    const plan={packageId:p.id,topic:"BMW",entries:[existing]};
    const next=suggestPlan(plan,29,5,x=>x);
    assert.deepEqual(next.entries[0],existing);
    assert.deepEqual(counts(next.entries),p.quotas);
    assert.ok(next.entries.slice(1).every(e=>e.day>=5&&e.day<=29&&e.goal.startsWith("BMW")));
    const loads=Array.from({length:25},(_,i)=>next.entries.filter(e=>e.day===i+5).length);
    assert.ok(Math.max(...loads)-Math.min(...loads)<=1);
    assert.deepEqual(suggestPlan(next,29,1,x=>x),next);
    assert.deepEqual(parsePlan(next,29),next);
    assert.equal(suggestPlan(plan,29,30,x=>x),null);
  }
});

test("customer monthly drafts are private, editable, validated and never enter generation or publication", {timeout:120000}, async t=>{
  const server=await startLocalHttpTestServer();
  t.after(()=>server.stop());
  const url="/api/monthly-plan";
  const get=url+"?month=2028-02";
  async function request(path,session,body,status=200){
    const headers={"content-type":"application/json"};
    if(session) Object.assign(headers,{authorization:"Bearer "+session.token,"x-csrf-token":session.csrf});
    const res=await fetch(server.origin+path,{method:body?"POST":"GET",headers,body:body?JSON.stringify(body):undefined});
    const data=await res.json();
    assert.equal(res.status,status,JSON.stringify(data).slice(0,180));
    return data;
  }
  const signup=name=>request("/api/auth/register",null,{name,email:name+"@local.test",password:"Local-only123!",language:"ar",accountType:"individual"},201);
  const a=await signup("Rana"), b=await signup("Samer");
  await request(get,null,null,401);
  const first=await request(get,a);
  assert.equal(first.draft,null);
  assert.equal(first.days,29);
  const draft={packageId:"starter",topic:"سماش برغر",entries:[{day:29,kind:"image",goal:"زيادة طلبات التوصيل"}]};
  const body={action:"suggest",firstDay:1,language:"ar",month:"2028-02",revision:0,draft};
  await request(url,{...a,csrf:"wrong"},body,403);
  const suggestion=(await request(url,a,body)).draft;
  assert.deepEqual(counts(suggestion.entries),[20,10,5,0,0]);
  assert.match(suggestion.entries[1].goal.split(" — ")[1],/[\u0600-\u06ff]/);
  assert.equal((await request(get,a)).draft,null);
  const save={...body,action:"save",draft:suggestion};
  const results=await request(url,a,save);
  assert.equal(results.revision,1);
  assert.deepEqual((await request(get,a)).draft,suggestion);
  assert.equal((await request(get,b)).draft,null);
  assert.equal((await request(url+"?month=2028-03",a)).draft,null);
  await request(url,a,save,409);
  const revised={...save,revision:1,draft};
  const edited=await request(url,a,revised);
  assert.equal(edited.revision,2);
  assert.deepEqual(edited.draft,draft);
  await request(url,a,revised,409);
  for(const invalid of [{day:30},{day:0},{day:2.5},{goal:"   "},{goal:"a".repeat(241)},{kind:"premium"},{kind:"video"}]){
    await request(url,a,{...save,revision:2,draft:{...draft,entries:[{...draft.entries[0],...invalid}]}},400);
  }
  await request(url,a,{...save,revision:2,draft:{...draft,entries:Array(21).fill(draft.entries[0])}},400);
  await request(url,a,{...save,action:"publish"},400);
  await request(url,a,{...save,action:"purchase"},400);
  assert.deepEqual((await request(get,a)).draft,draft);
  assert.equal((await request("/api/campaigns",a)).campaigns.length,0);
});
