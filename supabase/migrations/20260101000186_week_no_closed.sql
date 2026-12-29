-- WEEK DUES WITHOUT CLOSED LOANS (owner, 29/12/2026: "I found closed loans (fully paid earlier) with due date falls this
-- week coming"): READ ONLY, the three Week dues report functions again (same inputs and outputs) with one more rule: a
-- loan whose receipts before the week's first day already reach its loan amount (closed, fully paid earlier) is left out
-- of the week's dues, the day split and the day lists. A loan that is paid up DURING the week stays (it had a due then).
-- No table, column, row or setting is changed.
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
     and coalesce(cl.before, 0) < r.loan_amount          -- 186: not closed (fully paid) before the week
   order by wk.d1, p.name, l.loan_date;
end $$;
revoke all on function rpt_week_dues(uuid, date, date) from public, anon;
grant execute on function rpt_week_dues(uuid, date, date) to authenticated;

create or replace function rpt_week_days(p_company uuid, p_from date, p_to date)
returns table(day date, loans integer, due numeric, coll numeric, coll_n integer, all_coll numeric, all_n integer)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 31 then raise exception 'Choose at most a month'; end if;
  return query
  with pb as (select c.loan_id, sum(c.amount) amt from loan_rpt_colls(p_company, p_to) c where c.coll_date < p_from group by c.loan_id),
  ok as (select r.id from loan_rpt_loans(p_company) r join loans l on l.id = r.id left join pb on pb.loan_id = r.id
               where l.loan_date <= p_to and not exists (select 1 from loan_writeoffs w where w.loan_id = l.id and w.wo_date <= p_to)
                 and coalesce(pb.amt, 0) < r.loan_amount /* 186: not closed (fully paid) before the week */),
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

create or replace function rpt_week_due_lines(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, amount numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 31 then raise exception 'Choose at most a month'; end if;
  return query
  with pb as (select c.loan_id, sum(c.amount) amt from loan_rpt_colls(p_company, p_to) c where c.coll_date < p_from group by c.loan_id),
  ok as (select r.id from loan_rpt_loans(p_company) r join loans l on l.id = r.id left join pb on pb.loan_id = r.id
               where l.loan_date <= p_to and not exists (select 1 from loan_writeoffs w where w.loan_id = l.id and w.wo_date <= p_to)
                 and coalesce(pb.amt, 0) < r.loan_amount /* 186: not closed (fully paid) before the week */)
  select d.loan_id, d.due_no::integer, d.due_date, d.amount::numeric
    from loan_rpt_dues(p_company, null) d join ok on ok.id = d.loan_id
   where d.due_date between p_from and p_to
   order by d.due_date, d.loan_id, d.due_no;
end $$;
revoke all on function rpt_week_due_lines(uuid, date, date) from public, anon;
grant execute on function rpt_week_due_lines(uuid, date, date) to authenticated;
