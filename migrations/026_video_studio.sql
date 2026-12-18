-- A job survives client disconnects. Only the queued -> submitting transition may buy media.
create table video_studio_jobs (
  id uuid primary key,
  customer_id uuid not null references customers(id) on delete cascade,
  business_id uuid not null references businesses(id) on delete cascade,
  request_key uuid not null,
  fingerprint text not null,
  spec jsonb not null,
  generation_id uuid unique references fal_generations(id) on delete cascade,
  raw_key text,
  creative_id uuid references campaign_creatives(id) on delete set null,
  status text not null check(status in ('queued','submitting','polling','rendering','ready','failed','uncertain')),
  lease uuid,
  attempts integer not null default 0,
  next_run timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique(customer_id, request_key)
);
create unique index studio_active_input on video_studio_jobs(customer_id,fingerprint)
  where status in ('queued','submitting','polling','rendering','uncertain');
create index studio_queue on video_studio_jobs(next_run) where status in ('queued','polling','rendering','submitting');
create index studio_history on video_studio_jobs(customer_id,created_at desc);
