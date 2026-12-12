-- =====================================================================
-- Migration 002: company structure (Main company + Branches),
-- financial year per company, account-head configuration,
-- and "what each company type may do".
-- Run AFTER 001. Safe to run more than once.
-- =====================================================================

-- ---------- 1. Company fields ----------------------------------------
alter table companies add column if not exists company_type text not null default 'MAIN';
alter table companies add column if not exists parent_id uuid references companies(id);
alter table companies add column if not exists begin_date date;
alter table companies add column if not exists end_date date;
alter table companies add column if not exists show_flag boolean not null default true;
alter table companies add column if not exists transfer_company_id uuid references companies(id);
alter table companies add column if not exists order_no integer not null default 1;
alter table companies add column if not exists week_start_day text not null default 'Monday';

-- rows created by 001 have no dates: give them the current Indian financial year
update companies set begin_date = date '2026-04-01' where begin_date is null;
update companies set end_date   = date '2027-03-31' where end_date is null;
alter table companies alter column begin_date set not null;
alter table companies alter column end_date set not null;

alter table companies drop column if exists is_common;   -- replaced by company_type

alter table companies drop constraint if exists companies_type_chk;
alter table companies add constraint companies_type_chk check (company_type in ('MAIN','BRANCH','INDIVIDUAL','COMMON'));   -- 004 narrows it to the final three
alter table companies drop constraint if exists companies_weekday_chk;
alter table companies add constraint companies_weekday_chk
  check (week_start_day in ('Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'));
alter table companies drop constraint if exists companies_dates_chk;
alter table companies add constraint companies_dates_chk check (end_date > begin_date);

-- ---------- 2. Company rules ------------------------------------------
create or replace function companies_validate() returns trigger
language plpgsql as $$
declare ptype text;
begin
  if new.company_type = 'MAIN' then
    if new.parent_id is not null then
      raise exception 'A main company cannot have a parent company';
    end if;
  else
    if new.parent_id is null then
      raise exception 'A branch company must have a parent (main) company';
    end if;
    if new.parent_id = new.id then raise exception 'A company cannot be its own parent'; end if;
    select company_type into ptype from companies where id = new.parent_id;
    if ptype is distinct from 'MAIN' then
      raise exception 'The parent of a branch must be a main company';
    end if;
    if tg_op = 'UPDATE' and exists (select 1 from companies where parent_id = new.id) then
      raise exception 'This company has branches, so it cannot become a branch itself';
    end if;
  end if;
  if new.transfer_company_id = new.id then raise exception 'Transfer company cannot be the company itself'; end if;
  if tg_op = 'UPDATE' and old.active and not new.active and
     exists (select 1 from companies where parent_id = new.id and active) then
    raise exception 'Make the branches of this company inactive first';
  end if;
  return new;
end $$;
drop trigger if exists companies_validate_trg on companies;
create trigger companies_validate_trg before insert or update on companies
  for each row execute function companies_validate();

-- What may each company type do? Branches: vouchers and reports only.
create or replace function assert_company_feature(p_company uuid, p_feature text) returns void
language plpgsql stable security definer set search_path = public as $$
declare t text; nm text;
begin
  select company_type, name into t, nm from companies where id = p_company and active;
  if t is null then raise exception 'Select an active company first'; end if;
  if t = 'BRANCH' and p_feature in ('loan','collection') then
    raise exception 'Branch company "%" can raise vouchers and see reports only - no loans or collections', nm;
  end if;
end $$;

-- ---------- 3. Account heads (the old hard-coded heads) ----------------
-- Each company says which ledger account plays each fixed role.
create table if not exists company_heads (
  company_id uuid not null references companies(id),
  head_key   text not null check (head_key in
    ('cash','loan','interest','documents','collections','mediator_commission','pending_loans','loan_writeoff')),
  ledger_id  uuid not null references ledger_accounts(id),
  updated_at timestamptz not null default now(),
  primary key (company_id, head_key)
);

create or replace function company_heads_validate() returns trigger
language plpgsql as $$
declare lc uuid; t text;
begin
  select company_id into lc from ledger_accounts where id = new.ledger_id;
  if lc is distinct from new.company_id then
    raise exception 'The account must belong to the same company';
  end if;
  select company_type into t from companies where id = new.company_id;
  if t = 'BRANCH' and new.head_key <> 'cash' then
    raise exception 'A branch company only needs the Cash account head';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists company_heads_validate_trg on company_heads;
create trigger company_heads_validate_trg before insert or update on company_heads
  for each row execute function company_heads_validate();

alter table company_heads enable row level security;
drop policy if exists ch_read on company_heads;
create policy ch_read on company_heads for select using (has_role(array['admin','manager','agent','viewer']));
drop policy if exists ch_ins on company_heads;
create policy ch_ins on company_heads for insert with check (has_role(array['admin','manager']));
drop policy if exists ch_upd on company_heads;
create policy ch_upd on company_heads for update using (has_role(array['admin','manager'])) with check (has_role(array['admin','manager']));
drop policy if exists ch_del on company_heads;
create policy ch_del on company_heads for delete using (has_role(array['admin','manager']));
grant select, insert, update, delete on company_heads to authenticated;

create or replace function head_ledger(p_company uuid, p_key text) returns uuid
language sql stable security definer set search_path = public as $$
  select ledger_id from company_heads where company_id = p_company and head_key = p_key
$$;
grant execute on function head_ledger(uuid,text) to authenticated;
grant execute on function assert_company_feature(uuid,text) to authenticated;

-- ---------- 4. Posting engine v2: needs the company you are working in --
drop function if exists repost_source(text,text,date,jsonb);
create or replace function repost_source(
  p_work_company uuid, p_source_type text, p_source_id text, p_date date, p_lines jsonb
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record; l jsonb; v_company uuid; n integer := 0; bad record; wc record;
begin
  if not has_role(array['admin','manager','agent']) then
    raise exception 'You are not allowed to post entries' using errcode = '42501';
  end if;

  -- 1. what is this company allowed to do?
  perform assert_company_feature(p_work_company,
          case when p_source_type in ('loan','collection') then p_source_type else 'voucher' end);

  -- 2. old postings of this source must not be in a locked period
  for r in select distinct company_id, post_date from postings
           where source_type = p_source_type and source_id = p_source_id loop
    perform assert_not_locked(r.company_id, r.post_date);
  end loop;

  -- 3. collect and check the new lines
  create temp table if not exists _new_lines (company_id uuid, ledger_id uuid, amount numeric(14,2), narration text) on commit drop;
  truncate _new_lines;
  for l in select * from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
    select company_id into v_company from ledger_accounts where id = (l->>'ledger_id')::uuid and active;
    if v_company is null then
      raise exception 'Ledger account % not found or inactive', l->>'ledger_id';
    end if;
    if (l->>'amount')::numeric = 0 then continue; end if;
    -- vouchers stay inside the company they are raised in
    if p_source_type = 'voucher' and v_company <> p_work_company then
      raise exception 'Voucher lines must use ledger accounts of the selected company';
    end if;
    insert into _new_lines values (v_company, (l->>'ledger_id')::uuid, (l->>'amount')::numeric, l->>'narration');
  end loop;

  for bad in select company_id, sum(amount) s from _new_lines group by company_id having sum(amount) <> 0 loop
    raise exception 'Entries do not balance (difference %). Debits must equal credits.', bad.s;
  end loop;

  for r in select distinct company_id from _new_lines loop
    perform assert_not_locked(r.company_id, p_date);
    select name, begin_date, end_date into wc from companies where id = r.company_id;
    if p_date < wc.begin_date or p_date > wc.end_date then
      raise exception 'Date % is outside the financial year of % (% to %)', p_date, wc.name, wc.begin_date, wc.end_date;
    end if;
  end loop;

  delete from postings where source_type = p_source_type and source_id = p_source_id;
  insert into postings (company_id, ledger_id, post_date, amount, source_type, source_id, narration, created_by)
    select company_id, ledger_id, p_date, amount, p_source_type, p_source_id, narration, auth.uid() from _new_lines;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function repost_source(uuid,text,text,date,jsonb) to authenticated;
