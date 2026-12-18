-- 053 (owner):
-- 1) App settings 'figs' (Indian 1,00,000 / International 100,000) and 'paise' (as each screen / always .00): Settings > Figures.
--    Only the list of known setting names changes.
-- 2) Loan reports > Forecast drills down to the CUSTOMERS of a period (and line): rpt_loan_due_list gives, per loan, the
--    unpaid dues falling in a date range (dues paid oldest first, advance payments taken off, as in rpt_loan_forecast),
--    with what is overdue and the balance as on the date: a collection list to print and take out. Safe to re-run.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise']
$$;

-- p_from null = every unpaid due up to p_to (the "Overdue now" row: p_to = the as-on date)
create or replace function rpt_loan_due_list(p_company uuid, p_ason date, p_from date, p_to date)
returns table(loan_id uuid, party_id uuid, customer text, party_code text, phone text, area text, line_id uuid, line_name text,
              loan_date date, frequency text, every_days integer, n_dues integer, loan_amount numeric,
              dues integer, due_nos text, first_date date, last_date date, amount numeric,
              overdue numeric, balance numeric, last_coll date)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_from is not null and p_to - p_from > 400 then raise exception 'Choose at most about a year'; end if;
  return query
  with a as (select * from loan_due_alloc(p_company, p_ason)),
  pick as (select a.loan_id, count(*)::integer n, string_agg(a.due_no::text, ', ' order by a.due_no) nos,
                  min(a.due_date) d1, max(a.due_date) d2, sum(a.amount - a.paid)::numeric amt
             from a where a.paid < a.amount and a.due_date <= p_to and (p_from is null or a.due_date >= p_from)
            group by a.loan_id),
  od as (select a.loan_id, sum(a.amount - a.paid)::numeric amt from a where a.paid < a.amount and a.due_date <= p_ason group by a.loan_id),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last from collections c
          where c.loan_id in (select pick.loan_id from pick) and c.coll_date <= p_ason group by c.loan_id)
  select l.id, p.id, p.name, p.code, p.phone, p.area, p.line_id, ln.name,
         l.loan_date, l.frequency, l.every_days, l.n_dues, l.loan_amount,
         pick.n, pick.nos, pick.d1, pick.d2, pick.amt,
         coalesce(od.amt, 0)::numeric, (l.loan_amount - coalesce(cs.tot, 0))::numeric, cs.last
    from pick join loans l on l.id = pick.loan_id
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join od on od.loan_id = l.id
    left join cs on cs.loan_id = l.id
   order by ln.name nulls last, p.name, l.loan_date;
end $$;
revoke all on function rpt_loan_due_list(uuid, date, date, date) from public;
grant execute on function rpt_loan_due_list(uuid, date, date, date) to authenticated;
