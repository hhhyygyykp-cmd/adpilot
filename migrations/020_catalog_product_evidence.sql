alter table business_products
  add column if not exists product_photo_asset_id uuid references business_assets(id) on delete set null,
  add column if not exists verified_facts jsonb not null default '[]'::jsonb;
