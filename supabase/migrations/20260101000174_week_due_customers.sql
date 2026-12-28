-- THIS WEEK, "HOW MUCH CAME IN" BY CUSTOMER (owner, 28/12/2026, on the By company pop-up: "I need not company, I need
-- customers here"): week_due_customers(company, from, to) = each loan with dues in the week: the customer, line, phone,
-- the loan, what fell due in the week, how much of it was paid by the week end (oldest dues first, loan_due_alloc, the
-- same figures as week_summary's due / paid_due) and the balance. Read only when the pop-up is opened.
-- LIVE DATA: a new read-only function; no rows, columns or settings are changed.
create or replace function week_due_customers(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, customer text, line text, phone text, loan_date date, loan_amount numeric, frequency text, every_days integer,
              n_due integer, due numeric, paid numeric, balance numeric, last_paid date)
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can see this' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'Choose a week'; end if;
  return query
  with
  wo as (select w.loan_id from loan_writeoffs w join loans l on l.id = w.loan_id where l.company_id = p_company and w.wo_date <= p_to),
  hl as (select l.id, l.loan_amount, l.loan_date, l.party_id, l.frequency, l.every_days from loans l
          where l.company_id = p_company and l.parent_id is null and l.loan_date <= p_to and l.id not in (select wo.loan_id from wo)),
  wk as (select a.loan_id, count(*)::int n, sum(a.amount) due, sum(a.paid) paid
           from loan_due_alloc(p_company, p_to) a where a.due_date between p_from and p_to group by a.loan_id),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last
           from collections c where c.company_id = p_company and c.coll_date <= p_to group by c.loan_id)
  select hl.id, p.name::text, ln.name::text, nullif(p.phone, '')::text, hl.loan_date, hl.loan_amount, hl.frequency::text, hl.every_days,
         wk.n, wk.due, wk.paid, hl.loan_amount - coalesce(cs.tot, 0), cs.last
    from hl join wk on wk.loan_id = hl.id join parties p on p.id = hl.party_id left join lines ln on ln.id = p.line_id
    left join cs on cs.loan_id = hl.id
   order by wk.due - wk.paid desc, p.name;
end $$;
revoke all on function week_due_customers(uuid, date, date) from public, anon;
grant execute on function week_due_customers(uuid, date, date) to authenticated;
