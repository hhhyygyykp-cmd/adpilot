-- Reserve a single directing request before contacting the text/vision model.
-- No source images, credentials, chat logs or contact fields are stored here.
create table video_story_drafts (
  customer_id uuid not null references customers(id) on delete cascade,
  business_id uuid not null references businesses(id) on delete cascade,
  request_key uuid not null,
  fingerprint text not null,
  review_key uuid not null,
  story jsonb,
  expires_at timestamptz not null default now() + interval '30 minutes',
  primary key(customer_id,request_key)
);
create index video_story_expiry on video_story_drafts(expires_at);
