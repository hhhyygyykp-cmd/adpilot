import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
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
process.env.ADPILOT_PGLITE_DIR = await mkdtemp(path.join(tmpdir(), "adpilot-instagram-distribution."));
process.env.ADPILOT_META_PUBLISH_APPROVAL = "";

const { marketingValidationStore } = await import("./fixtures/marketing-validation-store.mjs");
const seeded = await marketingValidationStore(process.env.ADPILOT_PGLITE_DIR);
const distribution = await import("../src/lib/instagram/distribution.ts");
const { sql } = await import("../src/lib/db.ts");

const customer = randomUUID();
const businessId = randomUUID();
const campaignId = randomUUID();
const creativeId = randomUUID();

test.before(async () => {
  await seeded.query(`insert into customers (id,email,name,password_hash) values ($1,'distribution@example.test','Owner','unused')`, [customer]);
  await seeded.query(`insert into businesses (id,customer_id,name,public_contact) values ($1,$2,'Mill Lane Cafe','milllane')`, [businessId, customer]);
  await seeded.query(`insert into campaigns (id,customer_id,business_id,product_name) values ($1,$2,$3,'Cardamom coffee')`, [campaignId, customer, businessId]);
  await seeded.query(`insert into campaign_creatives (id,customer_id,campaign_id,kind,provider,prompt,mime_type,byte_size,storage_key,original_name)
    values ($1,$2,$3,'image','sunburst-text-preview','preview','image/jpeg',10,'fixture/ad.jpg','ad.jpg')`, [creativeId, customer, campaignId]);
  await seeded.close();
});

test.after(async () => {
  await rm(process.env.ADPILOT_PGLITE_DIR, { recursive: true, force: true });
});

const business = { name: "Mill Lane Cafe", category: "Cafe", description: "", productsServices: "", preferredLanguage: "en", publicContact: "milllane" };
const campaign = { id: campaignId, businessId, productName: "Cardamom coffee", originalPrompt: "", marketingPlan: null };
const creative = { id: creativeId, kind: "image", provider: "sunburst-text-preview", previewApproved: true };

test("the connected agency permissions cover publishing and advertising reads", () => {
  const capability = distribution.officialCapability([
    "ads_management", "ads_read", "instagram_basic", "instagram_manage_comments",
    "instagram_manage_insights", "instagram_content_publish", "instagram_manage_messages", "public_profile",
  ]);
  assert.equal(capability.canPublish, true);
  assert.equal(capability.canReadInsights, true);
  assert.equal(capability.canManageAds, true);
  assert.deepEqual(capability.missingForPublish, []);
  assert.deepEqual(capability.missingForAds, []);
});

test("the official caption names the customer and publishes through @adpilot.ae once", () => {
  const caption = distribution.composeOfficialCaption("A pause for cardamom coffee", business.name, business.publicContact);
  assert.match(caption, /Mill Lane Cafe/);
  assert.match(caption, /@milllane/);
  assert.equal(caption.match(/@adpilot\.ae/g).length, 1);
  assert.equal(distribution.liveInstagramDispatchAllowed({}), false);
});

test("publish, schedule, and promote stay unsent until a verified Meta result exists", async () => {
  const publish = await distribution.confirmOfficialPost({
    customerId: customer, campaign, business, creative, caption: "A pause for cardamom coffee",
  });
  assert.equal(publish.published, false);
  assert.equal(publish.destination, "@adpilot.ae");
  assert.equal(publish.status, "awaiting_live_approval");
  assert.match(publish.reason, /Nothing was posted/);
  const stored = (await sql("select publish_status, permalink, ig_media_id, destination_username from instagram_publications where creative_id = $1", [creativeId]))[0];
  assert.equal(stored.publish_status, "awaiting_live_approval");
  assert.equal(stored.permalink, null);
  assert.equal(stored.ig_media_id, null);
  assert.equal(stored.destination_username, "adpilot.ae");
  const duplicate = await distribution.confirmOfficialPost({
    customerId: customer, campaign, business, creative, caption: "A pause for cardamom coffee",
  });
  assert.equal(duplicate.status, "awaiting_live_approval");
  assert.equal((await sql("select count(*)::int as count from instagram_publications where creative_id = $1", [creativeId]))[0].count, 1);

  const when = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const scheduled = await distribution.confirmOfficialPost({
    customerId: customer, campaign, business, creative, caption: "Tomorrow morning", scheduledFor: when, timeZone: "Asia/Dubai",
  });
  assert.equal(scheduled.published, false);
  assert.equal(scheduled.status, "scheduled");
  const [{ id: scheduleId }] = await sql("select id from instagram_publications where creative_id=$1", [creativeId]);
  const later = new Date(Date.now() + 3 * 3600000);
  assert.equal(await distribution.claimScheduledPublication(scheduleId, later), undefined, "the clock cannot approve an ad");
  await sql("update instagram_publications set scheduled_for = now() - interval '5 minutes' where creative_id = $1", [creativeId]);
  const due = await distribution.publishDueOfficialPosts();
  assert.equal(due.due, 1);
  assert.equal(due.dispatched, 0);
  assert.equal((await sql("select publish_status, permalink from instagram_publications where creative_id = $1", [creativeId]))[0].publish_status, "scheduled");
  await sql("update instagram_publications set admin_authorized_at=now(),admin_authorized_by=$2 where id=$1", [scheduleId,customer]);
  assert.equal(await distribution.claimScheduledPublication(scheduleId, new Date(0)), undefined);
  const claims = await Promise.all([1,2].map(() => distribution.claimScheduledPublication(scheduleId, later)));
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(claims.find(Boolean).admin_authorized_by, customer);

  const prepared = await distribution.prepareOfficialPost({
    customerId: customer, campaign, business, creative, action: "promote",
    objective: "Traffic", geo: "Al Ain", durationDays: 5, budgetAmount: 100, budgetMode: "lifetime",
  });
  const promotion = await distribution.confirmOfficialPromotion({ customerId: customer, campaign, creative, card: prepared });
  assert.equal(promotion.promoted, false);
  assert.equal(promotion.status, "awaiting_payment");
  const row = (await sql("select status, meta_campaign_id, budget_amount from instagram_promotions where customer_id = $1", [customer]))[0];
  assert.equal(row.status, "awaiting_payment");
  assert.equal(row.meta_campaign_id, null);
  assert.equal(Number(row.budget_amount), 100);
  const otherCustomer = randomUUID();
  await sql(`insert into customers (id,email,name,password_hash) values ($1,'other-distribution@example.test','Other','unused')`, [otherCustomer]);
  const other = await distribution.confirmOfficialPost({
    customerId: otherCustomer, campaign, business, creative, caption: "Not mine",
  });
  assert.equal(other.status, 409);
  assert.match(other.error, /already on @adpilot\.ae/);
});
