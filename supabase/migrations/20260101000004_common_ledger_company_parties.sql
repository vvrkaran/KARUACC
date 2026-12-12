-- =====================================================================
-- Migration 004:
--   * Ledger master is COMMON for all companies (one chart of accounts)
--   * Party master is COMPANY-SPECIFIC
--   * Company types: INDIVIDUAL, COMMON (has branches), BRANCH (vouchers + reports only)
-- Run AFTER 003. Safe to run more than once.
-- =====================================================================

-- ---------- 1. Rules that must not look at ledger.company_id any more ----------
create or replace function company_heads_validate() returns trigger
language plpgsql as $$
declare la boolean; t text;
begin
  select active into la from ledger_accounts where id = new.ledger_id;
  if la is null or not la then raise exception 'The account is inactive or does not exist'; end if;
  select company_type into t from companies where id = new.company_id;
  if t = 'BRANCH' and new.head_key <> 'cash' then
    raise exception 'A branch company only needs the Cash account head';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- ---------- 2. Company types ----------
create or replace function companies_validate() returns trigger
language plpgsql as $$
declare ptype text;
begin
  if new.company_type <> 'BRANCH' then
    if new.parent_id is not null then
      raise exception 'Only a branch company has a parent company';
    end if;
    if tg_op = 'UPDATE' and new.company_type <> 'COMMON' and exists (select 1 from companies where parent_id = new.id) then
      raise exception 'This company has branches, so it must stay a Common company';
    end if;
  else
    if new.parent_id is null then
      raise exception 'A branch company must have a parent (common) company';
    end if;
    if new.parent_id = new.id then raise exception 'A company cannot be its own parent'; end if;
    select company_type into ptype from companies where id = new.parent_id;
    if ptype is distinct from 'COMMON' then
      raise exception 'The parent of a branch must be a Common company';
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

alter table companies drop constraint if exists companies_type_chk;
-- old MAIN with branches -> COMMON, old MAIN without branches -> INDIVIDUAL
update companies c set company_type = case
    when exists (select 1 from companies b where b.parent_id = c.id) then 'COMMON' else 'INDIVIDUAL' end
  where c.company_type = 'MAIN';
alter table companies alter column company_type set default 'INDIVIDUAL';
alter table companies add constraint companies_type_chk check (company_type in ('INDIVIDUAL','COMMON','BRANCH'));

-- ---------- 3. Ledger master becomes common ----------
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema='public' and table_name='ledger_accounts' and column_name='company_id') then
    create temp table _keep on commit drop as
      select distinct on (lower(name)) id as keep_id, lower(name) as n
      from ledger_accounts order by lower(name), created_at, id;
    update postings p set ledger_id = k.keep_id
      from ledger_accounts l join _keep k on lower(l.name) = k.n
      where p.ledger_id = l.id and l.id <> k.keep_id;
    update company_heads h set ledger_id = k.keep_id
      from ledger_accounts l join _keep k on lower(l.name) = k.n
      where h.ledger_id = l.id and l.id <> k.keep_id;
    delete from ledger_accounts l using _keep k where lower(l.name) = k.n and l.id <> k.keep_id;
    alter table ledger_accounts drop constraint if exists ledger_accounts_company_id_name_key;
    alter table ledger_accounts drop column company_id;
  end if;
end $$;
create unique index if not exists ledger_accounts_lname_uq on ledger_accounts (lower(name));

-- ---------- 4. Party master becomes company-specific ----------
alter table parties add column if not exists company_id uuid references companies(id);
do $$
declare c uuid;
begin
  if exists (select 1 from parties where company_id is null) then
    select id into c from companies where company_type <> 'BRANCH' order by order_no, created_at limit 1;
    if c is null then raise exception 'Create a company first, then run this migration again'; end if;
    update parties set company_id = c where company_id is null;   -- review these in the app afterwards
  end if;
end $$;
alter table parties alter column company_id set not null;
alter table parties drop constraint if exists parties_code_key;
create unique index if not exists parties_company_code_uq on parties (company_id, code);
create index if not exists parties_company_idx on parties (company_id, lower(name));

create or replace function parties_validate() returns trigger
language plpgsql as $$
declare t text;
begin
  select company_type into t from companies where id = new.company_id;
  if t = 'BRANCH' then raise exception 'A branch company has no loans, so it has no parties'; end if;
  return new;
end $$;
drop trigger if exists parties_validate_trg on parties;
create trigger parties_validate_trg before insert or update of company_id on parties
  for each row execute function parties_validate();

-- ---------- 5. Posting engine v3 ----------
-- Each line: {"ledger_id": "...", "amount": 100, "narration": "...", "company_id": "..."(optional)}
-- company_id defaults to the company you are working in. Every company's lines must balance.
create or replace function repost_source(
  p_work_company uuid, p_source_type text, p_source_id text, p_date date, p_lines jsonb
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record; l jsonb; v_company uuid; v_type text; v_name text; n integer := 0; bad record; wc record; v_ledger_ok boolean;
begin
  if not has_role(array['admin','manager','agent']) then
    raise exception 'You are not allowed to post entries' using errcode = '42501';
  end if;

  perform assert_company_feature(p_work_company,
          case when p_source_type in ('loan','collection') then p_source_type else 'voucher' end);

  for r in select distinct company_id, post_date from postings
           where source_type = p_source_type and source_id = p_source_id loop
    perform assert_not_locked(r.company_id, r.post_date);
  end loop;

  create temp table if not exists _new_lines (company_id uuid, ledger_id uuid, amount numeric(14,2), narration text) on commit drop;
  truncate _new_lines;
  for l in select * from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
    select active into v_ledger_ok from ledger_accounts where id = (l->>'ledger_id')::uuid;
    if v_ledger_ok is null or not v_ledger_ok then
      raise exception 'Ledger account % not found or inactive', l->>'ledger_id';
    end if;
    if (l->>'amount')::numeric = 0 then continue; end if;
    v_company := coalesce((l->>'company_id')::uuid, p_work_company);
    select company_type, name into v_type, v_name from companies where id = v_company and active;
    if v_type is null then raise exception 'Company not found or inactive'; end if;
    if p_source_type = 'voucher' and v_company <> p_work_company then
      raise exception 'A voucher can only post to the company it is raised in';
    end if;
    if p_source_type in ('loan','collection') and v_type = 'BRANCH' then
      raise exception 'Branch company "%" cannot take loan or collection postings', v_name;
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

-- the 'loan'/'collection' guard text in assert_company_feature stays the same (branch = vouchers and reports only)
