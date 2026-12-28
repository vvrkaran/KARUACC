-- WEEKLY MONITORING PER LOAN, TWO TABS (owner, 28/12/2026: "Weekly monitoring 2 tabs - a due this week & Rest"; Rest =
-- "any old loans started paying recently" and loans picked by hand). dues_list now brings in, besides the loans with a due
-- in the week and the ones moved to Weekly monitoring by hand, every loan with a due before the week still unpaid that
-- has had a receipt within the last N days (new App setting `rpdays`, Settings > Loans > "Paying recently", standard 30;
-- before: only loans whose oldest unpaid due was older than the NPA days). Loans marked NPA stay out (migration 169).
-- LIVE DATA: no rows, columns or settings are changed (the new setting is read with 30 when not saved).
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop',
               'tbcolor', 'tbhead', 'tbcursor', 'tbtotal', 'tbbar', 'tbframe', 'dcorder', 'bsside', 'plside', 'lang', 'backclr',
               'mkdate', 'mkdup', 'mkover', 'mkbook', 'nrbold', 'nrsize', 'collgap', 'ppdays', 'shortpct', 'shortcap', 'fugrace', 'duewk', 'odword', 'rpdays']
$$;

create or replace function rp_days(p_company uuid) returns integer
language sql stable security definer set search_path = public as $$
  select least(120, greatest(7, coalesce((select case when w.app_settings->>'rpdays' ~ '^[0-9]{1,3}$' then (w.app_settings->>'rpdays')::integer end
                                          from companies c join workspaces w on w.id = c.workspace_id where c.id = p_company), 30)))
$$;
revoke all on function rp_days(uuid) from public;
revoke all on function rp_days(uuid) from authenticated;

create or replace function dues_list(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, expect_on date, carried boolean, added boolean, amount numeric, to_pay numeric,
              customer text, party_code text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, state text, paid_week numeric, cheque_no text, cheque_bank text, note text, by_name text, at timestamptz,
              overdue numeric, last_due date, balance numeric, descr text, pr_name text, left_now numeric, nc_on date, pp_count integer, pays jsonb, col_amt numeric, ready_amt numeric, short numeric, by_past boolean,
              together boolean, wlist text, oa boolean)
language plpgsql stable security definer set search_path = public as $$
declare nd integer; rp integer := rp_days(p_company); nl text := current_setting('enable_nestloop');
begin
  perform 1 from report_companies(p_company, false);     -- access check
  nd := npa_days(p_company);     -- 163: read once (it was read for every loan)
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
  pick1 as (select pb.*, false tg from pickb pb where pb.loan_id not in (select wl.loan_id from wl where wl.list = 'NPA' union all select k.loan_id from loan_npa_marks k where k.mode = 'NPA') or pb.loan_id in (select pp.loan_id from pp)),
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
            and not exists (select 1 from loan_npa_marks k where k.loan_id = u.loan_id and k.mode = 'NPA')),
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
              and (c.loan_id not in (select wl.loan_id from wl where wl.list = 'NPA' union all select k.loan_id from loan_npa_marks k where k.mode = 'NPA') or c.loan_id in (select pp.loan_id from pp))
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

