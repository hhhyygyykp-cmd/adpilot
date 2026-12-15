alter table instagram_publications add column if not exists scheduled_for timestamptz;
alter table instagram_publications add column if not exists schedule_zone text;
alter table instagram_publications add column if not exists destination_username text not null default 'adpilot.ae';

alter table instagram_publications drop constraint if exists instagram_publications_status_chk;
alter table instagram_publications add constraint instagram_publications_status_chk check (
  publish_status in (
    'pending_admin',
    'awaiting_customer',
    'authorized',
    'scheduled',
    'awaiting_live_approval',
    'publishing',
    'published',
    'failed',
    'withdrawn',
    'declined'
  )
);

create table if not exists instagram_promotions (
  id uuid primary key,
  customer_id uuid not null references customers(id) on delete cascade,
  business_id uuid not null references businesses(id) on delete cascade,
  campaign_id uuid not null references campaigns(id) on delete cascade,
  creative_id uuid not null references campaign_creatives(id) on delete cascade,
  objective text not null,
  geo text not null,
  duration_days integer not null,
  budget_amount numeric(12, 2) not null,
  budget_currency text not null,
  budget_mode text not null,
  status text not null,
  meta_campaign_id text,
  last_error text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint instagram_promotions_budget_mode_chk check (budget_mode in ('daily', 'lifetime')),
  constraint instagram_promotions_status_chk check (
    status in ('awaiting_payment', 'authorized', 'paused', 'active', 'failed', 'cancelled')
  ),
  constraint instagram_promotions_duration_chk check (duration_days between 1 and 30),
  constraint instagram_promotions_budget_chk check (budget_amount > 0 and budget_amount <= 100000)
);

create index if not exists instagram_promotions_customer_idx
  on instagram_promotions (customer_id, updated_at desc);

create index if not exists instagram_publications_schedule_idx
  on instagram_publications (publish_status, scheduled_for);
