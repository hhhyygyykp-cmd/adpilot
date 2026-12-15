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
