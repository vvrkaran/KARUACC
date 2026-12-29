-- RECENT LOANS IN A. LIVE (owner, 29/12/2026, Loan health: "In A Category - Make one recent loans" -> "No due yet"):
-- READ ONLY, rpt_loan_health again (same inputs and outputs) with one more sub-group: A0 = a live loan none of whose dues
-- has come yet (its first due is after the As on date); before, these were in A1 On track. A1 / A2 / A3 are as before.
-- No table, column, row or setting is changed.
create or replace function rpt_loan_health(p_company uuid, p_ason date)
returns table(loan_id uuid, customer text, phone text, line_name text, loan_date date, loan_amount numeric, frequency text,
              every_days integer, n_dues integer, due_amt numeric, closing date, days_past integer, grp text, sub text,
              marked boolean, pending_dues integer, pending numeric, collected numeric, balance numeric, last_paid date,
              last_amt numeric, paid_after numeric, n_after integer, weekly_avg numeric)
language plpgsql stable security definer set search_path = public as $$
declare nd integer;
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null then raise exception 'Enter the date'; end if;
  nd := npa_days(p_company);
  return query
  with a as materialized (select * from loan_due_alloc(p_company, p_ason)),
  ag as (select a.loan_id, max(a.due_date) last_due, (array_agg(a.amount order by a.due_no))[1] due1,
                count(*) filter (where a.due_date <= p_ason and a.paid + a.short < a.amount)::integer pend_n,
                count(*) filter (where a.due_date <= p_ason)::integer fell,
                coalesce(sum(a.amount - a.paid) filter (where a.due_date <= p_ason and a.paid + a.short < a.amount), 0) pend
           from a group by a.loan_id),
  cd as (select c.loan_id, c.coll_date, sum(c.amount) amt from loan_rpt_colls(p_company, p_ason) c group by c.loan_id, c.coll_date),
  cs as (select cd.loan_id, sum(cd.amt) tot, max(cd.coll_date) last from cd group by cd.loan_id),
  la as (select distinct on (cd.loan_id) cd.loan_id, cd.amt from cd order by cd.loan_id, cd.coll_date desc),
  af as (select cd.loan_id, sum(cd.amt) amt, count(*)::integer n from cd join ag on ag.loan_id = cd.loan_id
          where cd.coll_date > ag.last_due group by cd.loan_id),
  wo as (select w.loan_id from loan_writeoffs w where w.wo_date <= p_ason),
  x as (select l.id, p.name::text nm, nullif(p.phone, '')::text ph, ln.name::text lnm, l.loan_date, r.loan_amount, l.frequency::text fq,
               l.every_days, l.n_dues, ag.due1, ag.last_due, (p_ason - ag.last_due)::integer dp,
               coalesce(m.mode = 'NPA', false) mk, coalesce(ag.pend_n, 0) pn, coalesce(ag.pend, 0) pd, coalesce(ag.fell, 0) fell,
               coalesce(cs.tot, 0) tot, r.loan_amount - coalesce(cs.tot, 0) bal, cs.last, la.amt lamt,
               coalesce(af.amt, 0) aft, coalesce(af.n, 0) naf
          from loan_rpt_loans(p_company) r join loans l on l.id = r.id join parties p on p.id = l.party_id
          left join lines ln on ln.id = p.line_id left join ag on ag.loan_id = l.id left join cs on cs.loan_id = l.id
          left join la on la.loan_id = l.id left join af on af.loan_id = l.id
          left join loan_npa_marks m on m.loan_id = l.id and m.set_at::date <= p_ason
         where l.loan_date <= p_ason and l.id not in (select wo.loan_id from wo) and r.loan_amount - coalesce(cs.tot, 0) > 0),
  g as (select x.*, case when x.mk or x.dp > nd then 'C' when x.dp > 0 then 'B' else 'A' end gp from x)
  select g.id, g.nm, g.ph, g.lnm, g.loan_date, g.loan_amount, g.fq, g.every_days, g.n_dues, g.due1, g.last_due, g.dp, g.gp,
         case when g.gp = 'A' then case when g.fell = 0 then 'A0' when g.pn = 0 then 'A1' when g.pn = 1 then 'A2' else 'A3' end
              else g.gp || case when g.naf > 0 then '1' else '2' end end,
         g.mk, g.pn, g.pd::numeric, g.tot::numeric, g.bal::numeric, g.last, g.lamt::numeric, g.aft::numeric, g.naf,
         case when g.dp > 0 then round(g.aft / greatest(g.dp / 7.0, 1), 0) end
    from g
   order by g.gp, g.bal desc;
end $$;
revoke all on function rpt_loan_health(uuid, date) from public, anon;
grant execute on function rpt_loan_health(uuid, date) to authenticated;
