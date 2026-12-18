-- 048: LOAN REPORTS (Work > Loan reports). Read only; same access rules as the other reports. Safe to re-run.
-- Dues are paid OLDEST FIRST from what was collected (nothing is stored per due), exactly like the Collections screen:
--   a due is paid when the collections up to the "as on" date cover it and every earlier due.
-- Only the loans of a loan company itself (Individual / Common; never a branch's share loans).
--   rpt_loan_status   one row per loan as on a date: dues till then (to pay), collected, pending, balance, oldest unpaid due ...
--                     (the screen builds Loan status, Line balances, Overdue / NPL ageing and Closed loans from it)
--   rpt_loan_forecast what is still to come in, week by week or month by month (and what is already overdue), per line
--   rpt_loan_detail   one loan: every due with what was paid, when it was fully paid and how late; its collections
--   rpt_collections   the collection lines of a period

-- ---------- helper: each due of a company's loans with the part paid as on a date (not callable from the app) ----------
create or replace function loan_due_alloc(p_company uuid, p_ason date, p_loan uuid default null)
returns table(loan_id uuid, due_no integer, due_date date, amount numeric, paid numeric, paid_on date)
language sql stable security definer set search_path = public as $$
  with ln as (select l.id from loans l
               where l.parent_id is null and l.loan_date <= p_ason
                 and (p_loan is null or l.id = p_loan) and (p_company is null or l.company_id = p_company)),
  d as (select x.loan_id, x.due_no, x.due_date, x.amount,
               sum(x.amount) over (partition by x.loan_id order by x.due_no) cum
          from loan_dues x where x.loan_id in (select id from ln)),
  c as (select c.loan_id, c.coll_date, sum(sum(c.amount)) over (partition by c.loan_id order by c.coll_date) cum
          from collections c where c.loan_id in (select id from ln) and c.coll_date <= p_ason
         group by c.loan_id, c.coll_date),
  t as (select c.loan_id, max(c.cum) tot from c group by c.loan_id)
  select d.loan_id, d.due_no, d.due_date, d.amount,
         greatest(0, least(d.amount, coalesce(t.tot, 0) - (d.cum - d.amount)))::numeric,
         (select min(c.coll_date) from c where c.loan_id = d.loan_id and c.cum >= d.cum)
    from d left join t on t.loan_id = d.loan_id
$$;
revoke all on function loan_due_alloc(uuid, date, uuid) from public;
revoke all on function loan_due_alloc(uuid, date, uuid) from authenticated;

-- ---------- one row per loan as on a date ----------
create or replace function rpt_loan_status(p_company uuid, p_ason date)
returns table(loan_id uuid, loan_no bigint, party_id uuid, customer text, party_code text, line_id uuid, line_name text,
              loan_date date, frequency text, every_days integer, n_dues integer, first_due date, last_due date,
              loan_amount numeric, interest numeric, documents numeric,
              dues_now integer, to_pay numeric, collected numeric, paid_dues integer, pending_dues integer, pending numeric,
              balance numeric, oldest_unpaid date, last_coll date, closed_on date, next_due date, next_amount numeric, receipts integer)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null then raise exception 'Enter the date'; end if;
  return query
  with a as (select * from loan_due_alloc(p_company, p_ason)),
  ag as (select a.loan_id,
                max(a.due_date) last_due,
                count(*) filter (where a.due_date <= p_ason)::integer dues_now,
                coalesce(sum(a.amount) filter (where a.due_date <= p_ason), 0) to_pay,
                count(*) filter (where a.due_date <= p_ason and a.paid >= a.amount)::integer paid_dues,
                count(*) filter (where a.due_date <= p_ason and a.paid < a.amount)::integer pending_dues,
                coalesce(sum(a.amount - a.paid) filter (where a.due_date <= p_ason), 0) pending,
                min(a.due_date) filter (where a.paid < a.amount and a.due_date <= p_ason) oldest_unpaid,
                min(a.due_date) filter (where a.paid < a.amount and a.due_date > p_ason) next_due
           from a group by a.loan_id),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last_coll, count(*)::integer n
           from collections c join loans l on l.id = c.loan_id
          where l.company_id = p_company and l.parent_id is null and c.coll_date <= p_ason group by c.loan_id)
  select l.id, l.loan_no, l.party_id, p.name, p.code, p.line_id, ln.name,
         l.loan_date, l.frequency, l.every_days, l.n_dues, l.first_due, ag.last_due,
         l.loan_amount, l.interest, l.documents,
         coalesce(ag.dues_now, 0), coalesce(ag.to_pay, 0)::numeric, coalesce(cs.tot, 0)::numeric,
         coalesce(ag.paid_dues, 0), coalesce(ag.pending_dues, 0), coalesce(ag.pending, 0)::numeric,
         (l.loan_amount - coalesce(cs.tot, 0))::numeric, ag.oldest_unpaid, cs.last_coll,
         case when l.loan_amount - coalesce(cs.tot, 0) <= 0 then
           (select min(x.paid_on) from a x where x.loan_id = l.id and x.due_no = (select max(y.due_no) from a y where y.loan_id = l.id)) end,
         ag.next_due,
         (select (x.amount - x.paid)::numeric from a x where x.loan_id = l.id and x.due_date = ag.next_due order by x.due_no limit 1),
         coalesce(cs.n, 0)
    from loans l
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join ag on ag.loan_id = l.id
    left join cs on cs.loan_id = l.id
   where l.company_id = p_company and l.parent_id is null and l.loan_date <= p_ason
   order by ln.name nulls last, p.name, l.loan_date, l.loan_no;
end $$;
revoke all on function rpt_loan_status(uuid, date) from public;
grant execute on function rpt_loan_status(uuid, date) to authenticated;

-- ---------- what is still to come in: per period (week from Monday / month) and line; period null = overdue on the as-on date ----------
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
  with a as (select * from loan_due_alloc(p_company, p_ason) x where x.paid < x.amount and x.due_date <= p_to)
  select case when a.due_date <= p_ason then null::date else date_trunc(p_step, a.due_date)::date end,
         p.line_id, ln.name, count(distinct a.loan_id)::integer, count(*)::integer, sum(a.amount - a.paid)::numeric
    from a join loans l on l.id = a.loan_id join parties p on p.id = l.party_id left join lines ln on ln.id = p.line_id
   group by 1, 2, 3
   order by 1 nulls first, 3 nulls last;
end $$;
revoke all on function rpt_loan_forecast(uuid, date, date, text) from public;
grant execute on function rpt_loan_forecast(uuid, date, date, text) to authenticated;

-- ---------- one loan in detail ----------
create or replace function rpt_loan_detail(p_loan uuid, p_ason date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l record;
begin
  select lo.*, p.name pname, p.code pcode, ln.name lname into l
    from loans lo join parties p on p.id = lo.party_id left join lines ln on ln.id = p.line_id
   where lo.id = p_loan and lo.parent_id is null;
  if not found then raise exception 'Loan not found'; end if;
  perform 1 from report_companies(l.company_id, false);
  return jsonb_build_object(
    'loan', jsonb_build_object('id', l.id, 'loan_no', l.loan_no, 'customer', l.pname, 'party_code', l.pcode, 'line_name', l.lname,
                               'loan_date', l.loan_date, 'frequency', l.frequency, 'every_days', l.every_days, 'n_dues', l.n_dues,
                               'loan_amount', l.loan_amount, 'interest', l.interest, 'documents', l.documents, 'status', l.status, 'narration', l.narration),
    'dues', coalesce((select jsonb_agg(jsonb_build_object('due_no', a.due_no, 'due_date', a.due_date, 'amount', a.amount, 'paid', a.paid,
                                                         'paid_on', a.paid_on) order by a.due_no)
                        from loan_due_alloc(null, greatest(p_ason, l.loan_date), p_loan) a), '[]'),
    'collections', coalesce((select jsonb_agg(jsonb_build_object('coll_date', c.coll_date, 'amount', c.amount, 'book', la.name, 'narration', c.narration)
                                              order by c.coll_date, c.line_no)
                               from collections c left join ledger_accounts la on la.id = c.ledger_id
                              where c.loan_id = p_loan and c.coll_date <= p_ason), '[]'));
end $$;
revoke all on function rpt_loan_detail(uuid, date) from public;
grant execute on function rpt_loan_detail(uuid, date) to authenticated;

-- ---------- the collection lines of a period ----------
create or replace function rpt_collections(p_company uuid, p_from date, p_to date)
returns table(coll_date date, line_no integer, loan_id uuid, loan_no bigint, customer text, party_code text, line_name text,
              amount numeric, book text, narration text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 400 then raise exception 'Choose at most about a year'; end if;
  return query
  select c.coll_date, c.line_no, l.id, l.loan_no, p.name, p.code, ln.name, c.amount, la.name, c.narration
    from collections c join loans l on l.id = c.loan_id join parties p on p.id = c.party_id
    left join lines ln on ln.id = p.line_id left join ledger_accounts la on la.id = c.ledger_id
   where c.company_id = p_company and c.coll_date between p_from and p_to
   order by c.coll_date, c.line_no;
end $$;
revoke all on function rpt_collections(uuid, date, date) from public;
grant execute on function rpt_collections(uuid, date, date) to authenticated;
