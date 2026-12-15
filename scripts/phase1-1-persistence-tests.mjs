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

const { campaignDraftStore, loadMarketingRecords } = await import("../src/lib/agent/draft-store.ts");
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
    await first.close();

    const reopened = new PGlite(dir);
    const again = queryOf(reopened);
    const kept = await again(`select id, product_name from campaigns where id = $1 and customer_id = $2`, [firstDraft.id, owner]);
    assert.equal(kept[0].product_name, "Evening class");
    const records = await loadMarketingRecords(again, owner, business);
    assert.equal(records.products[0].id, product);
    assert.equal(records.assets[0].id, logo);
    assert.equal(records.campaigns.some((item) => item.id === firstDraft.id), true);
    const otherRecords = await loadMarketingRecords(again, other, otherBusiness);
    assert.equal(otherRecords.products.length, 0);
    assert.equal(otherRecords.assets.length, 0);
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
