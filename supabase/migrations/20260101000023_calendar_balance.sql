-- 023: Dashboard calendar, closing balance of one account at the end of each day of a period (e.g. Cash or a bank).
-- Same rules as rpt_balances: income / expense accounts count from the start of the financial year,
-- other accounts from the beginning (carried opening postings are not counted twice: report_postings).
-- Read only; access checked by report_companies. Safe to re-run.
create or replace function rpt_day_balances(p_company uuid, p_ledger uuid, p_from date, p_to date, p_branches boolean default false)
returns table(day date, closing numeric)
language plpgsql stable security definer set search_path = public as $$
declare ys date; pl boolean;
begin
  perform 1 from report_companies(p_company, p_branches);     -- access check
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 62 then raise exception 'Choose at most two months for the calendar'; end if;
  select la.nature in ('Income','Expense') into pl from ledger_accounts la where la.id = p_ledger;
  if pl is null then raise exception 'Account not found'; end if;
  if pl then ys := report_year_start(p_company, p_from); end if;
  return query
  with po as (
    select po.post_date, po.amount from report_postings(p_company, p_branches) po
     where po.ledger_id = p_ledger and po.post_date <= p_to and (not pl or ys is null or po.post_date >= ys)),
  op as (select coalesce(sum(amount), 0) as v from po where post_date < p_from),
  mv as (select post_date as d, sum(amount) as v from po where post_date >= p_from group by post_date)
  select g.d::date, ((select v from op) + coalesce(sum(mv.v) over (order by g.d), 0))::numeric
    from generate_series(p_from, p_to, interval '1 day') g(d)
    left join mv on mv.d = g.d::date
   order by 1;
end $$;
revoke all on function rpt_day_balances(uuid, uuid, date, date, boolean) from public;
grant execute on function rpt_day_balances(uuid, uuid, date, date, boolean) to authenticated;
