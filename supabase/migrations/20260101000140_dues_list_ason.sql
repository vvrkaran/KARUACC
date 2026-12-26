-- DUES LIST AS ON DATE, OLDEST FIRST (owner, comparing a dues list row with Loan detail: "Loan detail report is correct.
-- Only Due list is wrong. Always it should show Overdue / Balance as on date and while loan collection addressed different
-- due, it shouldn't show 5000 of 10000. This 5000 never related to Due List's due"): dues_list worked Overdue / Balance out
-- BEFORE the week and laid the week's receipts on the dues of the list only, so a receipt that (in the accounts, oldest
-- first) finished an OLDER due showed as a part payment of the listed due. Now: Overdue / Balance are AS ON NOW (today,
-- or the end of a later week) from loan_due_alloc, Overdue = dues dated before the week still unpaid; a listed due's
-- state and part payment come from what loan_due_alloc says was paid ON THAT DUE (paid_week = paid on it since the week
-- started, left_now = what is left on it). Which dues are listed is unchanged (unpaid before the week, marks).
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
  c as (select a.*, m.added mk_added, m.expect_on mk_on, m.status mk_status, m.cheque_no, m.cheque_bank, m.note, m.updated_by, m.updated_at,
               coalesce(m.expect_on, a.due_date) show_on
          from a left join m on m.loan_id = a.loan_id and m.due_no = a.due_no),
  pick as (select c.* from c
            where (c.show_on between p_from and p_to)                                              -- expected in the week
               or (c.due_date between p_from and p_to and c.mk_on > p_to)                          -- rescheduled after it
               or (c.show_on < p_from and (c.mk_added or c.mk_on is not null) and c.mk_status = 'OPEN')),   -- carried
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
              when cv.mk_status = 'NOT_COLLECTED' then 'NOT_COLLECTED'
              when cv.mk_status = 'CHEQUE' then 'CHEQUE'
              when cv.show_on > p_to then 'POSTPONED'
              when ph.loan_id is not null then 'PHONE'
              when cv.paid_now > cv.paid then 'PART'
              else 'OPEN' end,
         (cv.paid_now - cv.paid)::numeric, cv.cheque_no, cv.cheque_bank, cv.note,
         (select coalesce(u.name, u.login_name) from app_users u where u.user_id = cv.updated_by limit 1), cv.updated_at,
         coalesce(lt.od, 0)::numeric, lt.last, coalesce(lt.bal, 0)::numeric, ld.descr, ld.pr_name,
         -- what is still left on the due as on now: a part payment's rest
         greatest(0, cv.amount - cv.paid_now)::numeric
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
