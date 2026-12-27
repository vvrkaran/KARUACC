-- THE THREE LISTS (owner, 27/12/2026: "So finally we end up: Weekly Monitoring, Past Dues worth Monitoring, NPA -
-- Recovery. Rules: easy way to switch it across the list with activity log; any due under weekly monitoring with existing
-- past dues always to be in Weekly Monitoring with some symbol - together. 3 lists"; answers: Old arrears start in Weekly
-- monitoring, the user switches (OTS -> NPA list, rescheduled -> weekly); moving to NPA - Recovery also marks it NPA; an
-- NPA loan with a due this week shows in Weekly monitoring). And "NPA marking should have activity log like by system,
-- by user xxx".
--   loan_work_list   a loan moved by hand: WEEKLY / PAST / NPA, with the note, who, when (no direct access)
--   loan_work_move   move one or many loans (a note needed; Activity log 'Dues list' per loan). NPA (admin / manager):
--                    also marks the loan NPA by hand; moving a hand-marked NPA loan out sets it back to automatic.
--   loan_work_lists  the hand moves of a company (the screen's three lists)
--   dues_list        Weekly monitoring: also every older unpaid due of a loan on the list (together = true, the ⏪ symbol),
--                    Old arrears loans not moved elsewhere, loans moved to WEEKLY; a loan moved to NPA leaves it
--   set_loan_npa     also writes an Activity log row ('Loans'): "NPA by user ..."
--   loan_npa_history also the SYSTEM events, worked out from the receipts with today's NPA days: "NPA by system" the day
--                    after N days without payment (a due unpaid), "back by system" on the payment that ended it
-- New table, empty; functions only; no existing row changes. Safe to re-run.

create table if not exists loan_work_list (
  loan_id    uuid primary key references loans(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  list       text not null check (list in ('WEEKLY', 'PAST', 'NPA')),
  note       text not null check (length(note) <= 200),
  set_by     uuid,
  set_at     timestamptz not null default now()
);
alter table loan_work_list enable row level security;     -- no policies: only through the functions below
create index if not exists loan_work_list_co on loan_work_list(company_id);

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
                  case p_mode when 'NPA' then 'marked NPA by hand' when 'LIVE' then 'kept live by hand' else 'NPA back to automatic (by the days rule)' end,
                  jsonb_strip_nulls(jsonb_build_object('npa', jsonb_build_array(old, p_mode), 'note', nt)));
end $$;
revoke all on function set_loan_npa(uuid, text, text) from public;
grant execute on function set_loan_npa(uuid, text, text) to authenticated;

create or replace function loan_work_move(p_company uuid, p_loans uuid[], p_list text, p_note text) returns integer
language plpgsql security definer set search_path = public as $$
declare ln uuid; nt text := nullif(btrim(coalesce(p_note, '')), ''); old text; hand text; nm text; n integer := 0;
        word text := case p_list when 'WEEKLY' then 'Weekly monitoring' when 'PAST' then 'Past dues' when 'NPA' then 'NPA – Recovery' end;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change the dues list' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if word is null then raise exception 'Choose Weekly monitoring, Past dues or NPA – Recovery'; end if;
  if p_list = 'NPA' and not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can move a loan to NPA – Recovery (it marks the loan NPA)' using errcode = '42501'; end if;
  if nt is null then raise exception 'Type a note: why it moves'; end if;
  if length(nt) > 200 then raise exception 'The note is too long (at most 200 letters)'; end if;
  if coalesce(array_length(p_loans, 1), 0) = 0 then raise exception 'Choose at least one loan'; end if;
  if array_length(p_loans, 1) > 500 then raise exception 'At most 500 loans at a time'; end if;
  foreach ln in array p_loans loop
    if not exists (select 1 from loans l where l.id = ln and l.company_id = p_company and l.parent_id is null) then raise exception 'Loan not found'; end if;
    select w.list into old from loan_work_list w where w.loan_id = ln;
    select m.mode into hand from loan_npa_marks m where m.loan_id = ln;
    if p_list = 'NPA' and hand is distinct from 'NPA' then perform set_loan_npa(ln, 'NPA', 'Moved to NPA – Recovery: ' || nt); end if;
    if p_list <> 'NPA' and hand = 'NPA' then
      if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can move a loan marked NPA out of NPA – Recovery' using errcode = '42501'; end if;
      perform set_loan_npa(ln, null, 'Moved to ' || word || ': ' || nt);
    end if;
    insert into loan_work_list (loan_id, company_id, list, note, set_by, set_at) values (ln, p_company, p_list, nt, auth.uid(), now())
      on conflict (loan_id) do update set list = excluded.list, note = excluded.note, set_by = excluded.set_by, set_at = excluded.set_at;
    select p.name into nm from loans l join parties p on p.id = l.party_id where l.id = ln;
    perform act_put(act_ws_of(p_company), p_company, 'change', 'Dues list', ln::text,
                    coalesce(nm, 'Loan') || ': moved to ' || word || coalesce(' (from ' || case old when 'WEEKLY' then 'Weekly monitoring' when 'PAST' then 'Past dues' when 'NPA' then 'NPA – Recovery' end || ')', ''),
                    jsonb_build_object('list', jsonb_build_array(old, p_list), 'note', nt));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function loan_work_move(uuid, uuid[], text, text) from public, anon;
grant execute on function loan_work_move(uuid, uuid[], text, text) to authenticated;

create or replace function loan_work_lists(p_company uuid)
returns table(loan_id uuid, list text, note text, by_name text, at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  return query select w.loan_id, w.list, w.note, (select coalesce(u.name, u.login_name) from app_users u where u.user_id = w.set_by limit 1), w.set_at
                 from loan_work_list w where w.company_id = p_company;
end $$;
revoke all on function loan_work_lists(uuid) from public, anon;
grant execute on function loan_work_lists(uuid) to authenticated;

-- NPA HISTORY: the hand marks (by user) and the SYSTEM events (by the days rule), newest first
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
      from (select * from sys union all select * from hand) x);
end $$;

drop function if exists dues_list(uuid, date, date);
create function dues_list(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, expect_on date, carried boolean, added boolean, amount numeric, to_pay numeric,
              customer text, party_code text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, state text, paid_week numeric, cheque_no text, cheque_bank text, note text, by_name text, at timestamptz,
              overdue numeric, last_due date, balance numeric, descr text, pr_name text, left_now numeric, nc_on date, pp_count integer, pays jsonb, col_amt numeric, ready_amt numeric, short numeric, by_past boolean,
              together boolean, wlist text)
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
  pickb as (select pk.* from pick0 pk
            where not (pk.mk_by_past and coalesce(pk.mk_status, 'OPEN') <> 'CHEQUE' and (p_from > pk.show_on + 7 or coalesce(pk.pp_count, 0) >= 2))),
  -- 161 THE THREE LISTS: a loan moved by hand (loan_work_list: WEEKLY / PAST / NPA); NPA - Recovery by hand leaves this list
  wl as (select w.loan_id, w.list from loan_work_list w where w.company_id = p_company),
  pick1 as (select pb.*, false tg from pickb pb where pb.loan_id not in (select wl.loan_id from wl where wl.list = 'NPA')),
  -- Old arrears (not NPA, the oldest unpaid due older than the NPA days) start in Weekly monitoring (owner) unless moved
  oa as (select y.loan_id from loan_npa(p_company, current_date) y
          where not y.npa and y.oldest_unpaid is not null and current_date - y.oldest_unpaid > npa_days(p_company)),
  -- the loans on Weekly monitoring: a due this week (NPA or not), moved here by hand, or Old arrears not moved elsewhere
  ws as (select pick1.loan_id from pick1
         union select wl.loan_id from wl where wl.list = 'WEEKLY'
         union select oa.loan_id from oa where oa.loan_id not in (select wl.loan_id from wl)),
  -- TOGETHER (owner: "any due under weekly monitoring with existing past dues always to be in Weekly monitoring with some
  -- symbol, together"): every older unpaid due of those loans joins the list (marked together)
  pick as (select * from pick1
           union all
           select c.*, true from c
            where c.due_date < p_from and c.loan_id in (select ws.loan_id from ws)
              and c.loan_id not in (select wl.loan_id from wl where wl.list = 'NPA')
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
         coalesce(lt.short, 0)::numeric, cv.mk_by_past, cv.tg, (select wl.list from wl where wl.loan_id = cv.loan_id)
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

