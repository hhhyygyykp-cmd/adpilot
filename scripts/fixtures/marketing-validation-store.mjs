import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

export async function marketingValidationStore(directory) {
  const db = await PGlite.create(directory);
  const query = async (sql, params = []) => (await db.query(sql, params)).rows;
  const migrationDir = new URL("../../migrations/", import.meta.url);
  try {
    await db.exec("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
    const applied = new Set((await query("select name from schema_migrations")).map(({ name }) => name));
    for (const file of (await readdir(migrationDir)).filter((name) => name.endsWith(".sql")).sort()) {
      if (applied.has(file)) continue;
      await db.exec(await readFile(new URL(file, migrationDir), "utf8"));
      await query("insert into schema_migrations (name) values ($1)", [file]);
    }
  } catch (error) {
    await db.close();
    throw error;
  }
  return { query, close: () => db.close() };
}

export async function registerMarketingFixture(query, fixture) {
  const customerId = randomUUID();
  const businessId = randomUUID();
  const productIds = Object.fromEntries(fixture.products.map(({ id }) => [id, randomUUID()]));
  const assetIds = Object.fromEntries(fixture.assets.map(({ id }) => [id, randomUUID()]));
  const products = fixture.products.map((product) => ({
    ...product, id: productIds[product.id], photoAssetId: assetIds[product.photoAssetId],
  }));
  const assets = fixture.assets.map((asset) => ({ ...asset, id: assetIds[asset.id] }));
  await query(`insert into customers (id, email, name, password_hash) values ($1, $2, 'Fixture', 'unused')`,
    [customerId, `${customerId}@example.test`]);
  await query(`insert into businesses (id, customer_id, name, personal_workspace) values ($1, $2, $3, $4)`,
    [businessId, customerId, fixture.name, fixture.personalWorkspace]);
  const upload = async (asset) => query(`insert into business_assets
    (id, customer_id, business_id, kind, original_name, mime_type, byte_size, storage_key)
    values ($1, $2, $3, $4, 'test-reference.png', 'image/png', 1, $5)`,
    [asset.id, customerId, businessId, asset.kind, `fixture/${asset.id}`]);
  for (const asset of assets) await upload(asset);
  return { snapshot: { ...fixture, customerId, businessId, products, assets }, upload, productIds };
}
