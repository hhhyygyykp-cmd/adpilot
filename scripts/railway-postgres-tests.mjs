import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import pg from "pg";
import { encryptBackupPayloadWithPassphrase } from "../src/lib/admin/backup-crypto.ts";
import { reconcileJobs } from "../src/lib/media/pending-jobs.ts";
import { customerInstagramRedirectUri } from "../src/lib/instagram/customer-oauth.ts";
import { redirectUriForOrigin } from "../src/lib/instagram/oauth.ts";
import { restore } from "./restore-railway.mjs";

const key = randomUUID();
const media = Buffer.from([137,80,78,71,0,255,1]);
const encode = tables => encryptBackupPayloadWithPassphrase(gzipSync(JSON.stringify({
  format: "adpilot-logical-backup-v1", generatedAt: new Date(), tables
})), key);

async function fixture(db, current) {
  await db.query("begin");
  try {
    await db.query("create table schema_migrations(name text primary key, applied_at timestamptz default now())");
    for (const f of readdirSync("migrations").filter(f => f.endsWith(".sql")).sort()) {
      if (f.startsWith("025") && !current) break;
      await db.query(readFileSync("migrations/" + f, "utf8"));
      await db.query("insert into schema_migrations(name) values ($1)", [f]);
    }
    const id = randomUUID();
    for (const sql of [
      "insert into customers(id,email,password_hash,name) values ($1,'fixture@example.invalid','hash','عميل')",
      "insert into sessions(id,customer_id,token_hash,csrf_token,expires_at) values ($1,$1,'fixture','test',now())",
      "insert into businesses(id,customer_id) values ($1,$1)",
      "insert into campaigns(id,customer_id,business_id) values ($1,$1,$1)",
      "insert into assistant_conversations(id,customer_id,business_id,campaign_id,title,messages) values ($1,$1,$1,$1,'test','[{\"text\":\"أهلا\"}]')",
      "update campaigns set assistant_conversation_id=$1",
      "insert into campaign_creatives(id,customer_id,campaign_id,kind,provider,prompt,mime_type,byte_size,storage_key,original_name) values ($1,$1,$1,'image','mock','test','image/png',7,'k','test.png')",
      "insert into agency_social_accounts(id,platform,token_ciphertext) values ($1,'instagram','fixture')",
      "insert into fal_generations(id,customer_id,kind,model_id,prompt,request_id,cost_usd,status,updated_at) values ($1,$1,'image','mock/model','test','mock-request',0.15,'in_progress',now()-interval '10 minutes')",
    ]) await db.query(sql,[id]);
    if (current) {
      await db.query("update customers set media_allowance=3.25,media_paused=true");
      await db.query("update media_spending_policy set ceiling=0,retired_ceiling=7");
      await db.query("insert into generation_quotes(id,customer_id,fingerprint,price,held,expires_at) values ($1,$1,'test',0.12,0.12,now())",[id]);
    }
    await db.query("insert into media_objects(storage_key,mime_type,byte_size,bytes) values ('k','image/png',7,$1)",[media]);
    const tables = {};
    for (const { tablename } of (await db.query("select tablename from pg_tables where schemaname='public'")).rows) {
      tables[tablename] = (await db.query("select * from " + tablename)).rows;
    }
    tables.media_objects[0].bytes = { __bytea: true, base64: media.toString("base64") };
    return tables;
  } finally {
    await db.query("rollback");
  }
}

test("agency and customer Meta redirects use the configured HTTPS host", () => {
  const origin = "https://adpilot.example.com";
  assert.equal(customerInstagramRedirectUri(origin+"/"), origin+"/api/instagram/customer/callback");
  assert.equal(redirectUriForOrigin(origin), origin+"/api/admin/instagram/callback");
  assert.throws(() => customerInstagramRedirectUri("http://localhost"));
});

for (const current of [false,true]) test("encrypted restore, media, spending and job restart from " + (current ? "025" : "024"), async () => {
  const socket = process.env.TEST_PG_SOCKET;
  const url = process.env.TEST_PG_URL;
  if (!socket) assert.match(url ?? "", /^postgresql:\/\/postgres:[\w-]+@127\.0\.0\.1:5432\/postgres$/);
  else assert.ok(socket.startsWith("/"));
  const config = socket ? {host:socket,port:55492,user:"postgres"} : {
    host:"127.0.0.1",port:5432,user:"postgres",password:new URL(url).password
  };
  const admin = new pg.Client({...config,database:"postgres"});
  await admin.connect();
  const database = "test_railway_" + randomUUID().replaceAll("-","");
  await admin.query("create database " + database);
  let db = new pg.Client({...config,database});
  try {
    await db.connect();
    const tables = await fixture(db,current);
    const backup = encode(tables);
    await assert.rejects(restore(db,backup,"incorrect"));
    await assert.rejects(restore(db,encode({...tables,media_objects:[]}),key,true), /Referenced media/);
    await assert.rejects(restore(db,encode({...tables,unknown:[]}),key,true), /Backup tables/);
    assert.equal((await restore(db,backup,key)).applied,false);
    assert.equal((await db.query("select count(*) from pg_tables where schemaname='public'")).rows[0].count,"0");
    assert.equal((await restore(db,backup,key,true)).applied,true);
    await db.end();
    db = new pg.Client({...config,database});
    await db.connect();
    await assert.rejects(restore(db,backup,key,true), /Target must be empty/);
    const first = async sql => (await db.query(sql)).rows[0];
    assert.deepEqual((await first("select bytes from media_objects")).bytes,media);
    assert.equal((await first("select messages from assistant_conversations a join campaigns c on c.assistant_conversation_id=a.id and c.id=a.campaign_id")).messages[0].text,"أهلا");
    assert.equal((await first("select password_hash from customers join sessions on sessions.customer_id=customers.id")).password_hash,"hash");
    assert.equal((await first("select token_ciphertext from agency_social_accounts")).token_ciphertext,"fixture");
    assert.equal((await first("select media_allowance from customers")).media_allowance,current ? "3.250000" : null);
    assert.equal((await first("select ceiling from media_spending_policy")).ceiling,current ? "0.000000" : null);
    assert.equal(Number((await first("select retired_ceiling from media_spending_policy")).retired_ceiling),current ? 7 : 10);
    if (current) assert.equal((await first("select held from generation_quotes")).held,"0.120000");
    const starter = await first("insert into customers(id,email,password_hash,name) values (gen_random_uuid(),'new@example.invalid','hash','new') returning media_allowance");
    assert.equal(starter.media_allowance,"0.000000");
    await db.query("insert into fal_generations(id,customer_id,kind,model_id,prompt,request_id,status,settings,updated_at) select gen_random_uuid(), customer_id,kind,'openai','test','other-request','queued',jsonb_build_object('provider','openai'),updated_at from fal_generations");
    const read = async sql => (await db.query(sql)).rows;
    const seen = [];
    const sync = async (...args) => {
      seen.push(args);
      await db.query("update fal_generations set status='completed' where request_id=$1",[args[2]]);
    };
    await reconcileJobs(read,sync);
    await reconcileJobs(read,sync);
    assert.deepEqual(seen,[[tables.customers[0].id,"image","mock-request"]]);
    assert.equal((await first("select cost_usd from fal_generations where request_id='mock-request'")).cost_usd,"0.150000");
    assert.deepEqual((await read("select event from media_spending_ledger order by id")).map(r => r.event),
      current ? ["in_progress","queued","completed"] : ["queued","completed"]);
  } finally {
    await db.end();
    await admin.query("drop database " + database);
    await admin.end();
  }
});
