-- Planning only. A draft confers no entitlements and never enters a publishing queue.
create table monthly_ad_plans (
  customer_id uuid not null references customers(id) on delete cascade,
  plan_month date not null check (extract(day from plan_month)=1),
  revision integer not null default 1 check (revision>0),
  draft jsonb not null check (jsonb_typeof(draft)='object'),
  updated_at timestamptz not null default now(),
  primary key(customer_id,plan_month)
);
