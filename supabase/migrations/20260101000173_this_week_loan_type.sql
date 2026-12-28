-- THIS WEEK, LEDGER BUTTON (owner, 28/12/2026, on the Call list: "now add a Ledger icon so we can see the detail"):
-- week_summary's Call list and Came back rows also carry the loan type (frequency, every_days) for the loan ledger pop-up.
-- Otherwise the same as migration 172. LIVE DATA: replaces a read-only function; no rows, columns or settings are changed.

create or replace function week_summary(p_company uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; pe date := p_from - 1;
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can see this' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'Choose a week'; end if;
  with
  wo as (select w.loan_id from loan_writeoffs w join loans l on l.id = w.loan_id where l.company_id = p_company and w.wo_date <= p_to),
  hl as (select l.id, l.loan_amount, l.loan_date, l.party_id, l.frequency, l.every_days from loans l
          where l.company_id = p_company and l.parent_id is null and l.loan_date <= p_to and l.id not in (select loan_id from wo)),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last,
                sum(c.amount) filter (where c.coll_date >= p_from) wk
           from collections c where c.company_id = p_company and c.coll_date <= p_to group by c.loan_id),
  a1 as (select * from loan_due_alloc(p_company, p_to)),
  a0 as (select * from loan_due_alloc(p_company, pe)),
  m1 as (select a.loan_id, count(*) filter (where a.due_date <= p_to and (a.paid_on is null or a.paid_on > p_to)) n from a1 a group by a.loan_id),
  m0 as (select a.loan_id, count(*) filter (where a.due_date <= pe and (a.paid_on is null or a.paid_on > pe)) n from a0 a group by a.loan_id),
  run as (select hl.id, hl.party_id, hl.loan_date, hl.loan_amount, hl.frequency, hl.every_days, (hl.loan_amount - coalesce(cs.tot, 0)) bal, cs.last, coalesce(cs.wk, 0) wk,
                 coalesce(m1.n, 0) n1, coalesce(m0.n, 0) n0, (nm.mode = 'NPA') npa
            from hl left join cs on cs.loan_id = hl.id left join m1 on m1.loan_id = hl.id left join m0 on m0.loan_id = hl.id
            left join loan_npa_marks nm on nm.loan_id = hl.id
           where hl.loan_amount - coalesce(cs.tot, 0) > 0),
  bk as (select case when npa then 'npa' when n1 = 0 then 'b0' when n1 = 1 then 'b1' when n1 = 2 then 'b2' else 'b3' end b,
                count(*) n, sum(bal) bal,
                count(*) filter (where (case when npa then 'npa' when n0 = 0 then 'b0' when n0 = 1 then 'b1' when n0 = 2 then 'b2' else 'b3' end)
                                       = (case when npa then 'npa' when n1 = 0 then 'b0' when n1 = 1 then 'b1' when n1 = 2 then 'b2' else 'b3' end)) same
           from run group by 1),
  bp as (select case when npa then 'npa' when n0 = 0 then 'b0' when n0 = 1 then 'b1' when n0 = 2 then 'b2' else 'b3' end b, count(*) n
           from run where loan_date <= pe group by 1),
  lst as (select run.*, p.name pname, nullif(p.phone, '') ph, ln.name lname
            from run join parties p on p.id = run.party_id left join lines ln on ln.id = p.line_id)
  select jsonb_build_object(
    'due', (select coalesce(sum(a.amount), 0) from a1 a join hl on hl.id = a.loan_id where a.due_date between p_from and p_to),
    'paid_due', (select coalesce(sum(a.paid), 0) from a1 a join hl on hl.id = a.loan_id where a.due_date between p_from and p_to),
    'collected', (select coalesce(sum(c.amount), 0) from collections c where c.company_id = p_company and c.coll_date between p_from and p_to),
    'receipts', (select count(*) from collections c where c.company_id = p_company and c.coll_date between p_from and p_to),
    'lent_n', (select count(*) from loans l where l.company_id = p_company and l.parent_id is null and l.loan_date between p_from and p_to),
    'lent', (select coalesce(sum(l.loan_amount), 0) from loans l where l.company_id = p_company and l.parent_id is null and l.loan_date between p_from and p_to),
    'next_due', (select coalesce(sum(a.amount - a.paid), 0) from a1 a join hl on hl.id = a.loan_id where a.due_date between p_to + 1 and p_to + 7),
    'running', (select count(*) from run), 'balance', (select coalesce(sum(bal), 0) from run),
    'buckets', (select coalesce(jsonb_object_agg(bk.b, jsonb_build_object('n', bk.n, 'bal', bk.bal, 'prev', coalesce(bp.n, 0))), '{}') from bk left join bp on bp.b = bk.b),
    'buckets_prev_only', (select coalesce(jsonb_object_agg(bp.b, bp.n), '{}') from bp where bp.b not in (select b from bk)),
    'slipping', (select coalesce(jsonb_agg(jsonb_build_object('loan_id', id, 'customer', pname, 'line', lname, 'phone', ph, 'loan_date', loan_date,
                   'loan_amount', loan_amount, 'frequency', frequency, 'every_days', every_days, 'missed', n1, 'balance', bal, 'last_paid', last) order by bal desc), '[]')
                 from lst where not coalesce(npa, false) and n1 >= 2 and n0 < 2 and loan_date <= pe),
    'back', (select coalesce(jsonb_agg(jsonb_build_object('loan_id', id, 'customer', pname, 'line', lname, 'phone', ph, 'loan_date', loan_date,
                   'loan_amount', loan_amount, 'frequency', frequency, 'every_days', every_days, 'missed', n1, 'was', n0, 'paid', wk, 'balance', bal, 'last_paid', last) order by wk desc), '[]')
                 from lst where n0 >= 1 and n1 < n0 and wk > 0)
  ) into r;
  return r;
end $$;
revoke all on function week_summary(uuid, date, date) from public, anon;
grant execute on function week_summary(uuid, date, date) to authenticated;
