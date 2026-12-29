-- WEEK DUES (owner, 29/12/2026, on the Loan health screen: "Add a Card here to show this week or next week (can be set) -
-- Dues list (exact by date order (with Past dues pending if any) and collected amount within that week (not necessarily
-- adjusted with current due - put mark). It is an important status like Due total / Collected against that loans").
-- READ ONLY: a new report function; no table, column, row or setting is changed.
-- One row per loan that has a due dated in the week (p_from .. p_to), not written off, given on or before p_to:
--   first_due / due_from / due_to / wk_n / wk_amt  the dues dated in the week
--   past       dues dated before the week still unpaid at the week start (receipts pay the oldest due first)
--   ahead      paid before the week beyond the older dues (it already covers this week's dues, at most wk_amt)
--   coll_wk    receipts dated in the week (whatever due the books put them on), coll_n, coll_last
--   balance    loan amount less every receipt up to p_to
-- A branch sees its share (loan_rpt_loans / loan_rpt_dues / loan_rpt_colls, as every loan report).
create or replace function rpt_week_dues(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, customer text, phone text, line_name text, loan_date date, loan_amount numeric, frequency text,
              every_days integer, n_dues integer, first_due date, due_from integer, due_to integer, wk_n integer, wk_amt numeric,
              past numeric, ahead numeric, coll_wk numeric, coll_n integer, coll_last date, balance numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 31 then raise exception 'Choose at most a month'; end if;
  return query
  with du as materialized (select d.loan_id, d.due_no, d.due_date, d.amount from loan_rpt_dues(p_company, null) d),
  wk as (select du.loan_id, min(du.due_date) d1, min(du.due_no) n1, max(du.due_no) n2, count(*)::integer n, sum(du.amount) amt
           from du where du.due_date between p_from and p_to group by du.loan_id),
  bf as (select du.loan_id, sum(du.amount) amt from du where du.due_date < p_from and du.loan_id in (select wk.loan_id from wk) group by du.loan_id),
  cl as (select c.loan_id,
                coalesce(sum(c.amount) filter (where c.coll_date < p_from), 0) before,
                coalesce(sum(c.amount) filter (where c.coll_date between p_from and p_to), 0) inwk,
                count(*) filter (where c.coll_date between p_from and p_to and c.amount <> 0)::integer n,
                max(c.coll_date) filter (where c.coll_date between p_from and p_to) last,
                sum(c.amount) tot
           from loan_rpt_colls(p_company, p_to) c where c.loan_id in (select wk.loan_id from wk) group by c.loan_id),
  wo as (select w.loan_id from loan_writeoffs w where w.wo_date <= p_to)
  select l.id, p.name::text, nullif(p.phone, '')::text, ln.name::text, l.loan_date, r.loan_amount, l.frequency::text, l.every_days, l.n_dues,
         wk.d1, wk.n1, wk.n2, wk.n, wk.amt::numeric,
         greatest(0, coalesce(bf.amt, 0) - coalesce(cl.before, 0))::numeric,
         least(wk.amt, greatest(0, coalesce(cl.before, 0) - coalesce(bf.amt, 0)))::numeric,
         coalesce(cl.inwk, 0)::numeric, coalesce(cl.n, 0), cl.last,
         (r.loan_amount - coalesce(cl.tot, 0))::numeric
    from wk join loan_rpt_loans(p_company) r on r.id = wk.loan_id join loans l on l.id = wk.loan_id
    join parties p on p.id = l.party_id left join lines ln on ln.id = p.line_id
    left join bf on bf.loan_id = wk.loan_id left join cl on cl.loan_id = wk.loan_id
   where l.loan_date <= p_to and l.id not in (select wo.loan_id from wo)
   order by wk.d1, p.name, l.loan_date;
end $$;
revoke all on function rpt_week_dues(uuid, date, date) from public, anon;
grant execute on function rpt_week_dues(uuid, date, date) to authenticated;
