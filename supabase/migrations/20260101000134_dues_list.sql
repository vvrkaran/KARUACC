-- DUES LIST MASTER (owner: "We are building a Dues List Master to be collected, which helps the user prior to collections
-- entry. The Dues List Master can be customised by adding some old dues too. Reschedule the dates if the client opted to
-- postpone (mutually agreed)"; plan docs/COLLECTED_ON_PLAN.md 1.4 / 1.4a, step 3a). Nothing here is posted to the accounts.
--
-- THE LIST IS WORKED OUT, NOT STORED: for a week (from .. to, at most 31 days) every due of the company's loans that was
-- still unpaid before the week (oldest-first, as everywhere) and is EXPECTED in the week: its due date, or the date the
-- customer and the office agreed (a reschedule). Only what the user did to a due is stored, one row per due, in
-- due_list_marks:
--   added      the user put an OLD due on the list (it stays on every later week until it is done: "carried")
--   expect_on  the agreed date (reschedule / postpone, or the date an old due is expected); the loan's own due date, the
--              days late and NPA do NOT change
--   status     OPEN / NOT_COLLECTED (with a note; does not come back) / CHEQUE (cheque no, bank)
-- The other states are read from the receipts when the list is read (nothing to go wrong when a receipt changes):
--   COLLECTED / PART  saved Collections lines of the loan COLLECTED ON in the week cover the due (the loan's dues on the list
--                     oldest first) / part of it
--   PHONE             a phone receipt (My collections, waiting or approved) of the loan dated in the week
--   POSTPONED         the due falls in the week but was rescheduled after it (it shows again on its new date)
-- Functions only (RLS on, no table access): dues_list(company, from, to), dues_list_loan(company, loan, as on) for
-- "+ Add old dues", dues_list_set(company, loan, due_no, action, date, cheque no, bank, note) with the actions ADD /
-- POSTPONE / NOT_COLLECTED / CHEQUE / UNDO. Each action is in the Activity log (area "Dues list").

create table if not exists due_list_marks (
  company_id  uuid not null references companies(id) on delete cascade,
  loan_id     uuid not null references loans(id) on delete cascade,
  due_no      integer not null,
  added       boolean not null default false,
  expect_on   date,
  status      text not null default 'OPEN' check (status in ('OPEN', 'NOT_COLLECTED', 'CHEQUE')),
  cheque_no   text check (length(cheque_no) <= 30),
  cheque_bank text check (length(cheque_bank) <= 60),
  note        text check (length(note) <= 200),
  updated_by  uuid,
  updated_at  timestamptz not null default now(),
  primary key (loan_id, due_no)
);
create index if not exists due_list_marks_co on due_list_marks (company_id, expect_on);
alter table due_list_marks enable row level security;
revoke all on due_list_marks from anon, authenticated;

create or replace function dues_list(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, expect_on date, carried boolean, added boolean, amount numeric, to_pay numeric,
              customer text, party_code text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, state text, paid_week numeric, cheque_no text, cheque_bank text, note text, by_name text, at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 31 then raise exception 'Choose at most a month'; end if;
  return query
  with a as (select * from loan_due_alloc(p_company, p_from - 1) y where y.paid < y.amount),
  m as (select * from due_list_marks k where k.company_id = p_company),
  c as (select a.*, m.added mk_added, m.expect_on mk_on, m.status mk_status, m.cheque_no, m.cheque_bank, m.note, m.updated_by, m.updated_at,
               coalesce(m.expect_on, a.due_date) show_on
          from a left join m on m.loan_id = a.loan_id and m.due_no = a.due_no),
  pick as (select c.* from c
            where (c.show_on between p_from and p_to)                                              -- expected in the week
               or (c.due_date between p_from and p_to and c.mk_on > p_to)                          -- rescheduled after it
               or (c.show_on < p_from and (c.mk_added or c.mk_on is not null) and c.mk_status = 'OPEN')),   -- carried
  wk as (select x.loan_id, sum(x.amount) amt from collections x
          where x.company_id = p_company and x.collected_on between p_from and p_to and x.loan_id in (select pick.loan_id from pick)
          group by x.loan_id),
  ph as (select distinct g.loan_id from agent_collections g
          where g.company_id = p_company and g.coll_date between p_from and p_to and g.status in ('WAITING', 'APPROVED')
            and g.loan_id in (select pick.loan_id from pick)),
  -- the week's receipts cover the loan's dues on the list oldest first (the rescheduled-away ones are not counted)
  cv as (select pick.*, sum(case when pick.show_on <= p_to then pick.amount - pick.paid else 0 end)
                          over (partition by pick.loan_id order by least(pick.show_on, pick.due_date), pick.due_no) cum
           from pick)
  select cv.loan_id, cv.due_no, cv.due_date, cv.mk_on, cv.show_on < p_from, coalesce(cv.mk_added, false), cv.amount, (cv.amount - cv.paid)::numeric,
         p.name, p.code, p.phone, ln.name, l.loan_date, l.frequency, l.every_days, l.n_dues, r.loan_amount,
         case when cv.mk_status = 'NOT_COLLECTED' then 'NOT_COLLECTED'
              when cv.mk_status = 'CHEQUE' then 'CHEQUE'
              when cv.show_on > p_to then 'POSTPONED'
              when ph.loan_id is not null then 'PHONE'
              when coalesce(wk.amt, 0) >= cv.cum then 'COLLECTED'
              when coalesce(wk.amt, 0) > cv.cum - (cv.amount - cv.paid) then 'PART'
              else 'OPEN' end,
         coalesce(wk.amt, 0)::numeric, cv.cheque_no, cv.cheque_bank, cv.note,
         (select coalesce(u.name, u.login_name) from app_users u where u.user_id = cv.updated_by limit 1), cv.updated_at
    from cv join loans l on l.id = cv.loan_id
    join loan_rpt_loans(p_company) r on r.id = l.id
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join wk on wk.loan_id = cv.loan_id
    left join ph on ph.loan_id = cv.loan_id
   order by cv.show_on, ln.name nulls last, p.name, l.loan_date, cv.due_no;
end $$;
revoke execute on function dues_list(uuid, date, date) from public;
grant execute on function dues_list(uuid, date, date) to authenticated;

-- "+ Add old dues": the unpaid dues of one loan up to a date (oldest first), and whether each is on the list already
create or replace function dues_list_loan(p_company uuid, p_loan uuid, p_ason date)
returns table(due_no integer, due_date date, amount numeric, to_pay numeric, marked boolean, expect_on date, status text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);
  return query
  select a.due_no, a.due_date, a.amount, (a.amount - a.paid)::numeric, k.loan_id is not null, k.expect_on, k.status
    from loan_due_alloc(p_company, p_ason, p_loan) a
    left join due_list_marks k on k.loan_id = a.loan_id and k.due_no = a.due_no
   where a.loan_id = p_loan and a.paid < a.amount and a.due_date <= p_ason
   order by a.due_no;
end $$;
revoke execute on function dues_list_loan(uuid, uuid, date) from public;
grant execute on function dues_list_loan(uuid, uuid, date) to authenticated;

create or replace function dues_list_set(p_company uuid, p_loan uuid, p_due_no integer, p_action text, p_date date default null,
                                         p_cheque_no text default null, p_bank text default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare lo record; dd date; k due_list_marks; nt text := nullif(btrim(coalesce(p_note, '')), ''); chq text := nullif(btrim(coalesce(p_cheque_no, '')), '');
        bk text := nullif(btrim(coalesce(p_bank, '')), ''); what text; det jsonb;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change the dues list' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select l.id, l.loan_date, p.name into lo from loans l join parties p on p.id = l.party_id
   where l.id = p_loan and l.company_id = p_company and l.parent_id is null;
  if lo.id is null then raise exception 'Loan not found'; end if;
  select d.due_date into dd from loan_dues d where d.loan_id = p_loan and d.due_no = p_due_no;
  if dd is null then raise exception 'Due % is not on this loan', p_due_no; end if;
  if length(nt) > 200 then raise exception 'The note is longer than 200 letters'; end if;
  select * into k from due_list_marks where loan_id = p_loan and due_no = p_due_no for update;

  if p_action = 'ADD' then
    if p_date is null then raise exception 'Enter the date it is expected'; end if;
    insert into due_list_marks (company_id, loan_id, due_no, added, expect_on, note, updated_by)
    values (p_company, p_loan, p_due_no, true, p_date, nt, auth.uid())
    on conflict (loan_id, due_no) do update set added = true, expect_on = excluded.expect_on, status = 'OPEN', note = coalesce(excluded.note, due_list_marks.note),
      updated_by = auth.uid(), updated_at = now();
    what := 'added'; det := jsonb_build_object('due', p_due_no, 'expected', to_char(p_date, 'DD/MM/YYYY'));
  elsif p_action = 'POSTPONE' then
    if p_date is null then raise exception 'Enter the new date'; end if;
    if p_date < lo.loan_date then raise exception 'The new date is before the loan date'; end if;
    insert into due_list_marks (company_id, loan_id, due_no, expect_on, note, updated_by)
    values (p_company, p_loan, p_due_no, p_date, nt, auth.uid())
    on conflict (loan_id, due_no) do update set expect_on = excluded.expect_on, status = 'OPEN', note = coalesce(excluded.note, due_list_marks.note),
      updated_by = auth.uid(), updated_at = now();
    what := 'rescheduled'; det := jsonb_build_object('due', p_due_no, 'date', jsonb_build_array(to_char(coalesce(k.expect_on, dd), 'DD/MM/YYYY'), to_char(p_date, 'DD/MM/YYYY')));
  elsif p_action in ('NOT_COLLECTED', 'CHEQUE') then
    if p_action = 'CHEQUE' and chq is null then raise exception 'Enter the cheque number'; end if;
    if length(chq) > 30 or length(bk) > 60 then raise exception 'The cheque number or bank is too long'; end if;
    insert into due_list_marks (company_id, loan_id, due_no, status, cheque_no, cheque_bank, note, updated_by)
    values (p_company, p_loan, p_due_no, p_action, chq, bk, nt, auth.uid())
    on conflict (loan_id, due_no) do update set status = excluded.status, cheque_no = excluded.cheque_no, cheque_bank = excluded.cheque_bank,
      note = coalesce(excluded.note, due_list_marks.note), updated_by = auth.uid(), updated_at = now();
    what := case when p_action = 'CHEQUE' then 'cheque collected' else 'not collected' end;
    det := jsonb_strip_nulls(jsonb_build_object('due', p_due_no, 'cheque', chq, 'bank', bk, 'note', nt));
  elsif p_action = 'UNDO' then
    if k.loan_id is null then return; end if;
    if k.status <> 'OPEN' then
      update due_list_marks set status = 'OPEN', cheque_no = null, cheque_bank = null, updated_by = auth.uid(), updated_at = now()
       where loan_id = p_loan and due_no = p_due_no;
      what := 'undo ' || case when k.status = 'CHEQUE' then 'cheque collected' else 'not collected' end;
    else
      delete from due_list_marks where loan_id = p_loan and due_no = p_due_no;
      what := case when k.added then 'taken off the list' else 'reschedule undone' end;
    end if;
    det := jsonb_build_object('due', p_due_no);
  else
    raise exception 'Unknown action %', p_action;
  end if;
  perform act_put(act_ws_of(p_company), p_company, 'change', 'Dues list', p_loan::text || '/' || p_due_no, lo.name || ' · due ' || p_due_no || ': ' || what, det);
end $$;
revoke execute on function dues_list_set(uuid, uuid, integer, text, date, text, text, text) from public;
grant execute on function dues_list_set(uuid, uuid, integer, text, date, text, text, text) to authenticated;
