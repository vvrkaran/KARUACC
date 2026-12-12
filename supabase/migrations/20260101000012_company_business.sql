-- =====================================================================
-- Migration 012: what does a company do? (gives loans / maintains accounts only)
-- Run AFTER 011. Safe to run more than once.
--   LOANS    = gives loans: loans, collections, parties, and the week start day for collections, plus accounts
--   ACCOUNTS = maintains accounts only: vouchers, journals and reports (no loans, collections or parties)
--   * Common companies always give loans (they share loans with their branches).
--   * A branch follows its common company.
--   * Also: the administrator can set, per company, which users may work in it.
-- =====================================================================

alter table companies add column if not exists business text not null default 'LOANS';
alter table companies drop constraint if exists companies_business_chk;
alter table companies add constraint companies_business_chk check (business in ('LOANS','ACCOUNTS'));

create or replace function companies_validate() returns trigger
language plpgsql as $$
declare ptype text; pbus text;
begin
  if new.company_type <> 'BRANCH' then
    if new.parent_id is not null then
      raise exception 'Only a branch company has a parent company';
    end if;
    if tg_op = 'UPDATE' and new.company_type <> 'COMMON' and exists (select 1 from companies where parent_id = new.id) then
      raise exception 'This company has branches, so it must stay a Common company';
    end if;
    if new.company_type = 'COMMON' then new.business := 'LOANS'; end if;   -- a common company shares loans
  else
    if new.parent_id is null then
      raise exception 'A branch company must have a parent (common) company';
    end if;
    if new.parent_id = new.id then raise exception 'A company cannot be its own parent'; end if;
    select company_type, business into ptype, pbus from companies where id = new.parent_id;
    if ptype is distinct from 'COMMON' then
      raise exception 'The parent of a branch must be a Common company';
    end if;
    if tg_op = 'UPDATE' and exists (select 1 from companies where parent_id = new.id) then
      raise exception 'This company has branches, so it cannot become a branch itself';
    end if;
    new.business := coalesce(pbus, 'LOANS');                               -- a branch follows its common company
  end if;
  if new.transfer_company_id = new.id then raise exception 'Transfer company cannot be the company itself'; end if;
  if tg_op = 'UPDATE' and old.active and not new.active and
     exists (select 1 from companies where parent_id = new.id and active) then
    raise exception 'Make the branches of this company inactive first';
  end if;
  if tg_op = 'UPDATE' and old.business = 'LOANS' and new.business = 'ACCOUNTS'
     and exists (select 1 from parties where company_id = new.id and active) then
    raise exception 'This company still has parties. Deactivate them before changing it to accounts only.';
  end if;
  return new;
end $$;

-- loans and collections are for loan-giving companies that are not branches
create or replace function assert_company_feature(p_company uuid, p_feature text) returns void
language plpgsql stable security definer set search_path = public as $$
declare t text; nm text; b text;
begin
  select company_type, name, business into t, nm, b from companies where id = p_company and active;
  if t is null then raise exception 'Select an active company first'; end if;
  if p_feature in ('loan','collection') then
    if t = 'BRANCH' then
      raise exception 'Branch company "%" can raise vouchers and see reports only - no loans or collections', nm;
    end if;
    if b = 'ACCOUNTS' then
      raise exception 'Company "%" maintains accounts only - no loans or collections', nm;
    end if;
  end if;
end $$;
grant execute on function assert_company_feature(uuid,text) to authenticated;

create or replace function parties_validate() returns trigger
language plpgsql as $$
declare t text; b text; nm text;
begin
  select company_type, business, name into t, b, nm from companies where id = new.company_id;
  if t = 'BRANCH' then raise exception 'A branch company has no loans, so it has no parties'; end if;
  if b = 'ACCOUNTS' then raise exception 'Company "%" maintains accounts only, so it has no parties', nm; end if;
  return new;
end $$;

-- ---------- which users may work in a company (the administrator sets it from the company side) ----------
create or replace function set_company_users(p_company uuid, p_users uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can do this' using errcode = '42501'; end if;
  if not exists (select 1 from companies where id = p_company) then raise exception 'Company not found'; end if;
  delete from user_companies where company_id = p_company;
  insert into user_companies (user_id, company_id)
    select u.user_id, p_company from app_users u
     where u.user_id = any(coalesce(p_users,'{}'::uuid[])) and u.role <> 'admin';
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function set_company_users(uuid, uuid[]) to authenticated;
