import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { shortCircuit: true, url: "data:text/javascript,export {}" };
    const parent = context.parentURL || "";
    if (specifier.startsWith(".") && !specifier.endsWith(".ts") && /\/src\/lib\/(agent|crypto)/.test(parent)) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

const { campaignDraftStore, loadMarketingDraft, loadMarketingRecords } = await import("../src/lib/agent/draft-store.ts");
const { executeMarketingTool } = await import("../src/lib/agent/marketing-core.ts");

async function migrate(db) {
  const migrationDir = new URL("../migrations/", import.meta.url);
  for (const file of (await readdir(migrationDir)).filter((name) => name.endsWith(".sql")).sort()) {
    await db.exec(await readFile(new URL(file, migrationDir), "utf8"));
  }
}

function queryOf(db) {
  return async (text, params = []) => (await db.query(text, params)).rows;
}

test("drafts, assets, and tenants survive a database restart", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-phase11-"));
  const owner = randomUUID();
  const other = randomUUID();
  const business = randomUUID();
  const otherBusiness = randomUUID();
  const product = randomUUID();
  const logo = randomUUID();
  try {
    const first = new PGlite(dir);
    await migrate(first);
    const query = queryOf(first);
    await query(`insert into customers (id, email, name, password_hash) values ($1, 'owner@example.test', 'Owner', 'unused'), ($2, 'other@example.test', 'Other', 'unused')`, [owner, other]);
    await query(`insert into businesses (id, customer_id, name, category, products_services) values ($1, $2, 'North Gym', 'gym', 'Evening class'), ($3, $4, 'Other Shop', 'retail', 'Shirt')`, [business, owner, otherBusiness, other]);
    await query(`insert into business_products (id, business_id, name, description) values ($1, $2, 'Evening class', 'Weeknight session')`, [product, business]);
    await query(`insert into business_assets (id, customer_id, business_id, kind, original_name, mime_type, byte_size, storage_key) values ($1, $2, $3, 'logo', 'logo.png', 'image/png', 4, $4)`, [logo, owner, business, `${logo}.png`]);
    const store = campaignDraftStore(query, owner, business);
    const [firstDraft, secondDraft] = await Promise.all([
      store.createDraft("Promote Evening class"),
      store.createDraft("Promote Evening class"),
    ]);
    assert.equal(firstDraft.id, secondDraft.id);
    assert.equal([firstDraft.created, secondDraft.created].filter(Boolean).length, 1);
    const otherPrompt = await store.createDraft("A different December plan");
    assert.notEqual(otherPrompt.id, firstDraft.id);
    const updated = await store.updateDraft(firstDraft.id, { productName: "Evening class", offer: null, objective: "More memberships", audience: null, format: "video" });
    assert.equal(updated.ok, true);
    const foreign = campaignDraftStore(query, other, otherBusiness);
    const blocked = await foreign.updateDraft(firstDraft.id, { productName: "Shirt" });
    assert.equal(blocked.ok, false);
    const rows = await query(`select product_name from campaigns where customer_id = $1 and id = $2`, [owner, firstDraft.id]);
    assert.equal(rows[0].product_name, "Evening class");
    const untouched = await query(`select product_name from campaigns where id = $1`, [otherPrompt.id]);
    assert.equal(untouched[0].product_name, null);
    const photo = randomUUID();
    await query(`insert into business_assets (id, customer_id, business_id, kind, original_name, mime_type, byte_size, storage_key) values ($1, $2, $3, 'product_photo', 'class.png', 'image/png', 4, $4)`, [photo, owner, business, `${photo}.png`]);
    await store.savePlan(firstDraft.id, {
      brief: {
        verification: "catalog_context", productIds: [product], productAssetIds: [photo],
        audience: "New members", objective: "More memberships", format: "video", aspectRatio: "9:16",
        channel: "instagram", noOffers: true, verifiedOffer: null, mood: "Warm, energetic",
      },
      strategies: [{ title: "First class", headline: "Step inside", format: "video", cta: "See details" }],
      recommendedIndex: 0, productName: "Evening class", calendar: { durationDays: 30, entries: [{ date: "2027-01-02" }] },
    });
    await query(`update businesses set onboarding_state = $2::jsonb where id = $1`, [
      business, JSON.stringify({ messages: [{ role: "customer", text: "No offers" }], awaiting: null, marketingDraftId: firstDraft.id }),
    ]);
    await first.close();

    const reopened = new PGlite(dir);
    const again = queryOf(reopened);
    const kept = await again(`select id, product_name from campaigns where id = $1 and customer_id = $2`, [firstDraft.id, owner]);
    assert.equal(kept[0].product_name, "Evening class");
    const records = await loadMarketingRecords(again, owner, business);
    assert.equal(records.products[0].id, product);
    assert.ok(records.assets.some(({ id }) => id === logo));
    assert.equal(records.campaigns.some((item) => item.id === firstDraft.id), true);
    const otherRecords = await loadMarketingRecords(again, other, otherBusiness);
    assert.equal(otherRecords.products.length, 0);
    assert.equal(otherRecords.assets.length, 0);
    const [persistedBusiness] = await again(`select onboarding_state from businesses where id = $1`, [business]);
    const active = await loadMarketingDraft(again, owner, business, persistedBusiness.onboarding_state.marketingDraftId);
    assert.equal(active.id, firstDraft.id);
    assert.equal(active.previousBrief.mood, "Warm, energetic");
    assert.equal(active.previousBrief.noOffers, true);
    assert.equal(active.previousCalendar.durationDays, 30);
    assert.equal(active.selectedPhotoAssetId, photo);
    assert.equal(await loadMarketingDraft(again, other, otherBusiness, firstDraft.id), null);
    assert.equal(await loadMarketingDraft(again, owner, otherBusiness, firstDraft.id), null);
    const restartedStore = campaignDraftStore(again, owner, business);
    const preferences = {
      productIds: [product], productAssetIds: [photo], productName: "Evening class",
      audience: "Returning customers", objective: "More memberships", format: "video", aspectRatio: "9:16",
      channel: "instagram", noOffers: true, verifiedOffer: null, mood: "Warm, energetic",
    };
    const partial = { brief: null, strategies: null, calendar: null, recommendedIndex: 0, preferences, invalidateBrief: true, expectedVersion: active.draftVersion };
    assert.equal(await restartedStore.savePlan(firstDraft.id, partial), true);
    assert.equal(await restartedStore.savePlan(firstDraft.id, { ...partial, preferences: { ...preferences, audience: "Stale audience" } }), false);
    assert.equal(await restartedStore.savePlan(firstDraft.id, { ...partial, expectedVersion: null, preferences: { ...preferences, productAssetIds: [logo] } }), false);
    const saved = await loadMarketingDraft(again, owner, business, firstDraft.id);
    assert.equal(saved.previousBrief, null);
    assert.equal(saved.preferences.audience, "Returning customers");
    assert.equal(saved.selectedPhotoAssetId, photo);
    assert.equal(saved.previousCalendar.durationDays, 30);
    const ctx = {
      surface: "business",
      campaignId: null,
      language: "en",
      customerText: "Evening class",
      snapshot: {
        customerId: other,
        businessId: otherBusiness,
        name: "Other Shop",
        category: "retail",
        description: "",
        productsServices: "Shirt",
        targetCustomers: "",
        location: "",
        website: "",
        brandPersonality: "",
        marketingGoals: "",
        brandColors: {},
        assets: otherRecords.assets,
        products: otherRecords.products,
        campaigns: otherRecords.campaigns,
        paidImageCount: 0,
        paidVideoCount: 0,
        imageLimit: 3,
        videoLimit: 2,
        paidGenerationApproved: false,
        draftFacts: { productName: null, offer: null, objective: null, audience: null, format: null },
      },
      writes: foreign,
      memory: { brief: null, strategies: null, calendar: null, recommendedIndex: 0 },
    };
    const stolen = await executeMarketingTool("get_product_details", { businessId: business, productId: product }, ctx);
    assert.equal(stolen.ok, false);
    await reopened.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("catalog evidence and the validated photo follow a draft into the same campaign record", async () => {
  const db = new PGlite();
  try {
    await migrate(db);
    const query = queryOf(db);
    const owner = randomUUID();
    const other = randomUUID();
    const business = randomUUID();
    const otherBusiness = randomUUID();
    const asset = randomUUID();
    const fremd = randomUUID();
    const product = randomUUID();
    await query("insert into customers (id,email,name,password_hash) values ($1,'evidence@example.test','Owner','test'),($2,'other@example.test','Other','test')", [owner, other]);
    await query("insert into businesses (id,customer_id,name) values ($1,$2,'Workshop'),($3,$4,'Other')", [business, owner, otherBusiness, other]);
    for (const [photo, customer, b] of [[asset, owner, business], [fremd, other, otherBusiness]]) {
      await query("insert into business_assets (id,customer_id,business_id,kind,original_name,mime_type,byte_size,storage_key) values ($1,$2,$3,'product_photo','product.png','image/png',3,$4)", [photo, customer, b, photo]);
    }
    await query("insert into business_products (id,business_id,name,product_photo_asset_id,verified_facts) values ($1,$2,'Moss Notebook',$3,'[\"80 pages\"]')", [product, business, fremd]);
    let snapshot = await loadMarketingRecords(query, owner, business);
    assert.equal(snapshot.products[0].photoAssetId, null);
    await query("update business_products set product_photo_asset_id = $2 where id = $1", [product, asset]);
    snapshot = await loadMarketingRecords(query, owner, business);
    assert.deepEqual(snapshot.products[0].verifiedFacts, ["80 pages"]);
    assert.equal(snapshot.products[0].photoAssetId, asset);
    const store = campaignDraftStore(query, owner, business);
    const draft = await store.createDraft("One image of the Moss Notebook");
    const strategies = [{ title: "A page at a time", hook: "Open the notebook", headline: "Make a note", supportingCopy: "", benefit: "", visualDirection: "Notebook in soft light", cta: "Explore the notebook", format: "image" }];
    await store.savePlan(draft.id, { brief: null, strategies, calendar: null, recommendedIndex: 0 });
    assert.equal((await query("select status from campaigns where id = $1", [draft.id]))[0].status, "drafting");
    const brief = {
      verification: "catalog_context", productIds: [product], productAssetIds: [asset],
      objective: "Awareness", audience: "Notebook shoppers", format: "image", verifiedOffer: null,
      headline: "Make a note", cta: "Explore the notebook", artDirection: "Notebook in soft light",
    };
    await store.savePlan(draft.id, { brief, strategies, calendar: null, recommendedIndex: 0, productName: "Moss Notebook" });
    const [ready] = await query("select status, product_photo_asset_id, creative_source, marketing_plan from campaigns where id = $1", [draft.id]);
    assert.equal(ready.status, "brief_ready");
    assert.equal(ready.product_photo_asset_id, asset);
    assert.equal(ready.creative_source, "photo");
    assert.deepEqual(ready.marketing_plan.creativeBrief, brief);
    assert.equal((await store.createDraft("One image of the Moss Notebook")).id, draft.id);
  } finally {
    await db.close();
  }
});
