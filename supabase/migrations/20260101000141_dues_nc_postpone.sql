-- DUES LIST: NOT COLLECTED CARRIES ON, POSTPONE RULES (owner chose "Build A and B" of the Dues list review):
-- A. A due marked Not collected used to drop off the list the next week (only the next due's Overdue showed it). Now it
--    stays on every later week ("carried · NC dd/mm") until it is paid or postponed: due_list_marks.nc_on = the day it
--    was marked (set by Not collected, cleared by Undo / Postpone); dues_list lists it in later weeks as Open (to
--    collect again) and as Marked NC only in the week it was marked. Existing NC marks take their last change date.
-- B. Postpone needs a note; an AGENT may postpone a due at most N days after its due date (App setting ppdays, default 14,
--    0 = no limit; manager / administrator any date); due_list_marks.pp_count counts the postpones (shown "postponed 3×").
-- dues_list returns nc_on and pp_count too (return type changes: dropped and made again; called only by the app).
alter table due_list_marks add column if not exists nc_on date;
alter table due_list_marks add column if not exists pp_count integer not null default 0;
update due_list_marks set nc_on = updated_at::date where status = 'NOT_COLLECTED' and nc_on is null;
update due_list_marks set pp_count = 1 where expect_on is not null and not added and pp_count = 0;

create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop',
               'tbcolor', 'tbhead', 'tbcursor', 'tbtotal', 'tbbar', 'tbframe', 'dcorder', 'bsside', 'plside', 'lang', 'backclr',
               'mkdate', 'mkdup', 'mkover', 'mkbook', 'nrbold', 'nrsize', 'collgap', 'ppdays']
$$;

create or replace function dues_list_set(p_company uuid, p_loan uuid, p_due_no integer, p_action text, p_date date default null,
                                         p_cheque_no text default null, p_bank text default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare lo record; dd date; k due_list_marks; nt text := nullif(btrim(coalesce(p_note, '')), ''); chq text := nullif(btrim(coalesce(p_cheque_no, '')), '');
        bk text := nullif(btrim(coalesce(p_bank, '')), ''); what text; det jsonb; lim integer;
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
    -- 141 POSTPONE RULES (owner chose "note required, agents limited"): a note is needed (what was agreed, who called);
    -- an AGENT may move a due at most N days after its due date (App setting ppdays, default 14; 0 = no limit), a
    -- manager / administrator any date; the times it was postponed are counted (pp_count)
    if nt is null then raise exception 'Type a note: what the customer said and agreed (needed to postpone)'; end if;
    if current_role_name() = 'agent' then
      select case when w.app_settings->>'ppdays' ~ '^[0-9]{1,3}$' then (w.app_settings->>'ppdays')::int else 14 end into lim
        from workspaces w where w.id = act_ws_of(p_company);
      lim := coalesce(lim, 14);
      if lim > 0 and p_date > dd + lim then
        raise exception 'An agent can postpone up to % days after the due date (% → at most %). Ask a manager for a later date.',
          lim, to_char(dd, 'DD/MM/YYYY'), to_char(dd + lim, 'DD/MM/YYYY');
      end if;
    end if;
    insert into due_list_marks (company_id, loan_id, due_no, expect_on, note, updated_by, pp_count)
    values (p_company, p_loan, p_due_no, p_date, nt, auth.uid(), 1)
    on conflict (loan_id, due_no) do update set expect_on = excluded.expect_on, status = 'OPEN', note = coalesce(excluded.note, due_list_marks.note),
      nc_on = null, pp_count = due_list_marks.pp_count + 1, updated_by = auth.uid(), updated_at = now();
    what := 'rescheduled'; det := jsonb_build_object('due', p_due_no, 'note', nt, 'date', jsonb_build_array(to_char(coalesce(k.expect_on, dd), 'DD/MM/YYYY'), to_char(p_date, 'DD/MM/YYYY')));
  elsif p_action in ('NOT_COLLECTED', 'CHEQUE') then
    if p_action = 'CHEQUE' and chq is null then raise exception 'Enter the cheque number'; end if;
    if length(chq) > 30 or length(bk) > 60 then raise exception 'The cheque number or bank is too long'; end if;
    insert into due_list_marks (company_id, loan_id, due_no, status, cheque_no, cheque_bank, note, updated_by, nc_on)
    values (p_company, p_loan, p_due_no, p_action, chq, bk, nt, auth.uid(), case when p_action = 'NOT_COLLECTED' then current_date end)
    on conflict (loan_id, due_no) do update set status = excluded.status, cheque_no = excluded.cheque_no, cheque_bank = excluded.cheque_bank, nc_on = excluded.nc_on,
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
      update due_list_marks set status = 'OPEN', cheque_no = null, cheque_bank = null, nc_on = null, updated_by = auth.uid(), updated_at = now()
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

drop function if exists dues_list(uuid, date, date);
create or replace function dues_list(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, expect_on date, carried boolean, added boolean, amount numeric, to_pay numeric,
              customer text, party_code text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, state text, paid_week numeric, cheque_no text, cheque_bank text, note text, by_name text, at timestamptz,
              overdue numeric, last_due date, balance numeric, descr text, pr_name text, left_now numeric, nc_on date, pp_count integer)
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
  a as (select * from al where al.paid < al.amount),
  -- per loan, AS ON NOW: overdue = dues dated before the week still unpaid (so Overdue + To pay = Loan detail's Pending),
  -- the balance, the last due (the closing date)
  lt as (select nw.loan_id, sum(case when nw.due_date < p_from then nw.amount - nw.paid else 0 end) od,
                sum(nw.amount - nw.paid) bal, max(nw.due_date) last from nw group by nw.loan_id),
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
  ph as (select distinct g.loan_id from agent_collections g
          where g.company_id = p_company and g.coll_date between p_from and p_to and g.status in ('WAITING', 'APPROVED')
            and g.loan_id in (select pick.loan_id from pick)),
  -- what the receipts have paid on THIS due as on now (oldest first); a receipt that went to older dues is not counted here
  cv as (select pick.*, coalesce(nw.paid, pick.paid) paid_now
           from pick left join nw on nw.loan_id = pick.loan_id and nw.due_no = pick.due_no)
  select cv.loan_id, cv.due_no, cv.due_date, cv.mk_on, cv.show_on < p_from, coalesce(cv.mk_added, false), cv.amount, (cv.amount - cv.paid)::numeric,
         p.name, p.code, p.phone, ln.name, l.loan_date, l.frequency, l.every_days, l.n_dues, r.loan_amount,
         -- POSTED (shown "Posted": the week's saved Collections lines cover the due in full) comes FIRST, so a cheque or a
         -- not-collected mark that was then posted reads Posted (owner: "Posted full fills the line")
         case when cv.paid_now >= cv.amount then 'COLLECTED'
              when cv.mk_status = 'NOT_COLLECTED' and coalesce(cv.nc_on, p_from) >= p_from then 'NOT_COLLECTED'   -- marked in this week
              when cv.mk_status = 'CHEQUE' then 'CHEQUE'
              when cv.show_on > p_to then 'POSTPONED'
              when ph.loan_id is not null then 'PHONE'
              when cv.paid_now > cv.paid then 'PART'
              else 'OPEN' end,
         (cv.paid_now - cv.paid)::numeric, cv.cheque_no, cv.cheque_bank, cv.note,
         (select coalesce(u.name, u.login_name) from app_users u where u.user_id = cv.updated_by limit 1), cv.updated_at,
         coalesce(lt.od, 0)::numeric, lt.last, coalesce(lt.bal, 0)::numeric, ld.descr, ld.pr_name,
         -- what is still left on the due as on now: a part payment's rest
         greatest(0, cv.amount - cv.paid_now)::numeric,
         case when cv.mk_status = 'NOT_COLLECTED' then cv.nc_on end, coalesce(cv.pp_count, 0)
    from cv join loans l on l.id = cv.loan_id
    join loan_rpt_loans(p_company) r on r.id = l.id
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join ph on ph.loan_id = cv.loan_id
    left join lt on lt.loan_id = cv.loan_id
    left join loan_dues ld on ld.loan_id = cv.loan_id and ld.due_no = cv.due_no
   order by cv.show_on, ln.name nulls last, p.name, l.loan_date, cv.due_no;
end $$;

revoke execute on function dues_list(uuid, date, date) from public;
grant execute on function dues_list(uuid, date, date) to authenticated;
