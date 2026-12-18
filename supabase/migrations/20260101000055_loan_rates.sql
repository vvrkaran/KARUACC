-- 055: (owner) Loan reports > Loan status shows "Rate given" and "Rate now" for every loan (as Loan detail does).
-- rpt_loan_flows gives each loan's dues (date, amount, paid by the as-on date, oldest first) and its collections up to the
-- as-on date; the app works out the effective interest (web/rate.js effPM) the same way as on Loan detail.
-- Read only; same access check as rpt_loan_status. Safe to re-run.
create or replace function rpt_loan_flows(p_company uuid, p_ason date)
returns table(loan_id uuid, dues jsonb, colls jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null then raise exception 'Enter the date'; end if;
  return query
  with a as (select * from loan_due_alloc(p_company, p_ason)),
  d as (select a.loan_id, jsonb_agg(jsonb_build_array(a.due_date, a.amount, a.paid) order by a.due_date) j from a group by a.loan_id),
  c as (select k.loan_id, jsonb_agg(jsonb_build_array(k.coll_date, k.amount) order by k.coll_date) j
          from collections k join loans l on l.id = k.loan_id
         where l.company_id = p_company and l.parent_id is null and k.coll_date <= p_ason group by k.loan_id)
  select d.loan_id, d.j, coalesce(c.j, '[]'::jsonb) from d left join c on c.loan_id = d.loan_id
   order by d.loan_id;
end $$;
revoke all on function rpt_loan_flows(uuid, date) from public;
grant execute on function rpt_loan_flows(uuid, date) to authenticated;
