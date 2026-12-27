-- COMPANY WEEK START (owner: "Due list - Collection - Loan Eff. date - Weekly reports to match this company level start
-- day"; Companies > Week start day, companies.week_start_day, a branch follows its Common company).
-- The screens work their weeks out themselves (Dues list, Collections, Calendar, Loans & Collections by week); here
-- Loan reports > Forecast by WEEK starts its weeks on that day (it was always Monday, date_trunc('week')).
-- Safe to re-run.

-- the first day of the company's week holding a date (a branch: its Common company's week start day)
create or replace function company_week_start(p_company uuid, p_date date)
returns date language sql stable security definer set search_path = public as $$
  select p_date - ((extract(isodow from p_date)::int
          - coalesce(array_position(array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'],
              coalesce(case when c.company_type = 'BRANCH' then pc.week_start_day end, c.week_start_day)), 1) + 7) % 7)
    from companies c left join companies pc on pc.id = c.parent_id
   where c.id = p_company
$$;
revoke all on function company_week_start(uuid, date) from public, anon, authenticated;

create or replace function rpt_loan_forecast(p_company uuid, p_ason date, p_to date, p_step text default 'week')
returns table(period date, line_id uuid, line_name text, loans integer, dues integer, amount numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);
  if p_ason is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_ason then raise exception 'The To date is before the As on date'; end if;
  if p_to - p_ason > 400 then raise exception 'Choose at most about a year ahead'; end if;
  if p_step not in ('week', 'month') then raise exception 'Choose week or month'; end if;
  return query
  with np as (select x.loan_id from loan_npa(p_company, p_ason) x where x.npa),
  a as (select * from loan_due_alloc(p_company, p_ason) x where x.paid + x.short < x.amount and x.due_date <= p_to and x.loan_id not in (select np.loan_id from np))
  select case when a.due_date <= p_ason then null::date
              when p_step = 'week' then company_week_start(p_company, a.due_date)
              else date_trunc('month', a.due_date)::date end,
         p.line_id, ln.name, count(distinct a.loan_id)::integer, count(*)::integer, sum(a.amount - a.paid)::numeric
    from a join loans l on l.id = a.loan_id join parties p on p.id = l.party_id left join lines ln on ln.id = p.line_id
   group by 1, 2, 3
   order by 1 nulls first, 3 nulls last;
end $$;
