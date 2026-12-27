-- FOLLOW-UP: OLD ARREARS (owner, Past dues showing "Slowing · skipped 2 dues" for a loan behind since three years:
-- "We need status to differentiate 3 years before dues - current active dues. The highlighted status is misguiding. It
-- is NPA and he won't pay anymore"). rpt_followup gets the code OLD: some receipt lately (so not Stopped / Never paid), but
-- the OLDEST UNPAID DUE is older than the workspace NPA days (Settings > Loans, default 90): a recovery case, not a loan
-- that is "paying" or "slowing". It sorts with Stopped (worst first). The screen (web/followup.js) shows how old the
-- arrears are ("Old arrears · 2y 10m"), also on Stopped / Never paid. Only the function changes; no data. A follow-up
-- "cleared" mark saved for the old code (Slowing / Paying) no longer hides such a loan (the clear is kept per code).
-- Safe to re-run.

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
         coalesce(m.mode = 'NPA', false) or (m.mode is null and z.oldest is not null and p_ason - z.oldest > nd),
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
