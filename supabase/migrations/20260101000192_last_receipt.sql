-- LAST RECEIPT PER LOAN (owner, 31/12/2026, Loan status: "Add -> last receipt Amount (Date) column"): for each loan the
-- date of its last receipt up to the as-on date and the amount received that day (all receipts of that day added up),
-- from the same receipts as Loan status (loan_rpt_colls: a branch reads its share). Read only: nothing in the data changes.
create or replace function rpt_loan_last_receipt(p_company uuid, p_ason date)
returns table(loan_id uuid, last_date date, last_amount numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check (as rpt_loan_status)
  return query
  with c as (select x.loan_id, x.coll_date, x.amount from loan_rpt_colls(p_company, p_ason) x),
  m as (select c.loan_id, max(c.coll_date) d from c group by c.loan_id)
  select m.loan_id, m.d, sum(c.amount)::numeric
    from m join c on c.loan_id = m.loan_id and c.coll_date = m.d
   group by m.loan_id, m.d;
end $$;
revoke all on function rpt_loan_last_receipt(uuid, date) from public, anon;
grant execute on function rpt_loan_last_receipt(uuid, date) to authenticated;
