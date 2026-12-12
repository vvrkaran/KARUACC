-- =====================================================================
-- Migration 005: branches take their share of loans and collections.
--   * A BRANCH cannot start a loan/collection (it is vouchers + reports only),
--     but the Common company that saves a loan posts each branch's portion to that
--     branch's own ledgers, using that branch's own account heads.
--   * Loan/collection postings may go to the working company and to ITS OWN branches only.
--   * Branches need all account heads (not just Cash).
-- Run AFTER 004. Safe to run more than once.
-- =====================================================================

create or replace function company_heads_validate() returns trigger
language plpgsql as $$
declare la boolean;
begin
  select active into la from ledger_accounts where id = new.ledger_id;
  if la is null or not la then raise exception 'The account is inactive or does not exist'; end if;
  new.updated_at := now();
  return new;
end $$;

create or replace function repost_source(
  p_work_company uuid, p_source_type text, p_source_id text, p_date date, p_lines jsonb
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record; l jsonb; v_company uuid; v_type text; v_name text; v_parent uuid; n integer := 0; bad record; wc record; v_ledger_ok boolean;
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
    select company_type, name, parent_id into v_type, v_name, v_parent from companies where id = v_company and active;
    if v_type is null then raise exception 'Company not found or inactive'; end if;
    if p_source_type = 'voucher' and v_company <> p_work_company then
      raise exception 'A voucher can only post to the company it is raised in';
    end if;
    -- loan / collection: the working company and its own branches may receive postings
    if p_source_type in ('loan','collection') and v_company <> p_work_company and v_parent is distinct from p_work_company then
      raise exception '"%" is not the company you are working in or one of its branches, so it cannot take a % posting', v_name, p_source_type;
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
