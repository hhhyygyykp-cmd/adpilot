import "server-only";

import { sql } from "../db";
import { readUpload } from "../storage";

export type BrandMedia = {
  logo: Buffer | null;
  product: Buffer | null;
};

export async function isProductPhoto(customerId: string, businessId: string, assetId: string): Promise<boolean> {
  const rows = await sql<{ id: string }>(`select id from business_assets where id = $1 and customer_id = $2 and business_id = $3 and kind = 'product_photo'`, [assetId, customerId, businessId]);
  return rows.length > 0;
}

export async function loadBrandMedia(customerId: string, businessId: string, productPhotoAssetId: string | null = null): Promise<BrandMedia> {
  const [logo, product] = await Promise.all([
    latestAsset(customerId, businessId, "logo"),
    productPhotoAssetId ? selectedProductPhoto(customerId, businessId, productPhotoAssetId) : null,
  ]);
  return { logo, product };
}

async function selectedProductPhoto(customerId: string, businessId: string, assetId: string): Promise<Buffer> {
  const rows = await sql<{ storage_key: string }>(
    `select storage_key from business_assets where id = $1 and customer_id = $2 and business_id = $3 and kind = 'product_photo'`,
    [assetId, customerId, businessId],
  );
  if (!rows[0]) throw new Error("The selected product photo is no longer available. Create a new ad and select the photo again.");
  try { return await readUpload(rows[0].storage_key); }
  catch { throw new Error("The selected product photo could not be loaded. Create a new ad and upload it again."); }
}

export function realProductRequired(note: string | null, mustAppear: string | null, hasPhoto: boolean): boolean {
  if (hasPhoto) return true;
  return /(?:use|using|use the|use my)\s+(?:the\s+|my\s+|our\s+)?(?:uploaded|existing|own|real)\s+(?:product\s+)?(?:photo|picture|image)|(?:استخدم|استخدام)\s+(?:صورتي|الصورة المرفوعة)/i.test(`${note ?? ""} ${mustAppear ?? ""}`);
}

async function latestAsset(customerId: string, businessId: string, kind: "logo" | "product_photo"): Promise<Buffer | null> {
  const rows = await sql<{ storage_key: string }>(
    `select storage_key from business_assets
     where customer_id = $1 and business_id = $2 and kind = $3
     order by created_at desc
     limit 1`,
    [customerId, businessId, kind],
  );
  const key = rows[0]?.storage_key;
  if (!key) return null;
  try {
    return await readUpload(key);
  } catch {
    throw new Error(`The saved ${kind === "logo" ? "logo" : "product photo"} could not be loaded. Please upload it again.`);
  }
}
