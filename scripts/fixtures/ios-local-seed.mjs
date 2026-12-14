import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { hashPassword } from "../../src/lib/crypto.ts";
import { marketingValidationStore } from "./marketing-validation-store.mjs";

const [directory] = process.argv.slice(2);
if (!directory) throw new Error("Provide a fresh fixture database directory.");
const { query, close } = await marketingValidationStore(directory);
const password = await hashPassword("LocalDemo123!");
const company = randomUUID();
const individual = randomUUID();
const business = randomUUID();
const workflow = process.env.ADPILOT_TEST_APPROVE_MEDIA === "1";
const fixture = await readFile(new URL("../../benchmarks/creative/operator/second-product.png", import.meta.url));

try {
  await query(`insert into customers (id,email,password_hash,name,preferred_language,account_type,paid_generation_approved)
     values ($1,'business@adpilot.test',$3,'AdPilot Local Business','ar','company',$4),
            ($2,'personal@adpilot.test',$3,'AdPilot Local Person','en','individual',$4)`,
  [company, individual, password, process.env.ADPILOT_TEST_APPROVE_MEDIA === "1"]);
  await query(`insert into businesses (id,customer_id,name,category,description,products_services,target_customers,
      marketing_goals,website,preferred_language,brand_colors,onboarding_state,is_active,onboarding_complete)
     values ($1,$2,$3,$4,$5,$6,$7,
     'التعريف بالتشكيلة','https://satr.example.test','ar','{"primary":"#201B18","accent":"#C5A786"}',
     '{"messages":[],"awaiting":null}',true,true)`, [business, company, ...(workflow
       ? ["متجر الصيغة", "عناية وعطور", "متجر محلي للعناية والعطور", "السيروم والعطور", "محبو العناية والعطور في الإمارات"]
       : ["دار السطر", "قرطاسية", "علامة قرطاسية محلية", "مفكرات وأقلام", "محبو القرطاسية في الإمارات"])]);
  const ids = {};
  const entries = workflow
    ? [["سيروم راديانس", "عبوة زجاجية بقطّارة بيضاء", fixture],
       ["عطر أمبر عود", "عبوة زجاجية بسعة ١٠٠ مل", await readFile(new URL("../../benchmarks/creative/operator/perfume-bottle.png", import.meta.url))]]
    : [["مفكرة السطر", "٨٠ صفحة", fixture], ["قلم نون", "حبر أسود", fixture]];
  for (const [name, details, image] of entries) {
    const photo = randomUUID();
    const storage = `ios-fixtures/${photo}.png`;
    await query("insert into media_objects (storage_key,mime_type,byte_size,bytes) values ($1,'image/png',$2,$3)", [storage,image.length,image]);
    await query(`insert into business_assets (id,customer_id,business_id,kind,original_name,mime_type,byte_size,storage_key)
      values ($1,$2,$3,'product_photo','local-placeholder.png','image/png',$4,$5)`, [photo,company,business,image.length,storage]);
    await query(`insert into business_products (id,business_id,name,description,verified_facts,product_photo_asset_id)
      values ($1,$2,$3,$4,$5::jsonb,$6)`, [randomUUID(),business,name,details,JSON.stringify([details]),photo]);
    ids[name] = { photo, storage };
  }

  const previewProduct = ids[entries[0][0]];
  const preview = randomUUID();
  const creative = randomUUID();
  if (process.env.ADPILOT_TEST_SEED_PREVIEW !== "0") {
    await query(`insert into campaigns (id,customer_id,business_id,status,original_prompt,product_name,
        generation_status,generation_note,creative_source,product_photo_asset_id,format_preference)
      values ($1,$2,$3,'confirmed','Saved image preview fixture','Saved image preview','ready',
        'Local fixture using existing media.','photo',$4,'image')`,
    [preview,company,business,previewProduct.photo]);
    await query(`insert into campaign_creatives (id,customer_id,campaign_id,kind,provider,prompt,mime_type,byte_size,storage_key,original_name)
      values ($1,$2,$3,'image','local','Existing test image','image/png',$4,$5,'local-preview.png')`,
    [creative,company,preview,fixture.length,previewProduct.storage]);
  }
  await writeFile(directory + "/ios-fixture.json", JSON.stringify({ business, preview, creative, products: ids }), { mode: 0o600 });
} finally {
  await close();
}
