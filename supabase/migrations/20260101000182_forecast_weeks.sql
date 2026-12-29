-- 182 FORECAST AS EXPECTED / COLLECTED / BALANCE (owner, 29/12/2026: "Forecast report should be expected / collected /
-- balance like that. Better show weeks heading - opened and use standard loan details with Due / Collected against
-- this / Paid old dues"). One call gives every loan of every period (no call per week any more):
--   period null = PENDING: dues dated before the as-on's week (or month) still unpaid at its start: expected = what was
--     unpaid on them at the start, collected = paid on them since (to the as-on date), balance = still unpaid now;
--   each week / month from the as-on's own one to the To date: expected = the dues dated in it, collected = what the
--     receipts to the as-on date paid on THOSE dues (advances included), balance = still unpaid on them,
--     old_paid (the as-on's own week / month only) = receipts since its start that went to OLDER dues.
-- Receipts pay the oldest dues first and the short tolerance counts a due as paid (loan_due_alloc, migration 144).
-- NPA loans are left out (as before). READ ONLY: a new function; no data, columns or settings change.
create or replace function rpt_forecast_weeks(p_company uuid, p_ason date, p_to date, p_step text default 'week')
returns table(period date, loan_id uuid, customer text, party_code text, phone text, line_id uuid, line_name text,
              loan_date date, frequency text, every_days integer, n_dues integer, loan_amount numeric, last_due date,
              paid_dues integer, pending_dues integer, pending numeric, balance numeric,
              dues integer, due_nos text, first_date date, expected numeric, collected numeric, bal numeric, old_paid numeric)
language plpgsql stable security definer set search_path = public as $$
declare ps date;
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_ason then raise exception 'The To date is before the As on date'; end if;
  if p_to - p_ason > 400 then raise exception 'Choose at most about a year ahead'; end if;
  if p_step not in ('week', 'month') then raise exception 'Choose week or month'; end if;
  ps := case when p_step = 'week' then company_week_start(p_company, p_ason) else date_trunc('month', p_ason)::date end;
  return query
  with np as (select x.loan_id from loan_npa(p_company, p_ason) x where x.npa),
  a1 as (select * from loan_due_alloc(p_company, p_ason) y where y.loan_id not in (select np.loan_id from np)),
  a0 as (select * from loan_due_alloc(p_company, ps - 1) y where y.due_date < ps and y.loan_id not in (select np.loan_id from np)),
  -- every due of the report, with what was paid at the period start (p0) and as on now (p1)
  d as (select a1.loan_id, a1.due_no, a1.due_date, a1.amount, a1.paid p1, (a1.paid + a1.short >= a1.amount) ok1,
               coalesce(a0.paid, 0) p0, coalesce(a0.paid + a0.short >= a0.amount, false) ok0
          from a1 left join a0 on a0.loan_id = a1.loan_id and a0.due_no = a1.due_no
         where a1.due_date <= p_to),
  r as (select case when d.due_date < ps then null::date when p_step = 'week' then company_week_start(p_company, d.due_date)
                    else date_trunc('month', d.due_date)::date end per, d.*
          from d where not (d.due_date < ps and d.ok0)),
  g as (select r.per, r.loan_id, count(*)::integer n, string_agg(r.due_no::text, ', ' order by r.due_no) nos, min(r.due_date) d1,
               sum(case when r.per is null then r.amount - r.p0 else r.amount end) ex,
               sum(case when r.per is null then r.p1 - r.p0 else r.p1 end) co,
               sum(case when r.ok1 then 0 else r.amount - r.p1 end) bl
          from r group by r.per, r.loan_id),
  -- receipts since the period start that went to older dues (dated before it)
  op as (select d.loan_id, sum(d.p1 - d.p0) amt from d where d.due_date < ps and d.p1 > d.p0 group by d.loan_id),
  k as (select g.per, g.loan_id, g.n, g.nos, g.d1, g.ex, g.co, g.bl, case when g.per = ps then op.amt end op
          from g left join op on op.loan_id = g.loan_id
        union all       -- a loan paying old dues with no due of its own in this period
        select ps, op.loan_id, 0, '', null, 0, 0, 0, op.amt from op
         where not exists (select 1 from g where g.per = ps and g.loan_id = op.loan_id)),
  lt as (select a1.loan_id, count(*)::integer nd, max(a1.due_date) last,
                count(*) filter (where a1.paid + a1.short >= a1.amount)::integer pd,
                count(*) filter (where a1.paid + a1.short < a1.amount and a1.due_date <= p_ason)::integer pn,
                sum(case when a1.paid + a1.short < a1.amount and a1.due_date <= p_ason then a1.amount - a1.paid else 0 end) pa
           from a1 where a1.loan_id in (select k.loan_id from k) group by a1.loan_id),
  cs as (select c.loan_id, sum(c.amount) tot from loan_rpt_colls(p_company, p_ason) c
          where c.loan_id in (select k.loan_id from k) group by c.loan_id)
  select k.per, l.id, p.name, p.code, p.phone, p.line_id, ln.name,
         l.loan_date, l.frequency, l.every_days, l.n_dues, rl.loan_amount, lt.last,
         lt.pd, lt.pn, coalesce(lt.pa, 0)::numeric, (rl.loan_amount - coalesce(cs.tot, 0))::numeric,
         k.n, k.nos, k.d1, k.ex::numeric, k.co::numeric, k.bl::numeric, coalesce(k.op, 0)::numeric
    from k join loans l on l.id = k.loan_id
    join loan_rpt_loans(p_company) rl on rl.id = l.id
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join lt on lt.loan_id = l.id
    left join cs on cs.loan_id = l.id
   order by k.per nulls first, k.d1 nulls last, p.name, l.loan_date;
end $$;
revoke all on function rpt_forecast_weeks(uuid, date, date, text) from public, anon;
grant execute on function rpt_forecast_weeks(uuid, date, date, text) to authenticated;
