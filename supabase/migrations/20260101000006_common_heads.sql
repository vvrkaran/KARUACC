-- =====================================================================
-- Migration 006: Account heads are COMMON for all companies (one-time setup).
-- Run AFTER 005. Safe to run more than once.
-- Heads: cash, loan, interest, documents, collections, mediator_commission, pending_loans, loan_writeoff
-- =====================================================================

create table if not exists account_heads (
  head_key   text primary key check (head_key in
    ('cash','loan','interest','documents','collections','mediator_commission','pending_loans','loan_writeoff')),
  ledger_id  uuid not null references ledger_accounts(id),
  updated_at timestamptz not null default now()
);

-- carry over what was set per company (if the companies disagree, the Common company wins, then display order)
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema='public' and table_name='company_heads') then
    insert into account_heads (head_key, ledger_id)
    select distinct on (h.head_key) h.head_key, h.ledger_id
    from company_heads h join companies c on c.id = h.company_id
    order by h.head_key, (c.company_type = 'COMMON') desc, c.order_no, c.created_at
    on conflict (head_key) do nothing;
    drop table company_heads cascade;
  end if;
end $$;

-- checks
create or replace function account_heads_validate() returns trigger
language plpgsql as $$
declare la boolean;
begin
  select active into la from ledger_accounts where id = new.ledger_id;
  if la is null or not la then raise exception 'The account is inactive or does not exist'; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists account_heads_validate_trg on account_heads;
create trigger account_heads_validate_trg before insert or update on account_heads
  for each row execute function account_heads_validate();

create or replace function head_label(k text) returns text language sql immutable as $$
  select case k when 'cash' then 'Cash account' when 'loan' then 'Loan account' when 'interest' then 'Interest account'
    when 'documents' then 'Document charges' when 'collections' then 'Collections account'
    when 'mediator_commission' then 'Mediator commission' when 'pending_loans' then 'Pending loans A/c'
    when 'loan_writeoff' then 'Loan write-off' else k end
$$;

-- a standard account cannot be made inactive while it is used as a head
create or replace function ledger_protect_heads() returns trigger
language plpgsql as $$
declare hk text;
begin
  if old.active and not new.active then
    select head_key into hk from account_heads where ledger_id = old.id limit 1;
    if hk is not null then
      raise exception 'This account is used as a standard head (%). Choose another account for that head first.', head_label(hk);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ledger_protect_heads_trg on ledger_accounts;
create trigger ledger_protect_heads_trg before update on ledger_accounts
  for each row execute function ledger_protect_heads();

-- access rules
alter table account_heads enable row level security;
drop policy if exists ah_read on account_heads;
create policy ah_read on account_heads for select using (has_role(array['admin','manager','agent','viewer']));
drop policy if exists ah_ins on account_heads;
create policy ah_ins on account_heads for insert with check (has_role(array['admin','manager']));
drop policy if exists ah_upd on account_heads;
create policy ah_upd on account_heads for update using (has_role(array['admin','manager'])) with check (has_role(array['admin','manager']));
drop policy if exists ah_del on account_heads;
create policy ah_del on account_heads for delete using (has_role(array['admin','manager']));
grant select, insert, update, delete on account_heads to authenticated;

-- the save functions ask for the heads they need; a clear message if one is missing.
-- (same list of heads for every company, branches included)
drop function if exists get_heads(uuid,text[]);
drop function if exists head_ledger(uuid,text);
create or replace function get_heads(p_keys text[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare k text; out jsonb := '{}'; lid uuid; missing text[] := '{}';
begin
  for k in select unnest(p_keys) loop
    select ledger_id into lid from account_heads where head_key = k;
    if lid is null then missing := missing || head_label(k);
    else out := out || jsonb_build_object(k, lid); end if;
  end loop;
  if array_length(missing,1) > 0 then
    raise exception 'Account heads not set: %. Set them once in Account heads.', array_to_string(missing, ', ');
  end if;
  return out;
end $$;
create or replace function head_ledger(p_key text) returns uuid
language sql stable security definer set search_path = public as $$
  select ledger_id from account_heads where head_key = p_key
$$;
grant execute on function get_heads(text[]) to authenticated;
grant execute on function head_ledger(text) to authenticated;
grant execute on function head_label(text) to authenticated;
