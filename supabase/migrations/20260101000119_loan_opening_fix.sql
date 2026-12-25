-- 119: MAKE THE LOAN A/C OPENING EQUAL TO THE CUSTOMERS' BALANCES (owner: "Reliable source is Customers loan balances",
-- then "Build opening fix"; Reports > Common > Loan A/C check). For one company and one financial year:
--   target  = the customers' loan balances the day before the year starts (rpt_loan_status; a branch: its share)
--   change  = target - the Loan A/C's opening balance of that year (opening_info)
-- The Loan A/C's opening is set to the target (set_opening_line: the first year stores the figure, a later year the
-- difference from the carried balance, 'opening_adj'). With a balancing account (p_balance) the same change goes the
-- other way into that account's opening, so the year's opening stays in balance; without one the change shows as
-- "Difference in opening balances". Loans and collections are not touched. Administrator only; one transaction; written
-- to the Activity log. Safe to re-run.
create or replace function fix_loan_opening(p_company uuid, p_year uuid, p_balance uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare y financial_years; loan uuid; info jsonb; cur numeric; bcur numeric := 0; cust numeric; tgt numeric; chg numeric;
begin
  if not has_role(array['admin']) then
    raise exception 'Only the administrator can correct the Loan A/C opening' using errcode = '42501';
  end if;
  y := opening_year_row(p_company, p_year);
  loan := (get_heads(array['loan'])->>'loan')::uuid;
  if loan is null then raise exception 'No Loan account is set (Settings > Posting Accounts Assignment)'; end if;
  if p_balance is not null then
    if p_balance = loan then raise exception 'The balancing account cannot be the Loan account itself'; end if;
    if not exists (select 1 from ledger_accounts where id = p_balance and active and workspace_id = current_ws()) then
      raise exception 'Balancing account not found';
    end if;
  end if;
  info := opening_info(p_company, p_year);
  select coalesce(sum((r->>'opening')::numeric), 0) into cur
    from jsonb_array_elements(coalesce(info->'rows', '[]'::jsonb)) r where (r->>'ledger_id')::uuid = loan;
  select coalesce(sum(s.balance), 0) into cust from rpt_loan_status(p_company, y.start_date - 1) s;
  -- the Loan A/C is an asset (Dr, plus); one kept on the Cr side stays on that side
  tgt := round(case when cur < 0 then -cust else cust end, 2);
  chg := round(tgt - cur, 2);
  if chg = 0 then
    return jsonb_build_object('change', 0, 'opening', cur, 'customers', cust);
  end if;
  perform set_opening_line(p_company, p_year, loan, tgt);
  if p_balance is not null then
    select coalesce(sum((r->>'opening')::numeric), 0) into bcur
      from jsonb_array_elements(coalesce(info->'rows', '[]'::jsonb)) r where (r->>'ledger_id')::uuid = p_balance;
    perform set_opening_line(p_company, p_year, p_balance, round(bcur - chg, 2));
  end if;
  insert into activity_log (workspace_id, company_id, user_id, kind, area, title, detail)
  values (current_ws(), p_company, auth.uid(), 'edit', 'Opening balances', 'Loan A/C opening set to the customers'' balances',
          jsonb_build_object('year', y.label, 'old', cur, 'new', tgt, 'change', chg,
                             'balanced_in', (select name from ledger_accounts where id = p_balance),
                             'balance_old', case when p_balance is null then null else bcur end,
                             'balance_new', case when p_balance is null then null else round(bcur - chg, 2) end));
  return jsonb_build_object('change', chg, 'opening', cur, 'customers', cust, 'new', tgt);
end $$;
revoke all on function fix_loan_opening(uuid, uuid, uuid) from public;
grant execute on function fix_loan_opening(uuid, uuid, uuid) to authenticated;
notify pgrst, 'reload schema';
