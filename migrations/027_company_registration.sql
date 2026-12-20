-- Existing customers retain their type and do not need to re-register.
alter table customers drop constraint if exists customers_language_chk;
alter table customers add constraint customers_language_chk check (preferred_language in ('en','ar','zh','es','fr','ur'));
alter table businesses drop constraint if exists businesses_language_chk;
alter table businesses add constraint businesses_language_chk check (preferred_language in ('en','ar','zh','es','fr','ur'));

-- Never expose a license through the creative, catalog or public media APIs.
create table if not exists company_registrations (
  customer_id uuid primary key references customers(id) on delete cascade,
  sealed_details text not null,
  submitted_at timestamptz not null default now()
);
