-- DUES LIST: STATES, PART PAYMENT, NOTES (owner: "instead of done, say Posted; status will be Collected, Postponed,
-- Marked NC, Posted; Posted full fills the line"; "how to handle part payment?"; "how to add notes"):
-- dues_list: Posted (state COLLECTED: the week's saved Collections lines cover the due) now comes BEFORE the hand marks,
-- so a cheque / not-collected row that was then posted in full reads Posted; new column left_now = what is still left on
-- the due after the week's posted receipts (a part payment's rest). dues_list_set: action NOTE (a note only, the state
-- stays; empty = clear). The return type changes, so dues_list is dropped and made again (called only by the app).
drop function if exists dues_list(uuid, date, date);
create or replace function dues_list(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, expect_on date, carried boolean, added boolean, amount numeric, to_pay numeric,
              customer text, party_code text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, state text, paid_week numeric, cheque_no text, cheque_bank text, note text, by_name text, at timestamptz,
              overdue numeric, last_due date, balance numeric, descr text, pr_name text, left_now numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 31 then raise exception 'Choose at most a month'; end if;
  return query
  with al as (select * from loan_due_alloc(p_company, p_from - 1) y),
  a as (select * from al where al.paid < al.amount),
  -- per loan, before the week: overdue (unpaid dues dated before it), the balance, the last due (the closing date)
  lt as (select al.loan_id, sum(case when al.due_date < p_from then al.amount - al.paid else 0 end) od,
                sum(al.amount - al.paid) bal, max(al.due_date) last from al group by al.loan_id),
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
         -- POSTED (shown "Posted": the week's saved Collections lines cover the due in full) comes FIRST, so a cheque or a
         -- not-collected mark that was then posted reads Posted (owner: "Posted full fills the line")
         case when coalesce(wk.amt, 0) >= cv.cum then 'COLLECTED'
              when cv.mk_status = 'NOT_COLLECTED' then 'NOT_COLLECTED'
              when cv.mk_status = 'CHEQUE' then 'CHEQUE'
              when cv.show_on > p_to then 'POSTPONED'
              when ph.loan_id is not null then 'PHONE'
              when coalesce(wk.amt, 0) > cv.cum - (cv.amount - cv.paid) then 'PART'
              else 'OPEN' end,
         coalesce(wk.amt, 0)::numeric, cv.cheque_no, cv.cheque_bank, cv.note,
         (select coalesce(u.name, u.login_name) from app_users u where u.user_id = cv.updated_by limit 1), cv.updated_at,
         coalesce(lt.od, 0)::numeric, lt.last, coalesce(lt.bal, 0)::numeric, ld.descr, ld.pr_name,
         -- what is still left on the due after the week's posted receipts (oldest first): a part payment's rest
         greatest(0, least(cv.amount - cv.paid, cv.cum - coalesce(wk.amt, 0)))::numeric
    from cv join loans l on l.id = cv.loan_id
    join loan_rpt_loans(p_company) r on r.id = l.id
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join wk on wk.loan_id = cv.loan_id
    left join ph on ph.loan_id = cv.loan_id
    left join lt on lt.loan_id = cv.loan_id
    left join loan_dues ld on ld.loan_id = cv.loan_id and ld.due_no = cv.due_no
   order by cv.show_on, ln.name nulls last, p.name, l.loan_date, cv.due_no;
end $$;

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
  elsif p_action = 'NOTE' then
    -- a note on the row only (owner: "how to add notes"); the state stays; an empty note clears it
    if k.loan_id is null then
      if nt is null then return; end if;
      insert into due_list_marks (company_id, loan_id, due_no, note, updated_by) values (p_company, p_loan, p_due_no, nt, auth.uid());
    elsif nt is null and k.status = 'OPEN' and not k.added and k.expect_on is null then
      delete from due_list_marks where loan_id = p_loan and due_no = p_due_no;
    else
      update due_list_marks set note = nt, updated_by = auth.uid(), updated_at = now() where loan_id = p_loan and due_no = p_due_no;
    end if;
    what := case when nt is null then 'note cleared' else 'note' end;
    det := jsonb_strip_nulls(jsonb_build_object('due', p_due_no, 'note', jsonb_build_array(k.note, nt)));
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

revoke execute on function dues_list(uuid, date, date) from public;
grant execute on function dues_list(uuid, date, date) to authenticated;
