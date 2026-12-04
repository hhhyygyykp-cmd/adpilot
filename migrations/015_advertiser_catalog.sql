alter table businesses add column storefront_url text not null default '';

create table business_products (
  id uuid primary key,
  business_id uuid not null references businesses(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  description text not null default '' check (char_length(description) <= 500),
  created_at timestamptz not null default now()
);
create unique index business_products_name_idx on business_products (business_id, lower(name));
create index published_reels_idx on instagram_publications (published_at desc, id desc)
  where publish_status = 'published';
