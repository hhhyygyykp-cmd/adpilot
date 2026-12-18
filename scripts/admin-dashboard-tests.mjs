import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return next(new URL("./fixtures/empty-server-only.mjs", import.meta.url).href, context);
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL?.includes("/src/lib/")) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

process.env.NODE_ENV = "test";
process.env.ADPILOT_PGLITE_DIR = await mkdtemp(path.join(tmpdir(), "adpilot-admin-dashboard."));
process.env.ADPILOT_META_PUBLISH_APPROVAL = "";

const { marketingValidationStore } = await import("./fixtures/marketing-validation-store.mjs");
const seeded = await marketingValidationStore(process.env.ADPILOT_PGLITE_DIR);
const distribution = await import("../src/lib/instagram/distribution.ts");
const publications = await import("../src/lib/instagram/publications.ts");
const intake = await import("../src/lib/instagram/intake.ts");
const promotions = await import("../src/lib/instagram/admin-promotions.ts");
const { sql } = await import("../src/lib/db.ts");

const adminId = randomUUID();
const customer = randomUUID();
const businessId = randomUUID();
const campaignId = randomUUID();
const creativeId = randomUUID();
const secondCreative = randomUUID();

test.before(async () => {
  await seeded.query(`insert into customers (id,email,name,password_hash) values ($1,'admin-dashboard@example.test','Admin','unused')`, [adminId]);
  await seeded.query(`insert into customers (id,email,name,password_hash) values ($1,'customer-dashboard@example.test','Customer','unused')`, [customer]);
  await seeded.query(`insert into businesses (id,customer_id,name,public_contact) values ($1,$2,'Mill Lane Cafe','milllane')`, [businessId, customer]);
  await seeded.query(`insert into campaigns (id,customer_id,business_id,product_name) values ($1,$2,$3,'Cardamom coffee')`, [campaignId, customer, businessId]);
  await seeded.query(`insert into campaign_creatives (id,customer_id,campaign_id,kind,provider,prompt,mime_type,byte_size,storage_key,original_name)
    values ($1,$2,$3,'image','sunburst-text-preview','preview','image/jpeg',10,'fixture/ad.jpg','ad.jpg')`, [creativeId, customer, campaignId]);
  await seeded.query(`insert into campaign_creatives (id,customer_id,campaign_id,kind,provider,prompt,mime_type,byte_size,storage_key,original_name)
    values ($1,$2,$3,'image','sunburst-text-preview','preview','image/jpeg',10,'fixture/ad-2.jpg','ad-2.jpg')`, [secondCreative, customer, campaignId]);
  await seeded.close();
});

test.after(async () => {
  await rm(process.env.ADPILOT_PGLITE_DIR, { recursive: true, force: true });
});

const business = { name: "Mill Lane Cafe", category: "Cafe", description: "", productsServices: "", preferredLanguage: "en", publicContact: "milllane" };
const campaign = { id: campaignId, businessId, productName: "Cardamom coffee", originalPrompt: "", marketingPlan: null };
const creative = { id: creativeId, kind: "image", provider: "sunburst-text-preview", previewApproved: true };

test("admin routes check the administrator on the server before reading data", async () => {
  for (const file of [
    "src/app/api/admin/overview/route.ts",
    "src/app/api/admin/jobs/route.ts",
    "src/app/api/admin/customers/route.ts",
    "src/app/api/admin/campaigns/route.ts",
    "src/app/api/admin/instagram/publications/route.ts",
    "src/app/api/admin/instagram/publications/[id]/route.ts",
    "src/app/api/admin/instagram/intake/route.ts",
    "src/app/api/admin/instagram/promotions/route.ts",
    "src/app/api/admin/instagram/promotions/[id]/route.ts",
    "src/app/api/admin/database/backup/route.ts",
  ]) {
    const source = await readFile(file, "utf8");
    const check = source.indexOf("requireAdmin");
    const query = source.search(/sql\(|listPublishingQueue|listOfficialPromotions|authorizePublication|cancelOfficialPromotion/);
    assert.ok(check > 0, file);
    assert.ok(query < 0 || check < query, file);
  }
});

test("local testing cannot dispatch Instagram or a paid promotion", () => {
  assert.equal(distribution.liveInstagramDispatchAllowed({ ADPILOT_OPENAI_ONLY: "1", ADPILOT_META_PUBLISH_APPROVAL: "1" }), false);
  assert.equal(distribution.localInstagramPublishBlocked({ ADPILOT_LOCAL_TEST_MODE: "test" }), true);
  assert.equal(distribution.localInstagramPublishBlocked({ ADPILOT_LOCAL_TEST_MODE: "full-live" }), false);
  assert.equal(distribution.liveInstagramDispatchAllowed({}), false);
});

test("an administrator can review, schedule, and reject without posting or spending", async () => {
  const requested = await distribution.confirmOfficialPost({
    customerId: customer, campaign, business, creative, caption: "A pause for cardamom coffee",
  });
  assert.equal(requested.status, "awaiting_live_approval");
  const queue = await publications.listPublishingQueue();
  const item = queue.find((row) => row.creativeId === creativeId);
  assert.equal(item.destinationUsername, "adpilot.ae");
  assert.equal(item.permalink, null);
  assert.equal(item.igMediaId, null);

  const approved = await publications.authorizePublication({
    adminCustomerId: adminId, publicationId: item.id, caption: "Approved caption",
  });
  assert.equal(approved.status, "authorized");
  assert.equal(approved.igMediaId, null);
  assert.equal(approved.permalink, null);

  const edited = await publications.updatePublicationCaption({
    adminCustomerId: adminId, publicationId: item.id, caption: "Edited caption",
  });
  assert.equal(edited.caption, "Edited caption");
  assert.equal(edited.status, "authorized");

  const prepared = await distribution.prepareOfficialPost({
    customerId: customer, campaign, business, creative, action: "promote",
    objective: "Traffic", geo: "Al Ain", durationDays: 5, budgetAmount: 100, budgetMode: "lifetime",
  });
  const promotion = await distribution.confirmOfficialPromotion({ customerId: customer, campaign, creative, card: prepared });
  assert.equal(promotion.status, "awaiting_payment");
  assert.equal(promotion.promoted, false);
  const listed = await promotions.listOfficialPromotions();
  assert.equal(listed[0].budgetAmount, 100);
  assert.equal(listed[0].metaCampaignId, null);
  const approvedPromotion = await promotions.approveOfficialPromotion({ adminCustomerId: adminId, promotionId: listed[0].id });
  assert.equal(approvedPromotion.status, "authorized");
  assert.equal(approvedPromotion.metaCampaignId, null);
  const cancelled = await promotions.cancelOfficialPromotion({ adminCustomerId: adminId, promotionId: listed[0].id });
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.metaCampaignId, null);

  const second = { ...creative, id: secondCreative };
  const scheduled = await distribution.confirmOfficialPost({
    customerId: customer, campaign, business, creative: second, caption: "Tomorrow",
    scheduledFor: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(), timeZone: "Asia/Dubai",
  });
  assert.equal(scheduled.status, "scheduled");
  const stored = (await sql("select id from instagram_publications where creative_id = $1", [secondCreative]))[0];
  const schedule = await publications.approveScheduledPublication({ adminCustomerId: adminId, publicationId: stored.id });
  assert.equal(schedule.status, "scheduled");
  assert.equal(schedule.adminAuthorized, true);
  assert.equal(schedule.igMediaId, null);
  const declined = await publications.declinePublication({ adminCustomerId: adminId, publicationId: stored.id });
  assert.equal(declined.status, "declined");
  assert.equal(declined.igMediaId, null);
  const live = await sql("select count(*)::int as n from instagram_publications where ig_media_id is not null");
  assert.equal(Number(live[0].n), 0);
});

test("intake stores an approved image and refuses to publish without a live Instagram result", async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  await sql(
    `insert into media_objects (storage_key, mime_type, byte_size, bytes) values ('fixture/ad.jpg','image/jpeg',$1,$2)
     on conflict (storage_key) do update set bytes = excluded.bytes, byte_size = excluded.byte_size`,
    [jpeg.length, jpeg],
  );
  await sql(`update campaign_creatives set preview_approved_at = now() where id = $1`, [creativeId]);
  const missing = await intake.submitOfficialIntake({
    request: new Request("https://adpilot.apps.grok.bot"),
    adminCustomerId: adminId,
    creativeId: randomUUID(),
    caption: "Missing",
    confirm: false,
  });
  assert.equal(missing.status, 404);

  const prepared = await intake.submitOfficialIntake({
    request: new Request("https://adpilot.apps.grok.bot"),
    adminCustomerId: adminId,
    creativeId,
    caption: "Ready for @adpilot.ae",
    confirm: false,
  });
  assert.equal(prepared.published, false);
  assert.equal(prepared.permalink, null);
  assert.equal(prepared.publication.status, "authorized");
  const again = await intake.submitOfficialIntake({
    request: new Request("https://adpilot.apps.grok.bot"),
    adminCustomerId: adminId,
    creativeId,
    caption: "Ready for @adpilot.ae",
    confirm: false,
  });
  assert.equal(again.publication.id, prepared.publication.id);
  const rows = await sql("select count(*)::int as n from instagram_publications where creative_id = $1", [creativeId]);
  assert.equal(Number(rows[0].n), 1);

  process.env.ADPILOT_LOCAL_TEST_MODE = "full-live";
  const blocked = await intake.submitOfficialIntake({
    request: new Request("https://adpilot.apps.grok.bot"),
    adminCustomerId: adminId,
    creativeId,
    caption: "Ready for @adpilot.ae",
    confirm: true,
  });
  delete process.env.ADPILOT_LOCAL_TEST_MODE;
  assert.equal(blocked.status, 409);
  assert.match(blocked.error, /Nothing was posted|Cursor secrets|not connected|public HTTPS/);
  const stored = (await sql("select ig_media_id, permalink, publish_status from instagram_publications where creative_id = $1", [creativeId]))[0];
  assert.equal(stored.ig_media_id, null);
  assert.equal(stored.permalink, null);
  assert.notEqual(stored.publish_status, "published");
});

test("admin jobs distinguish quotes, settled costs, pending holds and unavailable historical quotes", async () => {
  const { listAdminJobs } = await import("../src/lib/admin/generation-jobs.ts");
  const quote = randomUUID();
  const ids = Array.from({length: 5}, () => randomUUID());
  assert.deepEqual(await listAdminJobs(null), { jobs: [], next: null });
  await sql("insert into generation_quotes(id,customer_id,fingerprint,price,expires_at) values ($1,$2,'fixture',0.25,now())", [quote,customer]);
  for (const [index, status] of ["completed","in_progress","queued","failed","failed"].entries()) {
    const settings = [{estimatedUsd:0.2},{estimatedUsd:0.4},{},{chargeUncertain:true},{chargeUncertain:false}][index];
    await sql(`insert into fal_generations(id,customer_id,kind,model_id,prompt,settings,status,cost_usd,quote_id,created_at)
      values($1,$2,'image','test-model','private text',$3,$4,$5,$6,'2026-01-01')`,
      [ids[index], index === 2 ? adminId : customer,JSON.stringify(settings),status,[0.05334,0.4,0.1,0.5,0][index],index === 0 ? quote : null]);
  }
  const first = await listAdminJobs(null, 2);
  const rest = await listAdminJobs(first.next, 3);
  assert.equal(rest.next,null);
  const jobs = [...first.jobs,...rest.jobs];
  assert.deepEqual(jobs.map(j => j.id),[...ids].sort().reverse());
  const byId = ids.map(id => jobs.find(j=>j.id===id));
  assert.deepEqual(byId.map(j=>j.actualUsd),[0.05334,null,null,null,0]);
  assert.deepEqual(byId.map(j=>j.quotedUsd),[0.25,0.4,null,null,null]);
  assert.equal(byId[0].customerEmail,"customer-dashboard@example.test");
  assert.equal(byId[2].customerEmail,"admin-dashboard@example.test");
  assert.equal(byId[0].model,"test-model");
  assert.equal(JSON.stringify(jobs).includes("private text"),false);
});

test("spending limit input is decimal, precise and capped only for the global policy", async () => {
  const { parseSpendingLimit } = await import("../src/lib/admin/spending-limit.ts");
  for (const invalid of ["", " ", "1.", "-1", "10.01", "10.000001", "0.0000001", "1e1", "Infinity", "NaN", "0x10", "abc", "1,000", "١٠٫١"]) {
    assert.equal(parseSpendingLimit(invalid,true),null,invalid);
  }
  for (const [raw,n] of [["0",0],["10",10],["10.000000",10],[".25",0.25],["٠٫٢٥",0.25],["0.000001",0.000001]]) {
    assert.equal(parseSpendingLimit(raw,true),n);
  }
  assert.equal(parseSpendingLimit("12.25",false),12.25);
  assert.equal(parseSpendingLimit("1000000000",false),null);
});

test("saved campaign previews remain restricted to the owner and verified administrators", async () => {
  const { getOwnedCreative } = await import("../src/lib/queries/creatives.ts");
  assert.equal(await getOwnedCreative(adminId, creativeId, false), null);
  assert.equal((await getOwnedCreative(customer, creativeId)).campaign_id, campaignId);
  assert.equal((await getOwnedCreative(adminId, creativeId, true)).customer_id, customer);
});
