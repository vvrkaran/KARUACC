-- WEEK DUES, DAY SPLIT (owner, 29/12/2026: "Boxes and Day split"): READ ONLY, a new report function; no table, column, row
-- or setting is changed. One row per due dated p_from .. p_to (loans not written off by p_to, given on or before p_to,
-- the same loans and dues as rpt_week_days / rpt_week_dues), so a day's list on Loan health > Week dues shows each loan
-- with exactly that day's due and the list's Due total equals the day row.
-- A branch sees its share (loan_rpt_loans / loan_rpt_dues).
create or replace function rpt_week_due_lines(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, amount numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 31 then raise exception 'Choose at most a month'; end if;
  return query
  with ok as (select r.id from loan_rpt_loans(p_company) r join loans l on l.id = r.id
               where l.loan_date <= p_to and not exists (select 1 from loan_writeoffs w where w.loan_id = l.id and w.wo_date <= p_to))
  select d.loan_id, d.due_no::integer, d.due_date, d.amount::numeric
    from loan_rpt_dues(p_company, null) d join ok on ok.id = d.loan_id
   where d.due_date between p_from and p_to
   order by d.due_date, d.loan_id, d.due_no;
end $$;
revoke all on function rpt_week_due_lines(uuid, date, date) from public, anon;
grant execute on function rpt_week_due_lines(uuid, date, date) to authenticated;
