-- NPA BY CLOSING DATE + THE MARK, AND LOAN HEALTH (owner, 29/12/2026, after talking with the clients: "go back to NPA logic
-- by Loan Closing date ... so it will be dynamic"; then "NPA: auto by 150 days + Marked by user"; the groups: "A. Live
-- (closing date not passed) B. Arrears (closing date passed 1 to 150 days) C. NPA (more than 150)"; "B1: Paying - weekly
-- average - number of dues order, B2: Not paying (same for NPA)").
--   NPA (every report): a RUNNING loan (balance left) is NPA when it is MARKED NPA by hand (loan_npa_marks, as since 169),
--   OR its CLOSING DATE (the last due) is more than the NPA days (Settings, per workspace) before the as-on date: it
--   becomes NPA by itself and stays NPA until the balance is paid (the closing date does not move). "Back to Live" takes
--   a hand mark off only.
--   loan_npa, rpt_followup, dues_list, week_summary, week_facts, week_due_customers, npa_wo_list follow it (npa_wo_list:
--   npa_mode 'AUTO' = NPA by itself; no more "Suggested"), loan_writeoff (an NPA-by-itself loan can be written off); the functions that call loan_npa follow by themselves
--   (rpt_loan_npa, forecast, due list, write-off, Loan status Show Live / NPA ...).
--   rpt_loan_health(company, ason): every running loan (not written off) with its group A / B / C and sub-group:
--     A Live (closing date on or after the date): A1 no due behind / A2 one due behind / A3 two or more
--     B Arrears (closing date passed 1 .. NPA days) and not marked: B1 paying (a receipt after the closing date) / B2 not
--     C NPA (marked, or closing date passed more than the NPA days): C1 paying / C2 not paying
--   with paid after the closing date, receipts, weekly average (paid after closing / weeks since closing), pending dues.
-- LIVE DATA: no rows, columns or settings change (the marks stay as they are). On the day this goes live, running loans
-- whose closing date is more than the NPA days ago become NPA in every report without being marked.
-- LOAD: loan_npa reads the last due per loan once more (measured 0.2 s on 12,000 made-up loans); dues_list works the NPA
-- loans out once per call. Safe to re-run.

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
  -- 159: the last receipt (none: counted from the oldest unpaid due, i.e. the first due)
  l as (select lo.id, r.loan_amount - coalesce(cs.tot, 0) bal, case when coalesce(cs.tot, 0) > 0 then cs.last end last
          from loan_rpt_loans(p_company) r join loans lo on lo.id = r.id left join cs on cs.loan_id = r.id
         where lo.loan_date <= p_ason),
  n as (select npa_days(p_company) d),
  -- 180: the closing date = the loan's last due
  ld as (select d.loan_id, max(d.due_date) last from d group by d.loan_id)
  select l.id,
         -- 159 NPA = balance left, a due unpaid, and NO PAYMENT for more than the NPA days
         -- 180 NPA = MARKED NPA, or the closing date (last due) more than the NPA days before the date (automatic, by itself)
         coalesce(m.mode = 'NPA', false) or coalesce(ld.last + n.d < p_ason, false),
         m.mode,
         case when m.mode = 'NPA' then m.set_at::date when ld.last + n.d < p_ason then ld.last + n.d + 1 end,
         od.oldest, l.bal
    from l cross join n
    left join od on od.loan_id = l.id
    left join ld on ld.loan_id = l.id
    left join loan_npa_marks m on m.loan_id = l.id and m.set_at::date <= p_ason
   where l.bal > 0
$$;
revoke all on function loan_npa(uuid, date) from public;
revoke all on function loan_npa(uuid, date) from authenticated;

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
                    -- 157 / 159 OLD ARREARS: the oldest unpaid due is older than the NPA days, but a payment came within the
                    -- NPA days (so not NPA): a recovery case, not "paying" / "slowing" / "stopped"
                    when y.since is not null and p_ason - y.since > nd and p_ason - y.last <= nd then 'OLD'
                    when y.since is not null and y.quiet > 2 * y.per + gr then 'STOPPED'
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
         -- 159: the same rule as loan_npa: a due unpaid and no payment for more than the NPA days (never paid: from the oldest due)
         coalesce(m.mode = 'NPA', false) or coalesce(z.last_due + nd < p_ason, false),   -- 180: marked, or closing date + NPA days passed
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

create or replace function dues_list(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, expect_on date, carried boolean, added boolean, amount numeric, to_pay numeric,
              customer text, party_code text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, state text, paid_week numeric, cheque_no text, cheque_bank text, note text, by_name text, at timestamptz,
              overdue numeric, last_due date, balance numeric, descr text, pr_name text, left_now numeric, nc_on date, pp_count integer, pays jsonb, col_amt numeric, ready_amt numeric, short numeric, by_past boolean,
              together boolean, wlist text, oa boolean)
language plpgsql stable security definer set search_path = public as $$
declare nd integer; v_npa uuid[]; rp integer := rp_days(p_company); nl text := current_setting('enable_nestloop');
begin
  perform 1 from report_companies(p_company, false);     -- access check
  nd := npa_days(p_company);     -- 163: read once (it was read for every loan)
  -- 180: the NPA loans as on today (marked, or closing date + NPA days passed), worked out once
  v_npa := array(select x.loan_id from loan_npa(p_company, current_date) x where x.npa);
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 31 then raise exception 'Choose at most a month'; end if;
  -- 163: the planner thinks each step gives a few rows (functions read as tables), so it chose row-by-row (nested
  -- loop) comparisons that grow with dues x dues on a big company (minutes); hash matching gives the same answer and
  -- stays fast. Only for this query (the sign-in / access checks above need nested loops), set back after it.
  perform set_config('enable_nestloop', 'off', true);
  return query
  -- al: before the week (which dues are on the list); nw: AS ON NOW (today, or the week's end for a later week), the
  -- receipts paying the OLDEST dues first, exactly as Loan detail and the accounts do
  -- 164 ONE PASS: the receipts are read once (rc) and the dues once; what they have paid on each due is worked out for
  -- both dates (before the week: al; as on now: nw) from the same rows, exactly as loan_due_alloc does (oldest due
  -- first, the short tolerance of migration 144) but without its paid-on dates, which this list does not use
  with rc as (select x.loan_id, x.coll_date, x.amount from loan_rpt_colls(p_company, greatest(current_date, p_to)) x),
  tl as (select coalesce((select t.pct from loan_tol(p_company) t), 0) pct, coalesce((select t.cap from loan_tol(p_company) t), 0) cap),
  tt as (select rc.loan_id, coalesce(sum(rc.amount) filter (where rc.coll_date <= p_from - 1), 0) t_al, sum(rc.amount) t_nw
           from rc group by rc.loan_id),
  du as (select x.loan_id, x.due_no, x.due_date, x.amount from loan_rpt_dues(p_company, null) x),
  -- only the loans NOT fully paid before the week (a loan paid off earlier has nothing to show here; one paid off
  -- during the week still shows, as Posted)
  op as (select s.loan_id from (select du.loan_id, sum(du.amount) tot from du group by du.loan_id) s
           left join tt on tt.loan_id = s.loan_id
          where s.tot > coalesce(tt.t_al, 0)),
  d0 as (select x.loan_id, x.due_no, x.due_date, x.amount, sum(x.amount) over (partition by x.loan_id order by x.due_no) cum,
                x.due_no = max(x.due_no) over (partition by x.loan_id) lst, l.loan_date
           from du x join op on op.loan_id = x.loan_id join loans l on l.id = x.loan_id
          where l.loan_date <= greatest(current_date, p_to)),
  dd as (select d0.loan_id, d0.due_no, d0.due_date, d0.amount, d0.cum, d0.loan_date,
                case when d0.lst or tl.pct <= 0 then 0 else round(least(d0.amount * tl.pct / 100, tl.cap), 2) end tol,
                coalesce(tt.t_al, 0) t_al, coalesce(tt.t_nw, 0) t_nw
           from d0 cross join tl left join tt on tt.loan_id = d0.loan_id),
  al as (select dd.loan_id, dd.due_no, dd.due_date, dd.amount,
                greatest(0, least(dd.amount, dd.t_al - (dd.cum - dd.amount)))::numeric paid,
                case when dd.tol > 0 and dd.t_al >= dd.cum - dd.tol and dd.t_al < dd.cum
                     then (dd.amount - greatest(0, least(dd.amount, dd.t_al - (dd.cum - dd.amount))))::numeric else 0::numeric end short
           from dd where dd.loan_date <= p_from - 1),
  nw as (select dd.loan_id, dd.due_no, dd.due_date, dd.amount,
                greatest(0, least(dd.amount, dd.t_nw - (dd.cum - dd.amount)))::numeric paid,
                case when dd.tol > 0 and dd.t_nw >= dd.cum - dd.tol and dd.t_nw < dd.cum
                     then (dd.amount - greatest(0, least(dd.amount, dd.t_nw - (dd.cum - dd.amount))))::numeric else 0::numeric end short
           from dd),
  a as (select * from al where al.paid + al.short < al.amount),
  -- per loan, AS ON NOW: overdue = dues dated before the week still unpaid (so Overdue + To pay = Loan detail's Pending),
  -- the balance, the last due (the closing date)
  lt as (select nw.loan_id, sum(case when nw.due_date < p_from then nw.amount - nw.paid else 0 end) od,
                sum(nw.amount - nw.paid) bal, max(nw.due_date) last,
                sum(nw.short) short from nw group by nw.loan_id),          -- the tolerated short as on now (migration 144)
  m as (select * from due_list_marks k where k.company_id = p_company),
  c as (select a.*, m.added mk_added, m.expect_on mk_on, m.status mk_status, m.cheque_no, m.cheque_bank, m.note, m.updated_by, m.updated_at, m.nc_on, m.pp_count, coalesce(m.by_past, false) mk_by_past,
               coalesce(m.expect_on, a.due_date) show_on
          from a left join m on m.loan_id = a.loan_id and m.due_no = a.due_no),
  pick0 as (select c.* from c
            where (c.show_on between p_from and p_to)                                              -- expected in the week
               or (c.due_date between p_from and p_to and c.mk_on > p_to)                          -- rescheduled after it
               or (c.show_on < p_from and (c.mk_added or c.mk_on is not null) and c.mk_status = 'OPEN')   -- carried
               -- 141: a due marked Not collected stays on every later week until it is paid or postponed
               or (c.show_on < p_from and c.mk_status = 'NOT_COLLECTED' and coalesce(c.nc_on, p_from) <= p_to)),
  -- 156 PROMISE BROKEN: an old due moved in from Past dues leaves the weekly list when it missed 2 weeks (the list's week starts
  -- more than 7 days after its expected date) or was postponed twice; it goes back to Past dues for a new decision
  pickb as (select pk.* from pick0 pk
            where not (pk.mk_by_past and coalesce(pk.mk_status, 'OPEN') <> 'CHEQUE' and (p_from > pk.show_on + 7 or coalesce(pk.pp_count, 0) >= 2))),
  -- 161 THE THREE LISTS: a loan moved by hand (loan_work_list: WEEKLY / PAST / NPA); NPA - Recovery by hand leaves this list
  wl as (select w.loan_id, w.list from loan_work_list w where w.company_id = p_company),
  -- 167 PENDING POST: loans with a payment cleared on the Dues list (collected / realised) not posted in Collections yet;
  -- their dues stay in (even moved to NPA – Recovery by hand) whatever list the loan is on, so Collections can load the
  -- payment (the Dues list screen still shows them on their own tab)
  pp as (select distinct q.loan_id from due_payments q left join collections x on x.due_pay_id = q.id
          where q.company_id = p_company and q.status = 'CLEARED' and x.id is null),
  pick1 as (select pb.*, false tg from pickb pb where pb.loan_id not in (select wl.loan_id from wl where wl.list = 'NPA' union all select unnest(v_npa)) or pb.loan_id in (select pp.loan_id from pp)),
  -- Old arrears (not NPA, the oldest unpaid due older than the NPA days) start in Weekly monitoring (owner) unless moved
  -- 163 SPEED: Old arrears from what this query already has (the dues as on now and ONE read of the receipts), instead
  -- of the whole NPA report: the oldest unpaid due (as on today) older than the NPA days, a receipt within them, not
  -- marked NPA by hand (same rule as loan_npa)
  -- 165: as on the SAME day as the screen's loan states (rpt_followup as on the later of today and the week's end), so a
  -- loan that becomes NPA by the week's end is not taken as Old arrears for next week
  -- 170 PAYING RECENTLY (owner: "Weekly monitoring 2 tabs - a due this week & Rest"; Rest = old arrears paying): a due
  -- dated before the week still unpaid AND a receipt within the last N days (Settings > Loans > "Paying recently", rp_days,
  -- standard 30), not marked NPA; the loan joins Weekly monitoring (the screen puts it on the Rest tab when it has no due
  -- in the week)
  oa as (select u.loan_id
           from (select nw.loan_id from nw
                  where nw.due_date < p_from and nw.amount > 0 and nw.paid + nw.short < nw.amount group by nw.loan_id) u
           join (select rc.loan_id, max(rc.coll_date) last from rc where rc.coll_date <= greatest(current_date, p_to) and rc.amount > 0 group by rc.loan_id) lr on lr.loan_id = u.loan_id
          where greatest(current_date, p_to) - lr.last <= rp
            and not (u.loan_id = any (v_npa))),
  -- the loans on Weekly monitoring: a due this week (NPA or not), moved here by hand, or Old arrears not moved elsewhere
  ws as (select pick1.loan_id from pick1
         union select wl.loan_id from wl where wl.list = 'WEEKLY'
         union select oa.loan_id from oa where oa.loan_id not in (select wl.loan_id from wl)
         union select pp.loan_id from pp),
  -- TOGETHER (owner: "any due under weekly monitoring with existing past dues always to be in Weekly monitoring with some
  -- symbol, together"): every older unpaid due of those loans joins the list (marked together)
  pick as (select * from pick1
           union all
           select c.*, true from c
            where c.due_date < p_from and c.loan_id in (select ws.loan_id from ws)
              and (c.loan_id not in (select wl.loan_id from wl where wl.list = 'NPA' union all select unnest(v_npa)) or c.loan_id in (select pp.loan_id from pp))
              and not exists (select 1 from pick1 where pick1.loan_id = c.loan_id and pick1.due_no = c.due_no)),
  -- the payments of the listed dues (migration 142), each with the Collections day it is on (posted_on)
  py as (select q.loan_id, q.due_no,
                jsonb_agg(jsonb_build_object('id', q.id, 'mode', q.mode, 'cheque_no', q.cheque_no, 'bank', q.bank, 'amount', q.amount, 'status', q.status,
                          'status_on', q.status_on, 'ledger_id', q.ledger_id, 'note', q.note, 'bounces', q.bounces, 'posted_on', x.coll_date, 'by', q.collected_by) order by q.created_at) pays,
                sum(case when q.status = 'CLEARED' then q.amount else 0 end) col_amt,
                sum(case when q.status = 'CLEARED' and x.coll_date is null then q.amount else 0 end) ready_amt
           from due_payments q left join collections x on x.due_pay_id = q.id
          where q.company_id = p_company and (q.loan_id, q.due_no) in (select pick.loan_id, pick.due_no from pick)
          group by q.loan_id, q.due_no),
  ph as (select distinct g.loan_id from agent_collections g
          where g.company_id = p_company and g.coll_date between p_from and p_to and g.status in ('WAITING', 'APPROVED')
            and g.loan_id in (select pick.loan_id from pick)),
  -- what the receipts have paid on THIS due as on now (oldest first); a receipt that went to older dues is not counted here
  cv0 as (select pick.*, coalesce(nw.paid, pick.paid) paid_now, coalesce(nw.short, 0) short_now
           from pick left join nw on nw.loan_id = pick.loan_id and nw.due_no = pick.due_no),
  -- THIS WEEK'S RECEIPTS PAY THIS WEEK'S DUES FIRST (migration 146, owner: "current payment going to an old due; in reality
  -- he is paying at least"): the money received in the week covers the week's dues of the loan (oldest of them first);
  -- only the rest goes to the older dues (they show in the Past dues list). The books still pay the oldest due first.
  wk as (select c.loan_id, sum(c.amount) amt from rc c
          where c.coll_date between p_from and p_to and due_wk(p_company) group by c.loan_id),
  cv as (select cv0.*,
                case when cv0.due_date between p_from and p_to then
                  least(greatest(0, cv0.amount - cv0.paid), greatest(0, coalesce(wk.amt, 0) - coalesce(sum(case when cv0.due_date between p_from and p_to then greatest(0, cv0.amount - cv0.paid) else 0 end)
                        over (partition by cv0.loan_id order by cv0.due_no rows between unbounded preceding and 1 preceding), 0)))
                else 0 end wk_paid
           from cv0 left join wk on wk.loan_id = cv0.loan_id)
  select cv.loan_id, cv.due_no, cv.due_date, cv.mk_on, cv.show_on < p_from, coalesce(cv.mk_added, false), cv.amount, (cv.amount - cv.paid)::numeric,
         p.name, p.code, p.phone, ln.name, l.loan_date, l.frequency, l.every_days, l.n_dues, r.loan_amount,
         -- POSTED (shown "Posted": the week's saved Collections lines cover the due in full) comes FIRST, so a cheque or a
         -- not-collected mark that was then posted reads Posted (owner: "Posted full fills the line")
         case when cv.paid_now + cv.short_now >= cv.amount then 'COLLECTED'
              -- ADJUSTED (switch duewk = week; owner: "make this status different instead of Posted"): the week's money
              -- covers the due here, but the books (oldest first, Loan detail) put it on an older due
              when cv.paid + cv.wk_paid + cv.short_now >= cv.amount then 'ADJUSTED'
              when cv.mk_status = 'NOT_COLLECTED' and coalesce(cv.nc_on, p_from) >= p_from then 'NOT_COLLECTED'   -- marked in this week
              when cv.mk_status = 'CHEQUE' then 'CHEQUE'
              when cv.show_on > p_to then 'POSTPONED'
              when ph.loan_id is not null then 'PHONE'
              when cv.paid_now > cv.paid then 'PART'
              when cv.wk_paid > 0 then 'PART_ADJ'
              else 'OPEN' end,
         greatest(cv.paid_now - cv.paid, cv.wk_paid)::numeric, cv.cheque_no, cv.cheque_bank, cv.note,
         (select coalesce(u.name, u.login_name) from app_users u where u.user_id = cv.updated_by limit 1), cv.updated_at,
         (coalesce(lt.od, 0) + greatest(0, sum(case when cv.due_date between p_from and p_to then cv.wk_paid - (cv.paid_now - cv.paid) else 0 end) over (partition by cv.loan_id)))::numeric, lt.last, coalesce(lt.bal, 0)::numeric, ld.descr, ld.pr_name,
         -- what is still left on the due as on now: a part payment's rest
         greatest(0, cv.amount - greatest(cv.paid_now, cv.paid + cv.wk_paid))::numeric,
         case when cv.mk_status = 'NOT_COLLECTED' then cv.nc_on end, coalesce(cv.pp_count, 0),
         coalesce(py.pays, '[]'::jsonb), coalesce(py.col_amt, 0)::numeric, coalesce(py.ready_amt, 0)::numeric,
         coalesce(lt.short, 0)::numeric, cv.mk_by_past, cv.tg, (select wl.list from wl where wl.loan_id = cv.loan_id),
         cv.loan_id in (select oa.loan_id from oa)          -- 167: Old arrears by the rule (Collections: Weekly monitoring only)
    from cv join loans l on l.id = cv.loan_id
    join loan_rpt_loans(p_company) r on r.id = l.id
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join ph on ph.loan_id = cv.loan_id
    left join lt on lt.loan_id = cv.loan_id
    left join py on py.loan_id = cv.loan_id and py.due_no = cv.due_no
    left join loan_dues ld on ld.loan_id = cv.loan_id and ld.due_no = cv.due_no
   order by cv.show_on, ln.name nulls last, p.name, l.loan_date, cv.due_no;
  perform set_config('enable_nestloop', nl, true);
end $$;
revoke execute on function dues_list(uuid, date, date) from public;
grant execute on function dues_list(uuid, date, date) to authenticated;

create or replace function week_summary(p_company uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; pe date := p_from - 1; g jsonb := loan_grace_days(p_company);
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can see this' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'Choose a week'; end if;
  with
  wo as (select w.loan_id from loan_writeoffs w join loans l on l.id = w.loan_id where l.company_id = p_company and w.wo_date <= p_to),
  hl as (select l.id, l.loan_amount, l.loan_date, l.party_id, l.frequency, l.every_days, loan_grace_of(g, l.frequency, l.every_days) gd from loans l
          where l.company_id = p_company and l.parent_id is null and l.loan_date <= p_to and l.id not in (select loan_id from wo)),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last,
                sum(c.amount) filter (where c.coll_date >= p_from) wk
           from collections c where c.company_id = p_company and c.coll_date <= p_to group by c.loan_id),
  a1 as (select * from loan_due_alloc(p_company, p_to)),
  a0 as (select * from loan_due_alloc(p_company, pe)),
  -- 176 GRACE: a due counts as missed on a day only when it is more than the loan type's grace days old then
  m1 as (select a.loan_id, count(*) filter (where a.due_date + hl.gd <= p_to and (a.paid_on is null or a.paid_on > p_to)) n from a1 a join hl on hl.id = a.loan_id group by a.loan_id),
  m0 as (select a.loan_id, count(*) filter (where a.due_date + hl.gd <= pe and (a.paid_on is null or a.paid_on > pe)) n from a0 a join hl on hl.id = a.loan_id group by a.loan_id),
  run as (select hl.id, hl.party_id, hl.loan_date, hl.loan_amount, hl.frequency, hl.every_days, (hl.loan_amount - coalesce(cs.tot, 0)) bal, cs.last, coalesce(cs.wk, 0) wk,
                 coalesce(m1.n, 0) n1, coalesce(m0.n, 0) n0, (nm.loan_id is not null) npa
            from hl left join cs on cs.loan_id = hl.id left join m1 on m1.loan_id = hl.id left join m0 on m0.loan_id = hl.id
            left join (select x.loan_id from loan_npa(p_company, greatest(current_date, p_to)) x where x.npa) nm on nm.loan_id = hl.id
           where hl.loan_amount - coalesce(cs.tot, 0) > 0),
  bk as (select case when npa then 'npa' when n1 = 0 then 'b0' when n1 = 1 then 'b1' when n1 = 2 then 'b2' else 'b3' end b,
                count(*) n, sum(bal) bal,
                count(*) filter (where (case when npa then 'npa' when n0 = 0 then 'b0' when n0 = 1 then 'b1' when n0 = 2 then 'b2' else 'b3' end)
                                       = (case when npa then 'npa' when n1 = 0 then 'b0' when n1 = 1 then 'b1' when n1 = 2 then 'b2' else 'b3' end)) same
           from run group by 1),
  bp as (select case when npa then 'npa' when n0 = 0 then 'b0' when n0 = 1 then 'b1' when n0 = 2 then 'b2' else 'b3' end b, count(*) n
           from run where loan_date <= pe group by 1),
  lst as (select run.*, p.name pname, nullif(p.phone, '') ph, ln.name lname
            from run join parties p on p.id = run.party_id left join lines ln on ln.id = p.line_id)
  select jsonb_build_object(
    'due', (select coalesce(sum(a.amount), 0) from a1 a join hl on hl.id = a.loan_id where a.due_date between p_from and p_to),
    'paid_due', (select coalesce(sum(a.paid), 0) from a1 a join hl on hl.id = a.loan_id where a.due_date between p_from and p_to),
    'collected', (select coalesce(sum(c.amount), 0) from collections c where c.company_id = p_company and c.coll_date between p_from and p_to),
    'receipts', (select count(*) from collections c where c.company_id = p_company and c.coll_date between p_from and p_to),
    'lent_n', (select count(*) from loans l where l.company_id = p_company and l.parent_id is null and l.loan_date between p_from and p_to),
    'lent', (select coalesce(sum(l.loan_amount), 0) from loans l where l.company_id = p_company and l.parent_id is null and l.loan_date between p_from and p_to),
    'next_due', (select coalesce(sum(a.amount - a.paid), 0) from a1 a join hl on hl.id = a.loan_id where a.due_date between p_to + 1 and p_to + 7),
    'running', (select count(*) from run), 'balance', (select coalesce(sum(bal), 0) from run),
    'buckets', (select coalesce(jsonb_object_agg(bk.b, jsonb_build_object('n', bk.n, 'bal', bk.bal, 'prev', coalesce(bp.n, 0))), '{}') from bk left join bp on bp.b = bk.b),
    'buckets_prev_only', (select coalesce(jsonb_object_agg(bp.b, bp.n), '{}') from bp where bp.b not in (select b from bk)),
    'slipping', (select coalesce(jsonb_agg(jsonb_build_object('loan_id', id, 'customer', pname, 'line', lname, 'phone', ph, 'loan_date', loan_date,
                   'loan_amount', loan_amount, 'frequency', frequency, 'every_days', every_days, 'missed', n1, 'balance', bal, 'last_paid', last) order by bal desc), '[]')
                 from lst where not coalesce(npa, false) and n1 >= 2 and n0 < 2 and loan_date <= pe),
    'back', (select coalesce(jsonb_agg(jsonb_build_object('loan_id', id, 'customer', pname, 'line', lname, 'phone', ph, 'loan_date', loan_date,
                   'loan_amount', loan_amount, 'frequency', frequency, 'every_days', every_days, 'missed', n1, 'was', n0, 'paid', wk, 'balance', bal, 'last_paid', last) order by wk desc), '[]')
                 from lst where n0 >= 1 and n1 < n0 and wk > 0)
  ) into r;
  return r;
end $$;
revoke all on function week_summary(uuid, date, date) from public, anon;
grant execute on function week_summary(uuid, date, date) to authenticated;

create or replace function week_facts(p_company uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; pe date := p_from - 1; td date := greatest(current_date, p_to);
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can see this' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'Choose a week'; end if;
  with
  wo as (select w.loan_id from loan_writeoffs w join loans l on l.id = w.loan_id where l.company_id = p_company and w.wo_date <= td),
  -- 178: loans MARKED NPA (by today; owner: "NPA - which we are not monitoring"; "For second question give 2 tabs: NPA and
  -- Live"): kept in the open list with npa = true (the page shows them on its own tab), left out of every other figure
  np as materialized (select x.loan_id from loan_npa(p_company, td) x where x.npa),   -- 180: marked, or closing date + NPA days passed
  hl as (select l.id, l.loan_amount, l.loan_date, l.party_id, l.frequency, l.every_days, l.n_dues, l.first_due from loans l
          where l.company_id = p_company and l.parent_id is null and l.loan_date <= td and l.id not in (select loan_id from wo)),
  lv as (select hl.id from hl where hl.id not in (select loan_id from np)),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last,
                coalesce(sum(c.amount) filter (where c.coll_date <= pe), 0) tot0,
                coalesce(sum(c.amount) filter (where c.coll_date <= p_to), 0) tot1,
                coalesce(sum(c.amount) filter (where c.coll_date > p_to), 0) aft
           from collections c where c.company_id = p_company and c.coll_date <= td group by c.loan_id),
  -- each allocation worked out ONCE on its own (materialized), then joined: joined inside, the planner ran it far slower
  r1 as materialized (select * from loan_due_alloc(p_company, p_to)),
  rn as materialized (select * from loan_due_alloc(p_company, td)),
  a1 as (select a.* from r1 a join hl on hl.id = a.loan_id where a.due_date <= p_to and a.paid + a.short < a.amount),
  an as (select a.* from rn a join hl on hl.id = a.loan_id where a.due_date <= p_to and a.paid + a.short < a.amount),
  u1 as (select loan_id, min(due_date) oldest, count(*)::int n, sum(amount - paid) amt, (array_agg(amount order by due_no))[1] due_amt from a1 group by loan_id),
  un as (select loan_id, count(*)::int n, sum(amount - paid) amt from an group by loan_id),
  -- a loan that owes something TODAY (a due on or before today not fully paid): only those can be "not paying"
  ow as (select a.loan_id, count(*)::int n, sum(a.amount - a.paid) amt, min(a.due_date) oldest, (array_agg(a.amount order by a.due_no))[1] due_amt from rn a
          where a.due_date <= td and a.paid + a.short < a.amount group by a.loan_id),
  -- 179: the last receipt day's amount, only for the loans of the lists (owner: "since last payment days, due vs paid: '149 days (03/08)', '(1.5L) 2.5L'")
  lpd as (select c.loan_id, c.coll_date, sum(c.amount) amt from collections c where c.company_id = p_company and c.coll_date <= td
                and c.loan_id in (select loan_id from u1 union select loan_id from ow) group by c.loan_id, c.coll_date),
  lpa as (select distinct on (lpd.loan_id) lpd.loan_id, lpd.amt from lpd order by lpd.loan_id, lpd.coll_date desc),
  lx as (select hl.*, p.name pname, nullif(p.phone, '') ph, ln.name lname, coalesce(cs.tot, 0) tot, cs.last, coalesce(cs.tot0, 0) tot0,
                coalesce(cs.tot1, 0) tot1, coalesce(cs.aft, 0) aft, (hl.id in (select loan_id from np)) npa
           from hl join parties p on p.id = hl.party_id left join lines ln on ln.id = p.line_id
           left join cs on cs.loan_id = hl.id)
  , lz as (select lx.*, lpa.amt last_amt from lx left join lpa on lpa.loan_id = lx.id)
  select jsonb_build_object(
    'today', td,
    -- 178 card 1 with receipts to TODAY (owner: "Count receipts to today"): the week's dues and how much of them is paid now
    'due_wk', (select coalesce(sum(a.amount), 0) from rn a join lv on lv.id = a.loan_id where a.due_date between p_from and p_to),
    'paid_now', (select coalesce(sum(a.paid + a.short), 0) from rn a join lv on lv.id = a.loan_id where a.due_date between p_from and p_to),
    'paid_wk', (select coalesce(sum(a.paid + a.short), 0) from r1 a join lv on lv.id = a.loan_id where a.due_date between p_from and p_to),
    'npa_n', (select count(*) from loans l join np on np.loan_id = l.id left join cs on cs.loan_id = l.id
               where l.parent_id is null and l.id not in (select loan_id from wo) and l.loan_amount - coalesce(cs.tot, 0) > 0),
    'npa_bal', (select coalesce(sum(l.loan_amount - coalesce(cs.tot, 0)), 0) from loans l join np on np.loan_id = l.id left join cs on cs.loan_id = l.id
               where l.parent_id is null and l.id not in (select loan_id from wo) and l.loan_amount - coalesce(cs.tot, 0) > 0),
    'open', (select coalesce(jsonb_agg(jsonb_build_object('loan_id', lx.id, 'customer', lx.pname, 'phone', lx.ph, 'line', lx.lname,
                  'loan_date', lx.loan_date, 'loan_amount', lx.loan_amount, 'frequency', lx.frequency, 'every_days', lx.every_days, 'n_dues', lx.n_dues,
                  'oldest', u1.oldest, 'days', p_to - u1.oldest, 'in_week', u1.oldest >= p_from, 'dues_wk', u1.n, 'unpaid_wk', u1.amt,
                  'paid_after', lx.aft, 'dues_now', coalesce(un.n, 0), 'unpaid_now', coalesce(un.amt, 0),
                  'balance', lx.loan_amount - lx.tot, 'last_paid', lx.last, 'last_amt', lx.last_amt, 'due_amt', u1.due_amt,
                  'npa', coalesce(lx.npa, false)) order by u1.oldest, lx.pname), '[]')
               from u1 join lz lx on lx.id = u1.loan_id left join un on un.loan_id = u1.loan_id
              where lx.loan_amount - lx.tot1 > 0),
    'quiet', (select coalesce(jsonb_agg(jsonb_build_object('loan_id', lx.id, 'customer', lx.pname, 'phone', lx.ph, 'line', lx.lname,
                  'loan_date', lx.loan_date, 'loan_amount', lx.loan_amount, 'frequency', lx.frequency, 'every_days', lx.every_days, 'n_dues', lx.n_dues,
                  'last_paid', lx.last, 'days', td - coalesce(lx.last, lx.loan_date), 'balance', lx.loan_amount - lx.tot,
                  'dues_now', ow.n, 'unpaid_now', ow.amt, 'oldest', ow.oldest, 'last_amt', lx.last_amt, 'due_amt', ow.due_amt,
                  'npa', coalesce(lx.npa, false)) order by coalesce(lx.last, lx.loan_date), lx.pname), '[]')
               from lz lx join ow on ow.loan_id = lx.id where not lx.npa and lx.loan_amount - lx.tot > 0 and coalesce(lx.last, lx.loan_date) <= td - 15),
    'closed_n', (select count(*) from lx where not lx.npa and lx.loan_date <= p_to and lx.tot1 >= lx.loan_amount and lx.tot0 < lx.loan_amount),
    'closed_amt', (select coalesce(sum(lx.loan_amount), 0) from lx where not lx.npa and lx.loan_date <= p_to and lx.tot1 >= lx.loan_amount and lx.tot0 < lx.loan_amount),
    'bal_prev', (select coalesce(sum(lx.loan_amount - lx.tot0), 0) from lx where not lx.npa and lx.loan_date <= pe and lx.loan_amount - lx.tot0 > 0),
    'bal_now', (select coalesce(sum(lx.loan_amount - lx.tot1), 0) from lx where not lx.npa and lx.loan_date <= p_to and lx.loan_amount - lx.tot1 > 0)
  ) into r;
  return r;
end $$;
revoke all on function week_facts(uuid, date, date) from public, anon;
grant execute on function week_facts(uuid, date, date) to authenticated;

create or replace function week_due_customers(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, customer text, line text, phone text, loan_date date, loan_amount numeric, frequency text, every_days integer,
              n_due integer, due numeric, paid numeric, balance numeric, last_paid date, in_grace boolean, grace integer)
language plpgsql stable security definer set search_path = public as $$
declare td date := greatest(current_date, p_to);
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can see this' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'Choose a week'; end if;
  return query
  with
  wo as (select w.loan_id from loan_writeoffs w join loans l on l.id = w.loan_id where l.company_id = p_company and w.wo_date <= td),
  np as materialized (select x.loan_id from loan_npa(p_company, td) x where x.npa),   -- 180: marked, or closing date + NPA days passed
  hl as (select l.id, l.loan_amount, l.loan_date, l.party_id, l.frequency, l.every_days from loans l
          where l.company_id = p_company and l.parent_id is null and l.loan_date <= p_to and l.id not in (select wo.loan_id from wo)
            and l.id not in (select np.loan_id from np)),
  ra as materialized (select * from loan_due_alloc(p_company, td)),
  wk as (select a.loan_id, count(*)::int n, sum(a.amount) due, sum(a.paid + a.short) paid
           from ra a join hl on hl.id = a.loan_id where a.due_date between p_from and p_to group by a.loan_id),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last
           from collections c where c.company_id = p_company and c.coll_date <= td group by c.loan_id)
  select hl.id, p.name::text, ln.name::text, nullif(p.phone, '')::text, hl.loan_date, hl.loan_amount, hl.frequency::text, hl.every_days,
         wk.n, wk.due, wk.paid, hl.loan_amount - coalesce(cs.tot, 0), cs.last, false, 0
    from hl join wk on wk.loan_id = hl.id join parties p on p.id = hl.party_id left join lines ln on ln.id = p.line_id
    left join cs on cs.loan_id = hl.id
   order by wk.due - wk.paid desc, p.name;
end $$;
revoke all on function week_due_customers(uuid, date, date) from public, anon;
grant execute on function week_due_customers(uuid, date, date) to authenticated;

create or replace function npa_wo_list(p_company uuid, p_ason date)
returns table(loan_id uuid, customer text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, closing date, collected numeric, last_paid date, balance numeric, status text,
              npa_mode text, npa_note text, npa_at timestamptz, npa_by text, wo_date date, wo_amount numeric, suggest boolean)
language plpgsql stable security definer set search_path = public as $$
declare a date := coalesce(p_ason, current_date); nd integer;
begin
  perform 1 from report_companies(p_company, false);     -- access check
  nd := npa_days(p_company);
  return query
  with c as (select x.loan_id, sum(x.amount) tot, max(x.coll_date) last from collections x
              where x.company_id = p_company and x.coll_date <= a group by x.loan_id),
  l as (select lo.* from loans lo where lo.company_id = p_company and lo.parent_id is null and lo.loan_date <= a)
  select l.id, p.name::text, ln.name::text, l.loan_date, l.frequency, l.every_days, l.n_dues, l.loan_amount,
         (select d.due_date from loan_dues d where d.loan_id = l.id order by d.due_no desc limit 1),
         coalesce(c.tot, 0)::numeric, c.last, (l.loan_amount - coalesce(c.tot, 0))::numeric, l.status,
         -- 180: AUTO = NPA by itself (closing date more than the NPA days ago), not marked
         case when m.mode = 'NPA' then 'NPA'
              when l.status = 'ACTIVE' and l.loan_amount - coalesce(c.tot, 0) > 0
               and (select d.due_date from loan_dues d where d.loan_id = l.id order by d.due_no desc limit 1) + nd < a then 'AUTO'
              else m.mode end,
         case when m.mode is distinct from 'NPA' and l.status = 'ACTIVE' and l.loan_amount - coalesce(c.tot, 0) > 0
               and (select d.due_date from loan_dues d where d.loan_id = l.id order by d.due_no desc limit 1) + nd < a
              then 'Closing date passed more than ' || nd || ' days ago' else m.note end, m.set_at, (select coalesce(nullif(u.name, ''), u.login_name) from app_users u where u.user_id = m.set_by limit 1)::text,
         w.wo_date, w.amount,
         false   -- 180: no suggestions: a loan past its closing date + NPA days is NPA by itself
    from l join parties p on p.id = l.party_id left join lines ln on ln.id = p.line_id
    left join c on c.loan_id = l.id left join loan_npa_marks m on m.loan_id = l.id left join loan_writeoffs w on w.loan_id = l.id
   where (l.status = 'ACTIVE' and l.loan_amount - coalesce(c.tot, 0) > 0) or m.mode = 'NPA' or w.loan_id is not null   -- not fully paid, or NPA / written off
   order by p.name, l.loan_date;
end $$;
revoke all on function npa_wo_list(uuid, date) from public, anon;
grant execute on function npa_wo_list(uuid, date) to authenticated;

create or replace function loan_writeoff(p_loan uuid, p_date date, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare lo loans; nm text; coll numeric; last_c date; amt numeric; heads jsonb; nar text; lines jsonb; nt text := nullif(left(trim(coalesce(p_reason, '')), 300), '');
        pm loan_npa_marks;
begin
  if current_role_name() is distinct from 'admin' then raise exception 'Only the administrator can write off a loan' using errcode = '42501'; end if;
  select * into lo from loans where id = p_loan and parent_id is null;
  if not found or not can_access_company(lo.company_id) then raise exception 'Loan not found'; end if;
  perform assert_company_feature(lo.company_id, 'loan');
  if nt is null then raise exception 'Type the reason for the write-off'; end if;
  if p_date is null then raise exception 'Enter the write-off date'; end if;
  if p_date < lo.loan_date then raise exception 'The write-off date is before the loan date'; end if;
  if exists (select 1 from loan_writeoffs w where w.loan_id = p_loan) then raise exception 'This loan is already written off'; end if;
  -- 168: a loan is written off only after it was marked NPA (owner, 28/12/2026)
  -- 180: or NPA by itself (closing date more than the NPA days before the write-off date)
  if not exists (select 1 from loan_npa_marks m where m.loan_id = p_loan and m.mode = 'NPA')
     and not exists (select 1 from loan_npa(lo.company_id, p_date) x where x.loan_id = p_loan and x.npa) then
    raise exception 'Mark the loan NPA first (Loan reports > NPA & Write-off)'; end if;
  select coalesce(sum(c.amount), 0), max(c.coll_date) into coll, last_c from collections c where c.loan_id = p_loan;
  if last_c is not null and last_c > p_date then
    raise exception 'The loan has a collection on % after the write-off date. Write it off on or after that day.', to_char(last_c, 'DD/MM/YYYY');
  end if;
  amt := lo.loan_amount - coll;
  if amt <= 0 then raise exception 'Nothing to write off: the loan is fully collected'; end if;
  heads := get_heads(array['loan', 'loan_writeoff']);
  select p.name into nm from parties p where p.id = lo.party_id;
  nar := 'Loan write-off - ' || coalesce(nm, '') || ' - loan of ' || to_char(lo.loan_date, 'DD/MM/YYYY');
  with parts as (
    select lo.company_id co, amt part
    union all
    -- each branch: its share loan less its share of the collections (its own Loan A/C balance for this loan)
    select s.company_id, s.loan_amount - coalesce((select sum(sp.part) from coll_split_parts(null, array[p_loan]) sp where sp.company_id = s.company_id), 0)
      from loans s where s.parent_id = p_loan)
  select coalesce(jsonb_agg(x), '[]') into lines from (
    select jsonb_build_object('company_id', co, 'ledger_id', (heads->>'loan_writeoff')::uuid, 'amount', part, 'narration', nar) x from parts where part <> 0
    union all
    select jsonb_build_object('company_id', co, 'ledger_id', (heads->>'loan')::uuid, 'amount', -part, 'narration', nar) from parts where part <> 0) q;
  perform repost_source(lo.company_id, 'loan', 'wo:' || p_loan::text, p_date, lines);
  select * into pm from loan_npa_marks where loan_id = p_loan;
  insert into loan_writeoffs (loan_id, company_id, wo_date, amount, reason, wo_by, prev_mode, prev_note, prev_by, prev_at)
    values (p_loan, lo.company_id, p_date, amt, nt, auth.uid(), pm.mode, pm.note, pm.set_by, pm.set_at);
  insert into loan_npa_marks (loan_id, mode, note, set_by, set_at) values (p_loan, 'NPA', 'Written off: ' || nt, auth.uid(), p_date::timestamptz)
    on conflict (loan_id) do update set mode = excluded.mode, note = excluded.note, set_by = excluded.set_by, set_at = excluded.set_at;
  insert into loan_npa_log (loan_id, old_mode, new_mode, note, set_by) values (p_loan, pm.mode, 'NPA', 'Written off: ' || nt, auth.uid());
  perform wo_log(p_loan, lo.company_id, 'change', 'Written off · ' || to_char(p_date, 'DD/MM/YYYY') || ' · ' || to_char(amt, 'FM99,99,99,99,990'),
                 jsonb_build_object('write-off', amt, 'date', p_date, 'reason', nt));
  return jsonb_build_object('amount', amt, 'date', p_date);
end $$;
revoke all on function loan_writeoff(uuid, date, text) from public, anon;
grant execute on function loan_writeoff(uuid, date, text) to authenticated;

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
               coalesce(m.mode = 'NPA', false) mk, coalesce(ag.pend_n, 0) pn, coalesce(ag.pend, 0) pd,
               coalesce(cs.tot, 0) tot, r.loan_amount - coalesce(cs.tot, 0) bal, cs.last, la.amt lamt,
               coalesce(af.amt, 0) aft, coalesce(af.n, 0) naf
          from loan_rpt_loans(p_company) r join loans l on l.id = r.id join parties p on p.id = l.party_id
          left join lines ln on ln.id = p.line_id left join ag on ag.loan_id = l.id left join cs on cs.loan_id = l.id
          left join la on la.loan_id = l.id left join af on af.loan_id = l.id
          left join loan_npa_marks m on m.loan_id = l.id and m.set_at::date <= p_ason
         where l.loan_date <= p_ason and l.id not in (select wo.loan_id from wo) and r.loan_amount - coalesce(cs.tot, 0) > 0),
  g as (select x.*, case when x.mk or x.dp > nd then 'C' when x.dp > 0 then 'B' else 'A' end gp from x)
  select g.id, g.nm, g.ph, g.lnm, g.loan_date, g.loan_amount, g.fq, g.every_days, g.n_dues, g.due1, g.last_due, g.dp, g.gp,
         case when g.gp = 'A' then case when g.pn = 0 then 'A1' when g.pn = 1 then 'A2' else 'A3' end
              else g.gp || case when g.naf > 0 then '1' else '2' end end,
         g.mk, g.pn, g.pd::numeric, g.tot::numeric, g.bal::numeric, g.last, g.lamt::numeric, g.aft::numeric, g.naf,
         case when g.dp > 0 then round(g.aft / greatest(g.dp / 7.0, 1), 0) end
    from g
   order by g.gp, g.bal desc;
end $$;
revoke all on function rpt_loan_health(uuid, date) from public, anon;
grant execute on function rpt_loan_health(uuid, date) to authenticated;
