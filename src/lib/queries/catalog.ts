import "server-only";
import { newId } from "../crypto";
import { sql } from "../db";

export async function readCatalog(customerId: string, businessId: string) {
  const [business] = await sql<{ storefront_url: string }>(
    `select storefront_url from businesses where id = $1 and customer_id = $2 and not personal_workspace`,
    [businessId, customerId],
  );
  if (!business) return null;
  const products = await sql<{ id: string; name: string; description: string; photoAssetId: string | null; verifiedFacts: string[] }>(
    `select id, name, description, product_photo_asset_id as "photoAssetId", verified_facts as "verifiedFacts"
     from business_products where business_id = $1 order by created_at desc, id desc`,
    [businessId],
  );
  return { storefrontUrl: business.storefront_url, products };
}

export async function addProduct(customerId: string, businessId: string, name: string, description: string) {
  const rows = await sql<{ id: string }>(
    `insert into business_products (id, business_id, name, description)
     select $3, id, $4, $5 from businesses where id = $1 and customer_id = $2 and not personal_workspace
       and (select count(*) from business_products where business_id = $1) < 50
     on conflict do nothing returning id`, [businessId, customerId, newId(), name, description],
  );
  return Boolean(rows[0]);
}

export async function removeProduct(customerId: string, businessId: string, productId: string) {
  await sql(`delete from business_products p using businesses b
    where (p.id, p.business_id, b.customer_id) = ($3, $1, $2) and b.id = p.business_id and not b.personal_workspace`,
  [businessId, customerId, productId]);
}

export async function setStorefront(customerId: string, businessId: string, url: string) {
  await sql(`update businesses set storefront_url = $3 where id = $1 and customer_id = $2 and not personal_workspace`,
    [businessId, customerId, url]);
}

export async function setProductEvidence(customerId: string, businessId: string, productId: string, photoAssetId: string | null, verifiedFacts: string[]) {
  const rows = await sql<{ id: string }>(
    `update business_products p set product_photo_asset_id = $4::uuid, verified_facts = $5::jsonb
     from businesses b
     where p.id = $3 and p.business_id = b.id and b.id = $2 and b.customer_id = $1 and not b.personal_workspace
       and ($4::uuid is null or exists (
         select 1 from business_assets a where a.id = $4 and a.customer_id = $1 and a.business_id = $2 and a.kind = 'product_photo'
       ))
     returning p.id`,
    [customerId, businessId, productId, photoAssetId, JSON.stringify(verifiedFacts)],
  );
  return Boolean(rows[0]);
}
