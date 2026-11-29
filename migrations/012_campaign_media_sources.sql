create table if not exists campaign_media_sources (
  campaign_id uuid not null references campaigns(id) on delete cascade,
  customer_id uuid not null references customers(id) on delete cascade,
  kind text not null check (kind in ('image', 'video')),
  storage_key text not null,
  primary key (campaign_id, kind)
);
alter table fal_generations add column if not exists campaign_id uuid references campaigns(id) on delete set null;
