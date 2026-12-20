-- Preserve the previous setting for audit. Zero is an existing emergency
-- stop and must never be automatically cleared by an upgrade or restore.
alter table media_spending_policy add column retired_ceiling numeric(16,6);
update media_spending_policy set retired_ceiling=ceiling;
alter table media_spending_policy alter column ceiling drop not null;
update media_spending_policy set ceiling=null where ceiling>0;
-- NULL = no shared ceiling. Keep zero compatible with the provider overrun stop.
alter table media_spending_policy add constraint media_emergency_stop_only
  check (ceiling is null or ceiling=0);

-- Only new signups start at zero. Preserve previous balances and quotes.
alter table customers alter column media_allowance set default 0;
alter table generation_quotes add column admin_exempt boolean not null default false;
