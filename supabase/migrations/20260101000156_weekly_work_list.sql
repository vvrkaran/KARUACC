-- WEEKLY LIST = THE ACTIVE WORK LIST (owner: "In Outcome, give an option like move to weekly monitoring list. Think weekly list
-- is the active list we are going to work for clearing it"; chose the plan with the 2-missed-weeks rule). Past dues is the
-- DECISION DESK: every late loan gets one decision there:
--   WEEKLY "Move to weekly list" (due_past_mark action WEEKLY, a date and a note; admin / manager / agent): the loan's unpaid
--     dues dated before that date go on the Dues list on that date (due_list_marks added, by_past = true); they are carried
--     from week to week until paid, like any added due. A due already marked Collected (cheque) is left as it is.
--   an OUTCOME (park with a review date, as migration 155): its moved-in dues come off the weekly list.
--   UNDO: the mark and its moved-in dues (not one marked Collected) come off.
-- PROMISE BROKEN: a moved-in due still unpaid when the list's week starts more than 7 days after its expected date (2 weeks
-- missed), or postponed twice, leaves the weekly list (dues_list) and the loan comes back to Past dues with back_why
-- 'broken'; a loan whose moved-in dues are gone (paid, or taken off the list) but is still behind comes back with 'off'.
-- "+ Add old dues" is no longer on the screen (dues_list_set ADD stays for older marks). The older PROMISE action still works.
-- Live data: one new column (due_list_marks.by_past, false for every existing row); the status check of due_past_marks
-- gains WEEKLY; no existing row is changed. Safe to re-run.

alter table due_list_marks add column if not exists by_past boolean not null default false;
do $$ begin
  alter table due_past_marks drop constraint if exists due_past_marks_status_check;
  alter table due_past_marks add constraint due_past_marks_status_check check (status in ('REMOVED', 'PROMISED', 'NOTE', 'OUTCOME', 'WEEKLY'));
end $$;

-- the Past dues list: as migration 155, plus the WEEKLY decision (off the desk while its dues are on the list)
drop function if exists dues_list_past(uuid, date, date);
create or replace function dues_list_past(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, customer text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, due_amt numeric, past_amt numeric, whole integer, part numeric, since date, past_n integer,
              last_coll date, wk_due numeric, wk_paid numeric, balance numeric, last_due date,
              mark text, mark_on date, mark_note text, mark_by text, mark_at timestamptz, removed boolean,
              outcome text, review_on date, back_why text)
language plpgsql stable security definer set search_path = public as $$
declare gr integer := fu_grace(p_company); wkf boolean := due_wk(p_company); cut date; pct numeric; cap numeric;
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  cut := p_from - 1 - gr;                                   -- a due on or before this date is a PAST due for the week
  select coalesce(t.pct, 0), coalesce(t.cap, 0) into pct, cap from loan_tol(p_company) t;
  return query
  with lo as (select r.id, r.loan_amount, l.loan_date, l.frequency, l.every_days, l.n_dues, l.party_id
                from loan_rpt_loans(p_company) r join loans l on l.id = r.id where l.loan_date <= p_to),
  d as (select x.loan_id, x.due_no, x.due_date, x.amount from loan_rpt_dues(p_company, null) x where x.loan_id in (select lo.id from lo)),
  c as (select x.loan_id, x.coll_date, x.amount from loan_rpt_colls(p_company, greatest(current_date, p_to)) x),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last,
                coalesce(sum(c.amount) filter (where c.coll_date < p_from), 0) r_before,
                coalesce(sum(c.amount) filter (where c.coll_date between p_from and p_to), 0) r_wk,
                coalesce(sum(c.amount) filter (where c.coll_date > p_to), 0) r_after
           from c group by c.loan_id),
  ds as (select d.loan_id, mode() within group (order by d.amount) due_amt, max(d.due_date) last_due,
                coalesce(sum(d.amount) filter (where d.due_date <= cut), 0) d_old,
                coalesce(sum(d.amount) filter (where d.due_date between p_from and p_to), 0) d_wk
           from d group by d.loan_id),
  x as (select lo.*, ds.due_amt, ds.last_due, ds.d_old, ds.d_wk, coalesce(cs.tot, 0) tot, cs.last,
               coalesce(cs.r_wk, 0) r_wk,
               case when wkf then coalesce(cs.r_before, 0) + greatest(0, coalesce(cs.r_wk, 0) - ds.d_wk) + coalesce(cs.r_after, 0) else coalesce(cs.tot, 0) end cover
          from lo join ds on ds.loan_id = lo.id left join cs on cs.loan_id = lo.id
         where lo.loan_amount - coalesce(cs.tot, 0) > 0),
  y as (select x.*, greatest(0, x.d_old - x.cover) past,
               case when pct > 0 then round(least(x.due_amt * pct / 100, cap), 2) else 0 end tol
          from x),
  od as (select q.loan_id, min(q.due_date) since, count(*)::integer n
           from (select d.loan_id, d.due_date, sum(d.amount) over (partition by d.loan_id order by d.due_no) cum
                   from d where d.due_date <= cut) q join y on y.id = q.loan_id
          where q.cum > y.cover group by q.loan_id),
  m as (select k.* from due_past_marks k where k.company_id = p_company),
  -- 156: the dues moved in to the weekly list, still unpaid as on now; live = on the list, broken = 2 weeks missed / postponed twice
  bp as (select k.loan_id,
                bool_or(not (k.status <> 'CHEQUE' and (p_from > coalesce(k.expect_on, q.due_date) + 7 or k.pp_count >= 2))) live,
                bool_or(k.status <> 'CHEQUE' and (p_from > coalesce(k.expect_on, q.due_date) + 7 or k.pp_count >= 2)) brk
           from due_list_marks k
           join (select d.loan_id, d.due_no, d.due_date, sum(d.amount) over (partition by d.loan_id order by d.due_no) cum from d) q
             on q.loan_id = k.loan_id and q.due_no = k.due_no
           join y on y.id = k.loan_id
          where k.by_past and q.cum > y.tot
          group by k.loan_id),
  z as (select y.*, m.status, m.expect_on, m.note, m.set_by, m.set_at, m.past_amt m_past, m.outcome, m.review_on,
               -- an OUTCOME brings the loan back: its review date is in the week (or passed), it paid after the decision, it got worse
               case when m.status = 'WEEKLY' then case when bp.live then null when bp.brk then 'broken' else 'off' end
                    when m.status <> 'OUTCOME' then null
                    when m.review_on <= p_to then 'review'
                    when y.last > (m.set_at at time zone 'Asia/Kolkata')::date then 'paid'
                    when y.past > m.past_amt then 'worse' end back_why
          from y left join m on m.loan_id = y.id left join bp on bp.loan_id = y.id)
  select z.id, p.name, p.phone, ln.name, z.loan_date, z.frequency, z.every_days, z.n_dues, z.loan_amount, z.due_amt,
         z.past::numeric, floor(z.past / nullif(z.due_amt, 0))::integer, (z.past - floor(z.past / nullif(z.due_amt, 0)) * z.due_amt)::numeric,
         od.since, coalesce(od.n, 0), z.last, z.d_wk::numeric, least(z.r_wk, z.d_wk)::numeric, (z.loan_amount - z.tot)::numeric, z.last_due,
         z.status, z.expect_on, z.note, (select coalesce(u.name, u.login_name) from app_users u where u.user_id = z.set_by limit 1), z.set_at,
         coalesce((z.status = 'REMOVED' and z.past <= z.m_past) or (z.status in ('OUTCOME', 'WEEKLY') and z.back_why is null), false),
         z.outcome, z.review_on, z.back_why
    from z
    join parties p on p.id = z.party_id
    left join lines ln on ln.id = p.line_id
    left join od on od.loan_id = z.id
   where z.past > z.tol
   order by od.since, p.name;
end $$;
revoke all on function dues_list_past(uuid, date, date) from public, anon;
grant execute on function dues_list_past(uuid, date, date) to authenticated;


-- the weekly list: as migration 146, without the broken moved-in dues; by_past marks a due moved in from Past dues
drop function if exists dues_list(uuid, date, date);
create or replace function dues_list(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, expect_on date, carried boolean, added boolean, amount numeric, to_pay numeric,
              customer text, party_code text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, state text, paid_week numeric, cheque_no text, cheque_bank text, note text, by_name text, at timestamptz,
              overdue numeric, last_due date, balance numeric, descr text, pr_name text, left_now numeric, nc_on date, pp_count integer, pays jsonb, col_amt numeric, ready_amt numeric, short numeric, by_past boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 31 then raise exception 'Choose at most a month'; end if;
  return query
  -- al: before the week (which dues are on the list); nw: AS ON NOW (today, or the week's end for a later week), the
  -- receipts paying the OLDEST dues first, exactly as Loan detail and the accounts do
  with al as (select * from loan_due_alloc(p_company, p_from - 1) y),
  nw as (select * from loan_due_alloc(p_company, greatest(current_date, p_to)) y),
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
  pick as (select pk.* from pick0 pk
            where not (pk.mk_by_past and coalesce(pk.mk_status, 'OPEN') <> 'CHEQUE' and (p_from > pk.show_on + 7 or coalesce(pk.pp_count, 0) >= 2))),
  -- the payments of the listed dues (migration 142), each with the Collections day it is on (posted_on)
  py as (select q.loan_id, q.due_no,
                jsonb_agg(jsonb_build_object('id', q.id, 'mode', q.mode, 'cheque_no', q.cheque_no, 'bank', q.bank, 'amount', q.amount, 'status', q.status,
                          'status_on', q.status_on, 'ledger_id', q.ledger_id, 'note', q.note, 'bounces', q.bounces, 'posted_on', x.coll_date) order by q.created_at) pays,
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
  wk as (select c.loan_id, sum(c.amount) amt from loan_rpt_colls(p_company, greatest(current_date, p_to)) c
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
         coalesce(lt.short, 0)::numeric, cv.mk_by_past
    from cv join loans l on l.id = cv.loan_id
    join loan_rpt_loans(p_company) r on r.id = l.id
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join ph on ph.loan_id = cv.loan_id
    left join lt on lt.loan_id = cv.loan_id
    left join py on py.loan_id = cv.loan_id and py.due_no = cv.due_no
    left join loan_dues ld on ld.loan_id = cv.loan_id and ld.due_no = cv.due_no
   order by cv.show_on, ln.name nulls last, p.name, l.loan_date, cv.due_no;
end $$;
revoke execute on function dues_list(uuid, date, date) from public;
grant execute on function dues_list(uuid, date, date) to authenticated;

-- one or many loans: as migration 155, plus WEEKLY
create or replace function due_past_mark(p_company uuid, p_loans uuid[], p_pasts numeric[], p_action text, p_outcome text,
                                         p_date date, p_note text) returns integer
language plpgsql security definer set search_path = public as $$
declare dd record; nt text := nullif(btrim(coalesce(p_note, '')), ''); i integer; nm text; n integer := 0; ln uuid; pa numeric; what text;
begin
  if p_action = 'OUTCOME' then
    if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can record an outcome' using errcode = '42501'; end if;
  elsif not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change the dues list' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_action not in ('PROMISE', 'NOTE', 'OUTCOME', 'UNDO', 'WEEKLY') then raise exception 'Unknown action'; end if;
  if coalesce(array_length(p_loans, 1), 0) = 0 then raise exception 'Choose at least one loan'; end if;
  if array_length(p_loans, 1) > 500 then raise exception 'At most 500 loans at a time'; end if;
  if p_action <> 'UNDO' and nt is null then raise exception 'Type a note'; end if;
  if p_action = 'PROMISE' and p_date is null then raise exception 'Enter the date promised'; end if;
  if p_action = 'WEEKLY' then
    if p_date is null then raise exception 'Enter the date it is expected'; end if;
    if p_date < current_date - 6 then raise exception 'The expected date can be at most a week back'; end if;
    if p_date > current_date + 90 then raise exception 'The expected date can be at most 3 months ahead'; end if;
  end if;
  if p_action = 'OUTCOME' then
    if p_outcome is null or p_outcome not in ('LEGAL', 'SETTLE', 'WO_CAND', 'SETTLED_OUT', 'WRONG_DATA', 'WATCH') then raise exception 'Choose the outcome'; end if;
    if p_date is null then raise exception 'Enter the review date'; end if;
    if p_date <= current_date then raise exception 'The review date must be after today'; end if;
    if p_date > current_date + 730 then raise exception 'The review date can be at most 2 years ahead'; end if;
  end if;
  for i in 1 .. array_length(p_loans, 1) loop
    ln := p_loans[i]; pa := greatest(0, coalesce(p_pasts[i], 0));
    select p.name into nm from loans l join parties p on p.id = l.party_id where l.id = ln and l.company_id = p_company;
    if nm is null then raise exception 'Loan not found in this company (a branch: change it in the Common company)'; end if;
    -- 156: UNDO and a new OUTCOME (park) take the loan's moved-in dues off the weekly list (not one marked Collected)
    if p_action in ('UNDO', 'OUTCOME') then
      delete from due_list_marks k where k.loan_id = ln and k.by_past and k.status <> 'CHEQUE';
    end if;
    if p_action = 'UNDO' then
      delete from due_past_marks k where k.loan_id = ln and k.company_id = p_company;
      what := 'past dues mark undone';
    elsif p_action = 'NOTE' and exists (select 1 from due_past_marks k where k.loan_id = ln and k.status = 'WEEKLY') then
      -- a note on a loan on the weekly list keeps it there
      update due_past_marks set note = left(nt, 300), set_by = auth.uid() where loan_id = ln;
      what := 'past dues note';
    elsif p_action = 'WEEKLY' then
      insert into due_past_marks (loan_id, company_id, status, expect_on, note, past_amt, set_by, outcome, review_on)
      values (ln, p_company, 'WEEKLY', p_date, left(nt, 300), pa, auth.uid(), null, null)
      on conflict (loan_id) do update set status = 'WEEKLY', expect_on = excluded.expect_on, note = excluded.note,
         past_amt = excluded.past_amt, set_by = excluded.set_by, set_at = clock_timestamp(), outcome = null, review_on = null;
      -- every due dated before the expected date still unpaid as on today goes on the list on that date
      for dd in select a.due_no from loan_due_alloc(p_company, current_date, ln) a
                 where a.loan_id = ln and a.due_date < p_date and a.paid + a.short < a.amount loop
        insert into due_list_marks (company_id, loan_id, due_no, added, by_past, expect_on, note, updated_by)
        values (p_company, ln, dd.due_no, true, true, p_date, left(nt, 200), auth.uid())
        on conflict (loan_id, due_no) do update set added = true, by_past = true, expect_on = excluded.expect_on, status = 'OPEN',
           nc_on = null, pp_count = 0, cheque_no = null, cheque_bank = null, note = excluded.note, updated_by = auth.uid(), updated_at = now()
         where due_list_marks.status <> 'CHEQUE';
      end loop;
      what := 'moved to the weekly list for ' || to_char(p_date, 'DD/MM/YYYY');
    else
      insert into due_past_marks (loan_id, company_id, status, expect_on, note, past_amt, set_by, outcome, review_on)
      values (ln, p_company, case p_action when 'PROMISE' then 'PROMISED' when 'OUTCOME' then 'OUTCOME' else 'NOTE' end,
              case when p_action = 'PROMISE' then p_date end, left(nt, 300), pa, auth.uid(),
              case when p_action = 'OUTCOME' then p_outcome end, case when p_action = 'OUTCOME' then p_date end)
      on conflict (loan_id) do update set status = excluded.status, expect_on = excluded.expect_on, note = excluded.note,
         past_amt = excluded.past_amt, set_by = excluded.set_by, set_at = clock_timestamp(), outcome = excluded.outcome, review_on = excluded.review_on;
      what := case p_action when 'PROMISE' then 'past dues promised for ' || to_char(p_date, 'DD/MM/YYYY')
                            when 'OUTCOME' then 'outcome ' || due_outcome_label(p_outcome) || ', review on ' || to_char(p_date, 'DD/MM/YYYY')
                            else 'past dues note' end;
    end if;
    perform act_put(act_ws_of(p_company), p_company, 'change', 'Dues list', ln::text, nm || ': ' || what,
                    case when p_action = 'UNDO' then null else jsonb_build_object('note', nt, 'past', pa, 'loans', array_length(p_loans, 1)) end);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function due_past_mark(uuid, uuid[], numeric[], text, text, date, text) from public, anon;
grant execute on function due_past_mark(uuid, uuid[], numeric[], text, text, date, text) to authenticated;
