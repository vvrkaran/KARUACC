-- OLD ARREARS IS NOT NPA (owner, 27/12/2026: "If any NPA started paying -> Remove NPA and give some other flag. Don't
-- show it as NPA in all the places. Live, NPA, Old arrears"). Three states for a running loan:
--   NPA          the oldest unpaid due is older than the NPA days (Settings > Loans, default 90) AND it has stopped paying:
--                never paid, or no receipt for 2 due periods + the follow-up grace (the follow-up "Stopped" rule);
--                or marked NPA by hand (unchanged).
--   Old arrears  the oldest unpaid due is older than the NPA days but a receipt came within 2 periods + grace
--                (the follow-up code OLD, migration 157). Not NPA anywhere.
--   Live         everything else (or marked Live by hand).
-- loan_npa (one rule for every screen and report that excludes or counts NPA loans) keeps its columns; its "since"
-- (the NPA date) is now the later of the day past the NPA days and the day it stopped paying. rpt_followup's npa column
-- uses the same rule. rpt_loan_npa gets a column "old" and also returns the Old arrears loans (npa = false), so the
-- screens can tag them. Only functions change; no data. A loan marked NPA by hand stays NPA. Safe to re-run.

create or replace function loan_npa(p_company uuid, p_ason date)
returns table(loan_id uuid, npa boolean, hand text, since date, oldest_unpaid date, balance numeric)
language sql stable security definer set search_path = public as $$
  with cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last from loan_rpt_colls(p_company, p_ason) c group by c.loan_id),
  -- the short tolerance (migration 144): a due within it is not "unpaid" (the last due always counts in full)
  tl as (select coalesce((select t.pct from loan_tol(p_company) t), 0) pct, coalesce((select t.cap from loan_tol(p_company) t), 0) cap),
  d as (select x.loan_id, x.due_date, x.amount, sum(x.amount) over (partition by x.loan_id order by x.due_no) cum,
               x.due_no = max(x.due_no) over (partition by x.loan_id) last
          from loan_rpt_dues(p_company, null) x),
  -- the oldest due on or before the date that the collections have not fully paid (oldest first)
  od as (select d.loan_id, min(d.due_date) oldest from d left join cs on cs.loan_id = d.loan_id
          cross join tl
          where d.due_date <= p_ason and d.amount > 0
            and coalesce(cs.tot, 0) < d.cum - case when d.last or tl.pct <= 0 then 0 else round(least(d.amount * tl.pct / 100, tl.cap), 2) end
          group by d.loan_id),
  -- 158: "stopped" = never paid, or no receipt for 2 due periods + the follow-up grace (rpt_followup's STOPPED / NOPAY)
  l as (select lo.id, r.loan_amount - coalesce(cs.tot, 0) bal, cs.last,
               case when coalesce(cs.tot, 0) <= 0 then lo.loan_date
                    else cs.last + 2 * (case when lo.frequency = 'MONTHLY' then 30 else greatest(1, coalesce(lo.every_days, 7)) end) + fu_grace(p_company) end stop_after,
               coalesce(cs.tot, 0) > 0 and p_ason - cs.last <= 2 * (case when lo.frequency = 'MONTHLY' then 30 else greatest(1, coalesce(lo.every_days, 7)) end) + fu_grace(p_company) paying
          from loan_rpt_loans(p_company) r join loans lo on lo.id = r.id left join cs on cs.loan_id = r.id
         where lo.loan_date <= p_ason),
  n as (select npa_days(p_company) d)
  select l.id,
         coalesce(m.mode = 'NPA', false) or (m.mode is null and od.oldest is not null and p_ason - od.oldest > n.d and not l.paying),
         m.mode,
         case when m.mode = 'NPA' then m.set_at::date
              when m.mode is null and od.oldest is not null and p_ason - od.oldest > n.d and not l.paying
                then greatest(od.oldest + n.d + 1, l.stop_after + 1) end,
         od.oldest, l.bal
    from l cross join n
    left join od on od.loan_id = l.id
    left join loan_npa_marks m on m.loan_id = l.id and m.set_at::date <= p_ason
   where l.bal > 0
$$;
revoke all on function loan_npa(uuid, date) from public;
revoke all on function loan_npa(uuid, date) from authenticated;

drop function if exists rpt_loan_npa(uuid, date);
create function rpt_loan_npa(p_company uuid, p_ason date)
returns table(loan_id uuid, npa boolean, hand text, since date, npa_days integer, note text, set_by text, set_at timestamptz,
              phone text, recovered numeric, last_coll date, old boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null then raise exception 'Enter the date'; end if;
  return query
  with x as (select y.*, not y.npa and y.oldest_unpaid is not null and p_ason - y.oldest_unpaid > npa_days(p_company) old
               from loan_npa(p_company, p_ason) y),
  c as (select c.loan_id, c.coll_date, c.amount from loan_rpt_colls(p_company, p_ason) c
         where c.loan_id in (select x.loan_id from x where x.npa or x.old or x.hand is not null)),
  cg as (select x.loan_id,
                sum(c.amount) filter (where x.npa and c.coll_date >= x.since) rec, max(c.coll_date) last_coll
           from x join c on c.loan_id = x.loan_id group by x.loan_id)
  select x.loan_id, x.npa, x.hand, x.since, npa_days(p_company), m.note, coalesce(u.name, u.email), m.set_at, p.phone,
         coalesce(cg.rec, 0)::numeric, cg.last_coll, x.old
    from x
    join loans lo on lo.id = x.loan_id join parties p on p.id = lo.party_id
    left join loan_npa_marks m on m.loan_id = x.loan_id
    left join app_users u on u.user_id = m.set_by
    left join cg on cg.loan_id = x.loan_id
   where x.npa or x.old or m.mode is not null;
end $$;
revoke all on function rpt_loan_npa(uuid, date) from public, anon;
grant execute on function rpt_loan_npa(uuid, date) to authenticated;

create or replace function rpt_followup(p_company uuid, p_ason date)
returns table(loan_id uuid, customer text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, due_amt numeric, code text, sev integer, behind numeric, whole integer, part numeric, since date,
              days_behind integer, last_coll date, days_quiet integer, recent_amt numeric, late_avg integer, ahead_till date,
              next_due date, next_amt numeric, last_due date, ended boolean, balance numeric, short numeric, npa boolean,
              cleared boolean, cl_note text, cl_by text, cl_at timestamptz, cl_code text, grace integer, period integer,
              interest numeric, pending numeric)
language plpgsql stable security definer set search_path = public as $$
declare gr integer := fu_grace(p_company); nd integer := npa_days(p_company);
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null then raise exception 'Enter the date'; end if;
  return query
  with a as materialized (select * from loan_due_alloc(p_company, p_ason)),
  cl as materialized (select c.loan_id, c.coll_date, c.amount from loan_rpt_colls(p_company, p_ason) c),
  lo as (select r.id, r.loan_amount, r.interest, l.loan_date, l.frequency, l.every_days, l.n_dues, l.party_id,
                case when l.frequency = 'MONTHLY' then 30 else greatest(1, coalesce(l.every_days, 7)) end per
           from loan_rpt_loans(p_company) r join loans l on l.id = r.id where l.loan_date <= p_ason),
  cs as (select cl.loan_id, sum(cl.amount) tot, max(cl.coll_date) last from cl group by cl.loan_id),
  ag as (select a.loan_id,
                coalesce(sum(a.amount) filter (where a.due_date <= p_ason - gr), 0) exp_amt,
                coalesce(sum(a.amount) filter (where a.due_date <= p_ason), 0) due_now,
                coalesce(sum(greatest(0, a.amount - a.paid - a.short)) filter (where a.due_date <= p_ason), 0) pend,
                min(a.due_date) filter (where a.due_date <= p_ason - gr and a.paid + a.short < a.amount) since,
                min(a.due_date) filter (where a.due_date <= p_ason and a.paid + a.short < a.amount) oldest,
                max(a.due_date) last_due,
                mode() within group (order by a.amount) due_amt,
                sum(a.short) short,
                max(a.due_date) filter (where a.due_date > p_ason and a.paid + a.short >= a.amount) ahead_till,
                min(a.due_date) filter (where a.due_date > p_ason and a.paid + a.short < a.amount) next_due
           from a group by a.loan_id),
  nx as (select distinct on (a.loan_id) a.loan_id, (a.amount - a.paid)::numeric amt
           from a join ag on ag.loan_id = a.loan_id and a.due_date = ag.next_due order by a.loan_id, a.due_no),
  -- how late the last 6 paid dues were paid (days after their date)
  lt as (select y.loan_id, round(avg(y.paid_on - y.due_date))::integer avg_late
           from (select a.loan_id, a.paid_on, a.due_date, row_number() over (partition by a.loan_id order by a.due_no desc) rn
                   from a where a.paid_on is not null and a.due_date <= p_ason) y
          where y.rn <= 6 group by y.loan_id),
  rc as (select cl.loan_id, sum(cl.amount) amt from cl join lo on lo.id = cl.loan_id
          where cl.coll_date > p_ason - (lo.per + gr) group by cl.loan_id),
  x as (select lo.*, ag.exp_amt, ag.due_now, ag.pend, ag.since, ag.oldest, ag.last_due, ag.due_amt, ag.short, ag.ahead_till, ag.next_due,
               coalesce(cs.tot, 0) tot, cs.last, coalesce(rc.amt, 0) rec, lt.avg_late, nx.amt next_amt,
               greatest(0, ag.exp_amt - coalesce(cs.tot, 0)) bh,
               p_ason - coalesce(cs.last, lo.loan_date) quiet
          from lo join ag on ag.loan_id = lo.id
          left join cs on cs.loan_id = lo.id left join rc on rc.loan_id = lo.id
          left join lt on lt.loan_id = lo.id left join nx on nx.loan_id = lo.id
         where lo.loan_amount - coalesce(cs.tot, 0) > 0),
  y as (select x.*, case when x.since is null then 0 else floor(x.bh / nullif(x.due_amt, 0))::integer end wh,
               case when x.since is null then 0 else x.bh - floor(x.bh / nullif(x.due_amt, 0)) * x.due_amt end pt
          from x),
  z as (select y.*,
               case when y.since is not null and y.tot = 0 then 'NOPAY'
                    when y.since is not null and y.quiet > 2 * y.per + gr then 'STOPPED'
                    -- 157 OLD ARREARS: still paying now and then, but the oldest unpaid due is older than the NPA days:
                    -- not a "slowing" or "paying" loan, a recovery case
                    when y.since is not null and p_ason - y.since > nd then 'OLD'
                    when y.since is not null and y.wh >= 1 and y.quiet <= y.per + gr then 'BEHIND'
                    when y.since is not null and y.wh >= 1 then 'SLOW'
                    when y.since is not null then 'PART'
                    when y.bh > 0 then 'SMALL'
                    when coalesce(y.avg_late, 0) > gr then 'LATE'
                    when y.tot - y.due_now >= y.due_amt and y.due_amt > 0 then 'AHEAD'
                    else 'OK' end cd
          from y)
  select z.id, p.name, p.phone, ln.name, z.loan_date, z.frequency, z.every_days, z.n_dues,
         z.loan_amount, z.due_amt, z.cd,
         case z.cd when 'STOPPED' then 1 when 'NOPAY' then 1 when 'OLD' then 1 when 'BEHIND' then 2 when 'SLOW' then 3 when 'PART' then 4
                   when 'LATE' then 5 when 'SMALL' then 6 when 'AHEAD' then 8 else 9 end,
         z.bh::numeric, z.wh, coalesce(z.pt, 0)::numeric, z.since, case when z.since is not null then p_ason - z.since end,
         z.last, z.quiet, z.rec::numeric, z.avg_late, z.ahead_till, z.next_due, z.next_amt, z.last_due,
         z.last_due < p_ason - gr, (z.loan_amount - z.tot)::numeric, coalesce(z.short, 0)::numeric,
         -- 158: NPA only when it has also STOPPED paying (no receipt for 2 periods + grace, or never paid); still paying = Old arrears
         coalesce(m.mode = 'NPA', false) or (m.mode is null and z.oldest is not null and p_ason - z.oldest > nd and z.cd in ('NOPAY', 'STOPPED')),
         k.loan_id is not null and k.code = z.cd and z.bh <= k.behind,
         k.note, (select coalesce(u.name, u.login_name) from app_users u where u.user_id = k.cleared_by limit 1), k.cleared_at, k.code,
         gr, z.per, coalesce(z.interest, 0)::numeric, z.pend::numeric
    from z
    join loans l on l.id = z.id
    join parties p on p.id = z.party_id
    left join lines ln on ln.id = p.line_id
    left join loan_npa_marks m on m.loan_id = z.id and m.set_at::date <= p_ason
    left join followup_clears k on k.loan_id = z.id
   order by 12, 13 desc, p.name;
end $$;
revoke all on function rpt_followup(uuid, date) from public, anon;
grant execute on function rpt_followup(uuid, date) to authenticated;
