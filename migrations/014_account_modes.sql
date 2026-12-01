alter table customers
  add column if not exists account_type text not null default 'company';

alter table customers
  drop constraint if exists customers_account_type_chk;

alter table customers
  add constraint customers_account_type_chk
  check (account_type in ('individual', 'company'));

alter table businesses
  add column if not exists personal_workspace boolean not null default false;

create unique index if not exists businesses_one_personal_workspace_idx
  on businesses (customer_id)
  where personal_workspace;
