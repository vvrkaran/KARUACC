-- NPA = THE HAND MARK ONLY (owner, 28/12/2026: "the client agreed to manually mark NPA, so NPA will be a permanent flag for
-- queries"). A loan is NPA when it is marked NPA (Loan reports > Loan detail, Dues list > Move to NPA – Recovery, or
-- NPA & Write-off > Mark NPA); the days rule (no payment for more than the NPA days) no longer makes a loan NPA by itself.
-- The NPA days setting now only SUGGESTS loans to mark (npa_wo_list, migration 168) and still sets Old arrears.
--   loan_npa          npa = marked NPA (since = the day it was marked); oldest_unpaid / balance as before
--   rpt_followup      npa = marked NPA (everything else unchanged)
--   loan_npa_history  only the marks by users (no "by system" lines from the days rule)
--   set_loan_npa      words: "back to Live" instead of "back to automatic"
--   dues_list         a loan marked NPA is not on the week's list (as a loan moved to NPA – Recovery), unless it has a
--                     payment collected / realised to post
-- LIVE DATA: no rows, columns or settings are changed. On the day this goes live, loans that were NPA ONLY by the days
-- rule (not marked) show as Live until they are marked (NPA & Write-off > Suggested lists them).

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
  n as (select npa_days(p_company) d)
  select l.id,
         -- 159 NPA = balance left, a due unpaid, and NO PAYMENT for more than the NPA days
         coalesce(m.mode = 'NPA', false),                                           -- 169: the mark only
         m.mode,
         case when m.mode = 'NPA' then m.set_at::date end,
         od.oldest, l.bal
    from l cross join n
    left join od on od.loan_id = l.id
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
         coalesce(m.mode = 'NPA', false),                                           -- 169: NPA = the mark only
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

create or replace function loan_npa_history(p_loan uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare co uuid; nd integer;
begin
  select company_id into co from loans where id = p_loan;
  if co is null or not (can_access_company(co)
       or exists (select 1 from loans s where s.parent_id = p_loan and can_access_company(s.company_id))) then
    raise exception 'Loan not found';
  end if;
  nd := npa_days(co);
  return (with
    -- receipt days and the money up to each; dues and their running total
    r as (select c.coll_date d, sum(c.amount) amt from loan_rpt_colls(co, current_date, p_loan) c group by c.coll_date),
    d as (select x.due_date, sum(x.amount) over (order by x.due_no) cum from loan_rpt_dues(co, p_loan) x),
    first as (select min(d.due_date) f from d),
    -- each quiet stretch: from the previous receipt (or the first due) to the next receipt (or today)
    gaps as (select coalesce(lag(r.d) over (order by r.d), (select f from first)) b, r.d e from r
             union all select coalesce((select max(r.d) from r), (select f from first)), null),
    ev as (select g.b + nd + 1 on_d, g.e back_d from gaps g
            where g.b is not null and coalesce(g.e, current_date) - g.b > nd and g.b + nd + 1 <= current_date
              -- a due unpaid on that day: the dues up to it are more than the money up to it
              and (select coalesce(max(d.cum), 0) from d where d.due_date <= g.b + nd + 1)
                  > (select coalesce(sum(r.amt), 0) from r where r.d <= g.b + nd + 1)),
    sys as (select 'AUTO' old, 'NPA_SYS' new, 'No payment for more than ' || nd || ' days' note, 'System' by_, ev.on_d::timestamptz at_, true s from ev
            union all select 'NPA_SYS', 'AUTO', 'Payment received', 'System', ev.back_d::timestamptz, true from ev where ev.back_d is not null),
    hand as (select g.old_mode old, g.new_mode new, g.note, coalesce(u.name, u.email) by_, g.set_at at_, false s from loan_npa_log g
               left join app_users u on u.user_id = g.set_by where g.loan_id = p_loan)
    select coalesce(jsonb_agg(jsonb_build_object('old', x.old, 'new', x.new, 'note', x.note, 'by', x.by_, 'at', x.at_, 'sys', x.s)
                    order by x.at_ desc), '[]'::jsonb)
      from (select * from hand) x);   -- 169: NPA is the mark only, no 'by system' lines
end $$;

create or replace function set_loan_npa(p_loan uuid, p_mode text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare lo record; old text; nt text := nullif(left(trim(coalesce(p_note, '')), 300), ''); nm text;
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can mark a loan NPA / Live' using errcode = '42501'; end if;
  select * into lo from loans where id = p_loan and parent_id is null;
  if not found or not can_access_company(lo.company_id) then raise exception 'Loan not found'; end if;
  if exists (select 1 from loan_writeoffs w where w.loan_id = p_loan) then raise exception 'This loan is written off. Undo the write-off first.'; end if;
  if p_mode is not null and p_mode not in ('NPA', 'LIVE') then raise exception 'Choose NPA, Keep live or Automatic'; end if;
  if nt is null then raise exception 'Type the reason'; end if;
  select mode into old from loan_npa_marks where loan_id = p_loan;
  if old is not distinct from p_mode then return; end if;
  if p_mode is null then delete from loan_npa_marks where loan_id = p_loan;
  else
    insert into loan_npa_marks (loan_id, mode, note, set_by, set_at) values (p_loan, p_mode, nt, auth.uid(), now())
      on conflict (loan_id) do update set mode = excluded.mode, note = excluded.note, set_by = excluded.set_by, set_at = excluded.set_at;
  end if;
  insert into loan_npa_log (loan_id, old_mode, new_mode, note, set_by) values (p_loan, old, p_mode, nt, auth.uid());
  -- 161: the Activity log too (who is the log's own column: "by user ...")
  select p.name into nm from parties p where p.id = lo.party_id;
  perform act_put(act_ws_of(lo.company_id), lo.company_id, 'change', 'Loans', p_loan::text,
                  coalesce(nm, 'Loan') || ' · loan of ' || to_char(lo.loan_date, 'DD/MM/YYYY') || ': ' ||
                  case p_mode when 'NPA' then 'marked NPA by hand' when 'LIVE' then 'kept live by hand' else 'back to Live (NPA mark taken off)' end,
                  jsonb_strip_nulls(jsonb_build_object('npa', jsonb_build_array(old, p_mode), 'note', nt)));
end $$;
revoke all on function set_loan_npa(uuid, text, text) from public;
grant execute on function set_loan_npa(uuid, text, text) to authenticated;

-- 169: a loan MARKED NPA leaves the week's list like one moved to NPA – Recovery (its payments to post stay)
create or replace function dues_list(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, expect_on date, carried boolean, added boolean, amount numeric, to_pay numeric,
              customer text, party_code text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, state text, paid_week numeric, cheque_no text, cheque_bank text, note text, by_name text, at timestamptz,
              overdue numeric, last_due date, balance numeric, descr text, pr_name text, left_now numeric, nc_on date, pp_count integer, pays jsonb, col_amt numeric, ready_amt numeric, short numeric, by_past boolean,
              together boolean, wlist text, oa boolean)
language plpgsql stable security definer set search_path = public as $$
declare nd integer; nl text := current_setting('enable_nestloop');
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
  oa as (select u.loan_id
           from (select nw.loan_id, min(nw.due_date) oldest from nw
                  where nw.due_date <= greatest(current_date, p_to) and nw.amount > 0 and nw.paid + nw.short < nw.amount group by nw.loan_id) u
           join (select rc.loan_id, max(rc.coll_date) last from rc where rc.coll_date <= greatest(current_date, p_to) and rc.amount > 0 group by rc.loan_id) lr on lr.loan_id = u.loan_id
          where greatest(current_date, p_to) - u.oldest > nd and greatest(current_date, p_to) - lr.last <= nd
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

