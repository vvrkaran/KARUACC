-- DUES LIST FORMATS (owner: "Format 2 versions Full / Short. Full: Expected dt, Name, Loan amount, Loan dt, Due details,
-- Overdue amount, Closing date, Balance, Desc, Pr.Name, To pay. Short: Expected dt, Name, Loan amount, Loan dt, Balance,
-- Desc, Pr.Name, To pay"): dues_list also returns, per row, the loan's OVERDUE before the week (unpaid dues dated before
-- it), its last due date (the closing date), its BALANCE before the week (dues still unpaid, oldest first) and the due's
-- Desc / Pr.Name (loan_dues). The return type changes, so the function is dropped and made again (called only by the app).
drop function if exists dues_list(uuid, date, date);
create or replace function dues_list(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, expect_on date, carried boolean, added boolean, amount numeric, to_pay numeric,
              customer text, party_code text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, state text, paid_week numeric, cheque_no text, cheque_bank text, note text, by_name text, at timestamptz,
              overdue numeric, last_due date, balance numeric, descr text, pr_name text)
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
         case when cv.mk_status = 'NOT_COLLECTED' then 'NOT_COLLECTED'
              when cv.mk_status = 'CHEQUE' then 'CHEQUE'
              when cv.show_on > p_to then 'POSTPONED'
              when ph.loan_id is not null then 'PHONE'
              when coalesce(wk.amt, 0) >= cv.cum then 'COLLECTED'
              when coalesce(wk.amt, 0) > cv.cum - (cv.amount - cv.paid) then 'PART'
              else 'OPEN' end,
         coalesce(wk.amt, 0)::numeric, cv.cheque_no, cv.cheque_bank, cv.note,
         (select coalesce(u.name, u.login_name) from app_users u where u.user_id = cv.updated_by limit 1), cv.updated_at,
         coalesce(lt.od, 0)::numeric, lt.last, coalesce(lt.bal, 0)::numeric, ld.descr, ld.pr_name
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

revoke execute on function dues_list(uuid, date, date) from public;
grant execute on function dues_list(uuid, date, date) to authenticated;
