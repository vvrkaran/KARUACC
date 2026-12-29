-- WEEK DUES BY DAY (owner, 29/12/2026, Loan health: "dont show Customer list (list should come from the card) - instead make
-- a summary list (datewise ...)"): READ ONLY, a new report function; no table, column, row or setting is changed.
-- One row per day p_from .. p_to (every day, also an empty one):
--   loans / due      the dues dated that day (loans not written off, given on or before p_to)
--   coll / coll_n    receipts that day of the loans with a due in the week (what rpt_week_dues counts as collected)
--   all_coll / all_n every receipt of the company that day
-- A branch sees its share (loan_rpt_loans / loan_rpt_dues / loan_rpt_colls).
create or replace function rpt_week_days(p_company uuid, p_from date, p_to date)
returns table(day date, loans integer, due numeric, coll numeric, coll_n integer, all_coll numeric, all_n integer)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 31 then raise exception 'Choose at most a month'; end if;
  return query
  with ok as (select r.id from loan_rpt_loans(p_company) r join loans l on l.id = r.id
               where l.loan_date <= p_to and not exists (select 1 from loan_writeoffs w where w.loan_id = l.id and w.wo_date <= p_to)),
  du as (select d.loan_id, d.due_date, d.amount from loan_rpt_dues(p_company, null) d join ok on ok.id = d.loan_id
          where d.due_date between p_from and p_to),
  wl as (select distinct du.loan_id from du),
  cl as (select c.loan_id, c.coll_date, c.amount, (wl.loan_id is not null) wk from loan_rpt_colls(p_company, p_to) c
           left join wl on wl.loan_id = c.loan_id where c.coll_date between p_from and p_to),
  dg as (select du.due_date d, count(distinct du.loan_id)::integer n, sum(du.amount) amt from du group by du.due_date),
  cg as (select cl.coll_date d, sum(cl.amount) filter (where cl.wk) wa, count(*) filter (where cl.wk and cl.amount <> 0) wn,
                sum(cl.amount) aa, count(*) filter (where cl.amount <> 0) an from cl group by cl.coll_date)
  select g::date, coalesce(dg.n, 0), coalesce(dg.amt, 0)::numeric, coalesce(cg.wa, 0)::numeric, coalesce(cg.wn, 0)::integer,
         coalesce(cg.aa, 0)::numeric, coalesce(cg.an, 0)::integer
    from generate_series(p_from, p_to, interval '1 day') g
    left join dg on dg.d = g::date left join cg on cg.d = g::date
   order by 1;
end $$;
revoke all on function rpt_week_days(uuid, date, date) from public, anon;
grant execute on function rpt_week_days(uuid, date, date) to authenticated;
