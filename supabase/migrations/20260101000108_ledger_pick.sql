-- A/C HEAD PICK FIGURES (owner: "A/C heads selection also like the same: A/C Head (number of entries) with Closing Balance
-- as on date (Cash book - its date, Reports Ledger - the To date, else today)"): per account of the company, the number of
-- entries (postings) from the start of the financial year up to the date, opening balances not counted, and the closing
-- balance on that date the way the reports work it out (rpt_balances: Income / Expense from the year start, the rest
-- cumulative). A date outside every financial year gives no rows (the pop-up then shows no figures). Read only.
create or replace function rpt_ledger_pick(p_company uuid, p_ason date)
returns table(ledger_id uuid, entries integer, closing numeric)
language plpgsql stable security definer set search_path = public as $$
declare ys date;
begin
  perform 1 from report_companies(p_company, false);     -- access check
  select start_date into ys from financial_years where company_id = p_company and p_ason between start_date and end_date;
  if ys is null then return; end if;
  return query
  with n as (
    select po.ledger_id lid, count(*)::integer cnt
      from report_postings(p_company, false) po
     where po.post_date between ys and p_ason and po.source_type not in ('opening', 'opening_adj')
     group by po.ledger_id)
  select b.ledger_id, coalesce(n.cnt, 0), b.closing
    from rpt_balances(p_company, ys, p_ason, false) b
    left join n on n.lid = b.ledger_id;
end $$;
revoke all on function rpt_ledger_pick(uuid, date) from public;
grant execute on function rpt_ledger_pick(uuid, date) to authenticated;
