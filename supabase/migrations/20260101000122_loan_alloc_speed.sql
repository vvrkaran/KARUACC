-- LOAN REPORTS SPEED, PART 2 (owner shared Supabase's "Query Performance" list: rpt_loan_npa was 23% of all database time
-- (890 calls, 0.7 s each, up to 6 s), then rpt_loan_status, rpt_loan_flows, rpt_loan_forecast, rpt_loan_due_list).
-- Measured on 1,500 made-up loans (50 weekly dues, ~65,000 collections): loan_due_alloc matched EVERY due of a loan with
-- EVERY collection day of that loan to find the day it was paid (75,000 dues x ~43 days = 1.5 million pairs, 0.6 s of
-- the 0.8 s), and loan_npa paid for that although it only needs "is the due still unpaid".
--   loan_due_alloc  the same answer (each due's amount, paid, paid on); the paid-on day now comes from ONE ordered pass over
--                   the dues and the collection days of each loan (largest running total first: the earliest collection day
--                   whose running total reaches the due's running total), no pairs.
--   loan_npa        the same answer; the oldest unpaid due straight from the running totals (a due is unpaid while the
--                   collections up to the date are less than the dues up to and including it), the collections read once.
--   loan_npa_ids    NEW, for the screens that only mark NPA loans (Collections, the customer pop-up's Live / NPA counts):
--                   the NPA loan ids, nothing else (rpt_loan_npa also reads phones, recovered amounts, who marked it).
create or replace function loan_due_alloc(p_company uuid, p_ason date, p_loan uuid default null)
returns table(loan_id uuid, due_no integer, due_date date, amount numeric, paid numeric, paid_on date)
language sql stable security definer set search_path = public as $$
  with co as (select coalesce(p_company, (select l.company_id from loans l where l.id = p_loan)) id),
  d as (select x.loan_id, x.due_no, x.due_date, x.amount,
               sum(x.amount) over (partition by x.loan_id order by x.due_no) cum
          from loan_rpt_dues((select id from co), p_loan) x join loans l on l.id = x.loan_id
         where l.loan_date <= p_ason),
  c as (select c.loan_id, c.coll_date, sum(sum(c.amount)) over (partition by c.loan_id order by c.coll_date) cum
          from loan_rpt_colls((select id from co), p_ason, p_loan) c          -- a collection is never dated before its loan
         group by c.loan_id, c.coll_date),
  t as (select c.loan_id, max(c.cum) tot from c group by c.loan_id),
  -- dues and collection days of a loan in one list, the largest running total first (a collection before a due on the same
  -- total): the earliest collection day seen so far is the first day the collections covered the due
  ev as (select d.loan_id, d.cum, 1 k, d.due_no, null::date dt from d
         union all
         select c.loan_id, c.cum, 0, null, c.coll_date from c),
  po as (select y.loan_id, y.due_no, y.paid_on
           from (select ev.loan_id, ev.due_no, ev.k,
                        min(ev.dt) over (partition by ev.loan_id order by ev.cum desc, ev.k rows between unbounded preceding and current row) paid_on
                   from ev) y
          where y.k = 1)
  select d.loan_id, d.due_no, d.due_date, d.amount,
         greatest(0, least(d.amount, coalesce(t.tot, 0) - (d.cum - d.amount)))::numeric,
         po.paid_on
    from d left join t on t.loan_id = d.loan_id
    left join po on po.loan_id = d.loan_id and po.due_no = d.due_no
$$;
revoke all on function loan_due_alloc(uuid, date, uuid) from public;
revoke all on function loan_due_alloc(uuid, date, uuid) from authenticated;

create or replace function loan_npa(p_company uuid, p_ason date)
returns table(loan_id uuid, npa boolean, hand text, since date, oldest_unpaid date, balance numeric)
language sql stable security definer set search_path = public as $$
  with cs as (select c.loan_id, sum(c.amount) tot from loan_rpt_colls(p_company, p_ason) c group by c.loan_id),
  d as (select x.loan_id, x.due_date, x.amount, sum(x.amount) over (partition by x.loan_id order by x.due_no) cum
          from loan_rpt_dues(p_company, null) x),
  -- the oldest due on or before the date that the collections have not fully paid (oldest first)
  od as (select d.loan_id, min(d.due_date) oldest from d left join cs on cs.loan_id = d.loan_id
          where d.due_date <= p_ason and d.amount > 0 and coalesce(cs.tot, 0) < d.cum group by d.loan_id),
  l as (select lo.id, r.loan_amount - coalesce(cs.tot, 0) bal
          from loan_rpt_loans(p_company) r join loans lo on lo.id = r.id left join cs on cs.loan_id = r.id
         where lo.loan_date <= p_ason),
  n as (select npa_days(p_company) d)
  select l.id,
         coalesce(m.mode = 'NPA', false) or (m.mode is null and od.oldest is not null and p_ason - od.oldest > n.d),
         m.mode,
         case when m.mode = 'NPA' then m.set_at::date when m.mode is null and od.oldest is not null and p_ason - od.oldest > n.d then od.oldest + n.d + 1 end,
         od.oldest, l.bal
    from l cross join n
    left join od on od.loan_id = l.id
    left join loan_npa_marks m on m.loan_id = l.id and m.set_at::date <= p_ason
   where l.bal > 0
$$;
revoke all on function loan_npa(uuid, date) from public;
revoke all on function loan_npa(uuid, date) from authenticated;

create or replace function loan_npa_ids(p_company uuid, p_ason date)
returns table(loan_id uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check, as rpt_loan_npa
  if p_ason is null then raise exception 'Enter the date'; end if;
  return query select x.loan_id from loan_npa(p_company, p_ason) x where x.npa;
end $$;
revoke all on function loan_npa_ids(uuid, date) from public;
grant execute on function loan_npa_ids(uuid, date) to authenticated;
