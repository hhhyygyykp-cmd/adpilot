-- NULL identifies a pre-migration account. Only future inserts get starter credit.
alter table customers add column media_allowance numeric(16,6) check (media_allowance >= 0);
alter table customers alter column media_allowance set default 0.25;
alter table customers add column media_paused boolean not null default false;

create table media_spending_policy (
 id integer primary key check (id = 1),
 ceiling numeric(16,6) not null check (ceiling between 0 and 10)
);
insert into media_spending_policy values (1,10);
create table generation_quotes (
 id uuid primary key, customer_id uuid not null references customers(id),
 fingerprint text not null, price numeric(16,6) not null check (price > 0),
 held numeric(16,6) not null default 0 check (held between 0 and price),
 expires_at timestamptz not null, approved_at timestamptz, closed_at timestamptz
);
create index generation_quotes_active on generation_quotes(customer_id) where held > 0;
alter table fal_generations add column quote_id uuid references generation_quotes(id);
create unique index one_submission_per_kind on fal_generations(quote_id,kind) where quote_id is not null;
create table media_spending_ledger (
 id bigint generated always as identity primary key,
 customer_id uuid, actor_id uuid, quote_id uuid, job_id uuid,
 event text not null, amount numeric(16,6) not null, reason text not null default '',
 created_at timestamptz not null default now()
);
create index media_ledger_customer on media_spending_ledger(customer_id,id desc);

-- Journal all provider transitions, including legacy reference-image receipts.
create function record_media_charge() returns trigger language plpgsql as $$
begin
 if tg_op='INSERT' or new.status is distinct from old.status or new.cost_usd is distinct from old.cost_usd then
   insert into media_spending_ledger(customer_id,quote_id,job_id,event,amount)
   values(new.customer_id,new.quote_id,new.id,
     case when new.status='failed' and new.settings->>'chargeUncertain'='true' then 'uncertain' else new.status end,new.cost_usd);
 end if;
 return new;
end $$;
create trigger media_charge_events after insert or update on fal_generations
for each row execute function record_media_charge();
