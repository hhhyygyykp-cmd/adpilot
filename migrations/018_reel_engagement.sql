create table reel_likes (
  publication_id uuid not null references instagram_publications(id) on delete cascade,
  customer_id uuid not null references customers(id) on delete cascade,
  primary key (publication_id, customer_id)
);

create table reel_comments (
  id uuid primary key,
  publication_id uuid not null references instagram_publications(id) on delete cascade,
  customer_id uuid not null references customers(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);

create index reel_comments_page_idx on reel_comments (publication_id, created_at desc, id desc);
