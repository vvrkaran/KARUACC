-- PAST DUES IN THE DUES LIST (owner: "the whole idea is preparing the Due List. Future / current dues: no issues, based on
-- the due date. But we need something for PAST dues (which qualify for follow-up with the current / future dues). The system
-- pulls this, then the user can flag it further, may remove with notes. Also the nature of due adjustments may impact this
-- list adversely (the current payment going to an old due; in reality he is paying at least)").
--   App setting odword (owner: "everywhere Pending / Overdue as a setting; in their language overdue is Pending"): over (DEFAULT) / pend, the screens' word only.
--   0. SWITCH App setting duewk: old (DEFAULT, nothing changes) / week (1. below). Loan detail stays oldest first.
--   1. dues_list (only with duewk = week): THIS WEEK'S RECEIPTS PAY THIS WEEK'S DUES FIRST. A due of the week is Posted when the money received in
--      the week covers it (Part posted when some), although the books put that money on the oldest due; Overdue then shows
--      the older dues still really unpaid. Nothing in the accounts, Loan detail or the balance changes.
--   2. dues_list_past(company, from, to): per running loan the PAST DUES = dues dated more than the follow-up grace (App
--      setting fugrace, migration 145) before the week, less the receipts before the week, the receipts of the week beyond
--      the week's dues and any receipt after it; in whole dues + a part, since the oldest such due still unpaid. A short
--      within the Small short tolerance is left out. With the mark of the loan (due_past_marks): REMOVED (a note; hidden while
--      the past dues are not more than when it was removed: it comes back by itself when they grow), PROMISED (a date and a
--      note), NOTE. due_past_set(company, loan, action REMOVE / PROMISE / NOTE / UNDO, date, note, past) writes it
--      (REMOVE administrator / manager; the rest also an agent; a note always), Activity log area 'Dues list'.

create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop',
               'tbcolor', 'tbhead', 'tbcursor', 'tbtotal', 'tbbar', 'tbframe', 'dcorder', 'bsside', 'plside', 'lang', 'backclr',
               'mkdate', 'mkdup', 'mkover', 'mkbook', 'nrbold', 'nrsize', 'collgap', 'ppdays', 'shortpct', 'shortcap', 'fugrace', 'duewk', 'odword']
$$;
-- SWITCH (owner: "keep the old loan details as it is; put some flag to switch to this new logic"): App setting `duewk`
-- old (DEFAULT: as before, every receipt pays the OLDEST due first, also in the Dues list) / week (the Dues list counts
-- the week's receipts against the week's dues first). Loan detail, Loan reports and the accounts are oldest first always.
create or replace function due_wk(p_company uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select w.app_settings->>'duewk' = 'week' from companies c join workspaces w on w.id = c.workspace_id where c.id = p_company), false)
$$;
revoke all on function due_wk(uuid) from public;
revoke all on function due_wk(uuid) from authenticated;

drop function if exists dues_list(uuid, date, date);
create or replace function dues_list(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, expect_on date, carried boolean, added boolean, amount numeric, to_pay numeric,
              customer text, party_code text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, state text, paid_week numeric, cheque_no text, cheque_bank text, note text, by_name text, at timestamptz,
              overdue numeric, last_due date, balance numeric, descr text, pr_name text, left_now numeric, nc_on date, pp_count integer, pays jsonb, col_amt numeric, ready_amt numeric, short numeric)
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
  c as (select a.*, m.added mk_added, m.expect_on mk_on, m.status mk_status, m.cheque_no, m.cheque_bank, m.note, m.updated_by, m.updated_at, m.nc_on, m.pp_count,
               coalesce(m.expect_on, a.due_date) show_on
          from a left join m on m.loan_id = a.loan_id and m.due_no = a.due_no),
  pick as (select c.* from c
            where (c.show_on between p_from and p_to)                                              -- expected in the week
               or (c.due_date between p_from and p_to and c.mk_on > p_to)                          -- rescheduled after it
               or (c.show_on < p_from and (c.mk_added or c.mk_on is not null) and c.mk_status = 'OPEN')   -- carried
               -- 141: a due marked Not collected stays on every later week until it is paid or postponed
               or (c.show_on < p_from and c.mk_status = 'NOT_COLLECTED' and coalesce(c.nc_on, p_from) <= p_to)),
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
         coalesce(lt.short, 0)::numeric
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

create table if not exists due_past_marks (
  loan_id     uuid primary key references loans(id) on delete cascade,
  company_id  uuid not null references companies(id) on delete cascade,
  status      text not null check (status in ('REMOVED', 'PROMISED', 'NOTE')),
  expect_on   date,
  note        text not null,
  past_amt    numeric not null default 0,
  set_by      uuid,
  set_at      timestamptz not null default clock_timestamp()
);
alter table due_past_marks enable row level security;
revoke all on due_past_marks from anon, authenticated;

create or replace function dues_list_past(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, customer text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, due_amt numeric, past_amt numeric, whole integer, part numeric, since date, past_n integer,
              last_coll date, wk_due numeric, wk_paid numeric, balance numeric, last_due date,
              mark text, mark_on date, mark_note text, mark_by text, mark_at timestamptz, removed boolean)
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
               -- the money that covered the past dues: before the week, the week's beyond its dues, after the week
               -- (switch old: every receipt covers the oldest dues first, as Loan detail)
               case when wkf then coalesce(cs.r_before, 0) + greatest(0, coalesce(cs.r_wk, 0) - ds.d_wk) + coalesce(cs.r_after, 0) else coalesce(cs.tot, 0) end cover
          from lo join ds on ds.loan_id = lo.id left join cs on cs.loan_id = lo.id
         where lo.loan_amount - coalesce(cs.tot, 0) > 0),
  y as (select x.*, greatest(0, x.d_old - x.cover) past,
               case when pct > 0 then round(least(x.due_amt * pct / 100, cap), 2) else 0 end tol
          from x),
  -- the oldest past due still unpaid (the past dues in order against the cover) and how many
  od as (select q.loan_id, min(q.due_date) since, count(*)::integer n
           from (select d.loan_id, d.due_date, sum(d.amount) over (partition by d.loan_id order by d.due_no) cum
                   from d where d.due_date <= cut) q join y on y.id = q.loan_id
          where q.cum > y.cover group by q.loan_id),
  m as (select k.* from due_past_marks k where k.company_id = p_company)
  select y.id, p.name, p.phone, ln.name, y.loan_date, y.frequency, y.every_days, y.n_dues, y.loan_amount, y.due_amt,
         y.past::numeric, floor(y.past / nullif(y.due_amt, 0))::integer, (y.past - floor(y.past / nullif(y.due_amt, 0)) * y.due_amt)::numeric,
         od.since, coalesce(od.n, 0), y.last, y.d_wk::numeric, least(y.r_wk, y.d_wk)::numeric, (y.loan_amount - y.tot)::numeric, y.last_due,
         m.status, m.expect_on, m.note, (select coalesce(u.name, u.login_name) from app_users u where u.user_id = m.set_by limit 1), m.set_at,
         m.status = 'REMOVED' and y.past <= m.past_amt
    from y
    join parties p on p.id = y.party_id
    left join lines ln on ln.id = p.line_id
    left join od on od.loan_id = y.id
    left join m on m.loan_id = y.id
   where y.past > y.tol
   order by od.since, p.name;
end $$;
revoke all on function dues_list_past(uuid, date, date) from public, anon;
grant execute on function dues_list_past(uuid, date, date) to authenticated;

create or replace function due_past_set(p_company uuid, p_loan uuid, p_action text, p_date date, p_note text, p_past numeric) returns void
language plpgsql security definer set search_path = public as $$
declare nt text := nullif(btrim(coalesce(p_note, '')), ''); nm text;
begin
  if p_action = 'REMOVE' then
    if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can remove past dues from the list' using errcode = '42501'; end if;
  elsif not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change the dues list' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_action not in ('REMOVE', 'PROMISE', 'NOTE', 'UNDO') then raise exception 'Unknown action'; end if;
  select p.name into nm from loans l join parties p on p.id = l.party_id where l.id = p_loan and l.company_id = p_company;
  if nm is null then raise exception 'Loan not found in this company (a branch: change it in the Common company)'; end if;
  if p_action = 'UNDO' then
    delete from due_past_marks k where k.loan_id = p_loan and k.company_id = p_company;
    perform act_put(act_ws_of(p_company), p_company, 'change', 'Dues list', p_loan::text, nm || ': past dues mark undone', null);
    return;
  end if;
  if nt is null then raise exception 'Type a note'; end if;
  if p_action = 'PROMISE' and p_date is null then raise exception 'Enter the date promised'; end if;
  insert into due_past_marks (loan_id, company_id, status, expect_on, note, past_amt, set_by)
  values (p_loan, p_company, case p_action when 'REMOVE' then 'REMOVED' when 'PROMISE' then 'PROMISED' else 'NOTE' end,
          case when p_action = 'PROMISE' then p_date end, left(nt, 300), greatest(0, coalesce(p_past, 0)), auth.uid())
  on conflict (loan_id) do update set status = excluded.status, expect_on = excluded.expect_on, note = excluded.note,
     past_amt = excluded.past_amt, set_by = excluded.set_by, set_at = clock_timestamp();
  perform act_put(act_ws_of(p_company), p_company, 'change', 'Dues list', p_loan::text,
                  nm || ': past dues ' || case p_action when 'REMOVE' then 'removed from the list' when 'PROMISE' then 'promised for ' || to_char(p_date, 'DD/MM/YYYY') else 'note' end,
                  jsonb_build_object('note', nt, 'past', p_past));
end $$;
revoke all on function due_past_set(uuid, uuid, text, date, text, numeric) from public, anon;
grant execute on function due_past_set(uuid, uuid, text, date, text, numeric) to authenticated;
