-- LOAN DUES RECONCILIATION (owner: "I need a screen Loan Dues reconciliation - custom filter like Live Loans with future
-- 3 months dues fall - list down all loans -> click it, open the Dues grid -> we can change dates, fill Desc, Pr.Name -> Save"):
-- 1. dues_recon_list(company, as on, to): the LIVE loans (not NPA) with unpaid dues falling in the period (as on + 1 .. to),
--    as rpt_loan_due_list gives them, plus how many of the loan's dues in the period have no Desc / no Pr.Name yet.
-- 2. save_loan_dues_info(company, loan, dues, version): changes ONLY the due dates, Desc and Pr.Name of a loan's dues
--    ([{due_no, due_date, descr, pr_name}]); the amounts, the loan, its branch shares and the accounts postings stay as they are
--    (no posting depends on a due date). Checks: admin / manager / agent, the loan of this company (not a branch share loan),
--    nobody else changed it (version), every due number exists, no due before the loan date or before the due above it
--    (the same date is allowed), Desc up to 100 / Pr.Name up to 60 letters. The old loan goes into loan_history; the loan's
--    version goes up (so the activity log records the change); first_due follows due 1 (the branch share loans too).

create or replace function dues_recon_list(p_company uuid, p_ason date, p_to date)
returns table(loan_id uuid, customer text, phone text, area text, line_name text, loan_date date, frequency text, every_days integer,
              n_dues integer, loan_amount numeric, dues integer, first_date date, last_date date, amount numeric, overdue numeric,
              balance numeric, no_desc integer, no_pr integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if p_to < p_ason then raise exception 'The To date is before the As on date'; end if;
  if p_to - p_ason > 190 then raise exception 'Choose at most about six months'; end if;
  return query
  select dl.loan_id, dl.customer, dl.phone, dl.area, dl.line_name, dl.loan_date, dl.frequency, dl.every_days, dl.n_dues, dl.loan_amount,
         dl.dues, dl.first_date, dl.last_date, dl.amount, dl.overdue, dl.balance,
         (select count(*) from loan_dues d where d.loan_id = dl.loan_id and d.due_date > p_ason and d.due_date <= p_to and d.descr is null)::int,
         (select count(*) from loan_dues d where d.loan_id = dl.loan_id and d.due_date > p_ason and d.due_date <= p_to and d.pr_name is null)::int
    from rpt_loan_due_list(p_company, p_ason, p_ason + 1, p_to) dl;
end $$;
revoke execute on function dues_recon_list(uuid, date, date) from public;
grant execute on function dues_recon_list(uuid, date, date) to authenticated;

create or replace function save_loan_dues_info(p_company uuid, p_loan uuid, p_dues jsonb, p_version integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare lo record; x jsonb; n int; d date; ds text; pr text; prev date; r record; newver int;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change loans' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select * into lo from loans where id = p_loan and company_id = p_company and parent_id is null for update;
  if lo.id is null then raise exception 'Loan not found'; end if;
  if lo.version <> coalesce(p_version, 0) then raise exception 'This loan was changed by someone else. Open it again and redo your change.'; end if;
  if jsonb_typeof(p_dues) is distinct from 'array' then raise exception 'No dues sent'; end if;

  insert into loan_history (loan_id, loan_no, company_id, action, before, changed_by) values (lo.id, lo.loan_no, p_company, 'EDIT', loan_json(lo.id), auth.uid());

  for x in select * from jsonb_array_elements(p_dues) loop
    n := (x->>'due_no')::int;
    d := (x->>'due_date')::date;
    ds := nullif(btrim(regexp_replace(coalesce(x->>'descr', ''), '\s+', ' ', 'g')), '');
    pr := nullif(btrim(regexp_replace(coalesce(x->>'pr_name', ''), '\s+', ' ', 'g')), '');
    if d is null then raise exception 'Due % has no date', n; end if;
    if length(ds) > 100 then raise exception 'Due %: Desc is longer than 100 letters', n; end if;
    if length(pr) > 60 then raise exception 'Due %: Pr.Name is longer than 60 letters', n; end if;
    update loan_dues set due_date = d, descr = ds, pr_name = pr where loan_id = lo.id and due_no = n;
    if not found then raise exception 'Due % is not on this loan', n; end if;
  end loop;

  prev := null;
  for r in select due_no, due_date from loan_dues where loan_id = lo.id order by due_no loop
    if r.due_date < lo.loan_date then raise exception 'Due % cannot be dated before the loan date', r.due_no; end if;
    if prev is not null and r.due_date < prev then raise exception 'Due % cannot be dated before due %', r.due_no, r.due_no - 1; end if;
    prev := r.due_date;
  end loop;

  select due_date into d from loan_dues where loan_id = lo.id and due_no = 1;
  -- an imported loan: loans_import_lock refuses a new version unless app.loan_import is on (as save_loan_edit does); only
  -- the dates / texts change here, its imported book lines are not touched
  if lo.imported then perform set_config('app.loan_import', 'on', true); end if;
  update loans set first_due = coalesce(d, first_due), version = version + 1, updated_by = auth.uid(), updated_at = now()
   where id = lo.id returning version into newver;
  update loans set first_due = coalesce(d, first_due) where parent_id = lo.id;
  perform set_config('app.loan_import', '', true);
  return jsonb_build_object('version', newver);
end $$;
revoke execute on function save_loan_dues_info(uuid, uuid, jsonb, integer) from public;
grant execute on function save_loan_dues_info(uuid, uuid, jsonb, integer) to authenticated;
