-- 052: LOANS CAN BE EDITED, imported ones too (owner):
--  * a loan dated in the CURRENT financial year (the year of today, else the latest year) posts as always; an IMPORTED loan
--    (migration 049, nothing posted for it) is then posted IN FULL like a new loan. The owner removes its old imported cash
--    book lines (the screen says so), else the books count it twice.
--  * a loan dated BEFORE the current financial year is saved with NO accounts posting (the screen shows a red line):
--    the loan, its dues and branch shares change, the books stay as they are.
-- save_loan_edit(company, id, loan, version) does this around save_loan; repost_source skips a loan while app.loan_nopost
-- is on (only inside save_loan_edit's transaction). When an imported loan is removed (the loans import again), what the
-- app posted for it goes too (trigger loans_imported_postings). Safe to re-run.

create or replace function repost_source(
  p_work_company uuid, p_source_type text, p_source_id text, p_date date, p_lines jsonb
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record; l jsonb; v_company uuid; v_type text; v_name text; v_parent uuid; n integer := 0; bad record; v_ledger_ok boolean;
begin
  if not has_role(array['admin','manager','agent']) then
    raise exception 'You are not allowed to post entries' using errcode = '42501';
  end if;
  if not can_access_company(p_work_company) then
    raise exception 'You do not have access to this company' using errcode = '42501';
  end if;
  perform assert_company_feature(p_work_company,
          case when p_source_type in ('loan','collection') then p_source_type else 'voucher' end);

  -- (migration 052) a loan edited by save_loan_edit when it is dated before the current financial year: the loan
  -- and its dues change, the books do NOT (owner: "no a/c posting - old financial year"); what it posted before stays
  if p_source_type = 'loan' and coalesce(current_setting('app.loan_nopost', true), '') = 'on' then return 0; end if;

  -- what this source posted before must still be changeable (period lock + financial year status)
  for r in select distinct company_id, post_date from postings
           where source_type = p_source_type and source_id = p_source_id loop
    if p_source_type not in ('opening','opening_adj') then      -- opening balances may be corrected in any year (admin / manager only)
      perform assert_not_locked(r.company_id, r.post_date);
      perform assert_year_postable(r.company_id, r.post_date);
    end if;
  end loop;

  create temp table if not exists _new_lines (company_id uuid, ledger_id uuid, amount numeric(14,2), narration text, fy_id uuid) on commit drop;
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
    -- only loans and collections may post into the branches of the working company
    if p_source_type not in ('loan','collection') and v_company <> p_work_company then
      raise exception 'A % can only post to the company it is raised in', p_source_type;
    end if;
    if p_source_type in ('loan','collection') and v_company <> p_work_company and v_parent is distinct from p_work_company then
      raise exception '"%" is not the company you are working in or one of its branches, so it cannot take a % posting', v_name, p_source_type;
    end if;
    insert into _new_lines (company_id, ledger_id, amount, narration)
      values (v_company, (l->>'ledger_id')::uuid, (l->>'amount')::numeric, l->>'narration');
  end loop;

  -- opening balances (typed in, corrected, or carried forward) may be out of balance when the books themselves are;
  -- the reports show the difference on its own line. Every other entry must balance.
  if p_source_type not in ('opening','opening_adj') then
    for bad in select company_id, sum(amount) s from _new_lines group by company_id having sum(amount) <> 0 loop
      raise exception 'Entries do not balance (difference %). Debits must equal credits.', bad.s;
    end loop;
  end if;

  for r in select distinct company_id from _new_lines loop
    if p_source_type in ('opening','opening_adj') then
      update _new_lines set fy_id = (select y.id from financial_years y where y.company_id = r.company_id and p_date between y.start_date and y.end_date)
       where company_id = r.company_id;
      if exists (select 1 from _new_lines where company_id = r.company_id and fy_id is null) then
        raise exception 'No financial year covers %', to_char(p_date,'DD/MM/YYYY');
      end if;
    else
      perform assert_not_locked(r.company_id, p_date);
      update _new_lines set fy_id = assert_year_postable(r.company_id, p_date) where company_id = r.company_id;
    end if;
  end loop;

  delete from postings where source_type = p_source_type and source_id = p_source_id;
  insert into postings (company_id, ledger_id, post_date, amount, source_type, source_id, narration, created_by, fy_id)
    select company_id, ledger_id, p_date, amount, p_source_type, p_source_id, narration, auth.uid(), fy_id from _new_lines;
  get diagnostics n = row_count;
  return n;
end $$;

-- the start of the company's current financial year (the year of today, else the latest year); null = no year
create or replace function loan_current_year_start(p_company uuid) returns date
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select y.start_date from financial_years y where y.company_id = p_company and current_date between y.start_date and y.end_date),
    (select max(y.start_date) from financial_years y where y.company_id = p_company));
$$;
grant execute on function loan_current_year_start(uuid) to authenticated;

create or replace function save_loan_edit(p_company uuid, p_id uuid, p_loan jsonb, p_version integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st date; imp boolean; r jsonb; nopost boolean;
begin
  if p_id is null then return save_loan(p_company, null, p_loan, p_version); end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select imported into imp from loans where id = p_id and company_id = p_company and parent_id is null;
  if not found then raise exception 'Loan not found'; end if;
  st := loan_current_year_start(p_company);
  nopost := st is not null and (p_loan->>'loan_date')::date < st;
  if nopost then perform set_config('app.loan_nopost', 'on', true); end if;
  if imp then perform set_config('app.loan_import', 'on', true); end if;   -- lets an imported loan (and its branch share loans) change
  r := save_loan(p_company, p_id, p_loan, p_version);
  perform set_config('app.loan_nopost', '', true);
  perform set_config('app.loan_import', '', true);
  return r || jsonb_build_object('posted', not nopost);
end $$;
grant execute on function save_loan_edit(uuid, uuid, jsonb, integer) to authenticated;

-- removing an imported loan (the loans import again) also removes what the app posted for it after an edit
create or replace function loans_imported_postings() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.imported and old.parent_id is null then
    delete from postings where source_type = 'loan' and source_id = old.id::text;
  end if;
  return old;
end $$;
drop trigger if exists loans_imported_postings_trg on loans;
create trigger loans_imported_postings_trg before delete on loans for each row execute function loans_imported_postings();
