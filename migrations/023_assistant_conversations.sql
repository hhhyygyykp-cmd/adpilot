create table if not exists assistant_conversations (
  id uuid primary key,
  customer_id uuid not null references customers(id) on delete cascade,
  business_id uuid not null references businesses(id) on delete cascade,
  title text not null,
  title_source text not null default 'placeholder',
  messages jsonb not null default '[]'::jsonb,
  campaign_id uuid references campaigns(id) on delete set null,
  pending_question jsonb,
  archived_at timestamptz,
  turn_token uuid,
  turn_started_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists assistant_conversations_workspace_idx
  on assistant_conversations (customer_id, business_id, archived_at, updated_at desc);

alter table campaigns add column if not exists assistant_conversation_id uuid
  references assistant_conversations(id) on delete set null;

alter table businesses add column if not exists assistant_preferences jsonb not null default '{}'::jsonb;

-- Keep the original onboarding state for existing clients. Import one thread per workspace.
insert into assistant_conversations (id, customer_id, business_id, title, title_source, messages, campaign_id, created_at, updated_at)
select b.id, b.customer_id, b.id,
  coalesce(nullif(left(c.product_name, 80), ''),
    (case when b.preferred_language = 'ar' then 'المحادثة السابقة' else 'Previous conversation' end)),
  'auto',
  case when jsonb_typeof(b.onboarding_state->'messages') = 'array' then b.onboarding_state->'messages' else '[]'::jsonb end,
  c.id, b.created_at, b.updated_at
from businesses b
left join campaigns c on c.business_id = b.id and c.customer_id = b.customer_id
  and c.id::text = b.onboarding_state->>'marketingDraftId'
where c.id is not null or case when jsonb_typeof(b.onboarding_state->'messages') = 'array'
  then jsonb_array_length(b.onboarding_state->'messages') > 0 else false end
on conflict (id) do nothing;

update campaigns c set assistant_conversation_id = t.id
from assistant_conversations t
where t.campaign_id = c.id and t.customer_id = c.customer_id and t.business_id = c.business_id
  and c.assistant_conversation_id is null;
