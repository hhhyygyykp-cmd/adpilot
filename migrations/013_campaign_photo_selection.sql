alter table campaigns add column if not exists creative_source text not null default 'generated';
alter table campaigns add column if not exists product_photo_asset_id uuid references business_assets(id) on delete set null;

-- Earlier photo-based requests did not identify their photo. Require a new selection
-- rather than guessing which of the business's photographs belongs to the ad.
update campaigns set creative_source = 'photo'
where original_prompt like '%Creative: use the customer''s uploaded product photo%';
