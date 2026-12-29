-- THIS WEEK ON FACTS ONLY (owner, 29/12/2026: "It is confusing. Frame other reliable questions"; "Reliable questions and
-- table without depending on grace period. Additionally we can over reach (beyond as on) available data till current date to
-- show status. For example 20/12 monthly, he paid 22/12, we are checking on 21/12: this customer we can leave as we have
-- future receipts").
-- week_facts(company, from, to): for the This week page, in one call per company:
--   open   every running loan with a due on or before the week's last day that was not paid by then (oldest dues are paid
--          first; the Settings short tolerance counts as paid), with what was unpaid at the week end, what came in AFTER the
--          week up to TODAY, and what is still unpaid today on those same dues (0 = settled since: the page leaves it out of
--          the lists). No grace days.
--   quiet  running loans that OWE something today (a due on or before today not fully paid) and whose last receipt (or the
--          loan date, when nothing came yet) is 15 or more days before today: the page filters 15 / 30 / 60 days (a customer
--          who paid ahead is never in it).
--   closed_n, closed_amt   loans paid off within the week; bal_prev / bal_now   money with customers at the end of the week
--          before and of this week (same loans).
-- Written-off loans are left out. Administrator / manager only, like week_summary. Read only: changes no data.
-- LOAD: two runs of loan_due_alloc (the week end and today), like week_summary; only when the This week page opens or the
-- week changes. Safe to re-run.
create or replace function week_facts(p_company uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; pe date := p_from - 1; td date := greatest(current_date, p_to);
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can see this' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'Choose a week'; end if;
  with
  wo as (select w.loan_id from loan_writeoffs w join loans l on l.id = w.loan_id where l.company_id = p_company and w.wo_date <= td),
  hl as (select l.id, l.loan_amount, l.loan_date, l.party_id, l.frequency, l.every_days, l.n_dues, l.first_due from loans l
          where l.company_id = p_company and l.parent_id is null and l.loan_date <= td and l.id not in (select loan_id from wo)),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last,
                coalesce(sum(c.amount) filter (where c.coll_date <= pe), 0) tot0,
                coalesce(sum(c.amount) filter (where c.coll_date <= p_to), 0) tot1,
                coalesce(sum(c.amount) filter (where c.coll_date > p_to), 0) aft
           from collections c where c.company_id = p_company and c.coll_date <= td group by c.loan_id),
  -- each allocation worked out ONCE on its own (materialized), then joined: joined inside, the planner ran it far slower
  r1 as materialized (select * from loan_due_alloc(p_company, p_to)),
  rn as materialized (select * from loan_due_alloc(p_company, td)),
  a1 as (select a.* from r1 a join hl on hl.id = a.loan_id where a.due_date <= p_to and a.paid + a.short < a.amount),
  an as (select a.* from rn a join hl on hl.id = a.loan_id where a.due_date <= p_to and a.paid + a.short < a.amount),
  u1 as (select loan_id, min(due_date) oldest, count(*)::int n, sum(amount - paid) amt from a1 group by loan_id),
  un as (select loan_id, count(*)::int n, sum(amount - paid) amt from an group by loan_id),
  -- a loan that owes something TODAY (a due on or before today not fully paid): only those can be "not paying"
  ow as (select a.loan_id, count(*)::int n, sum(a.amount - a.paid) amt, min(a.due_date) oldest from rn a
          where a.due_date <= td and a.paid + a.short < a.amount group by a.loan_id),
  lx as (select hl.*, p.name pname, nullif(p.phone, '') ph, ln.name lname, coalesce(cs.tot, 0) tot, cs.last, coalesce(cs.tot0, 0) tot0,
                coalesce(cs.tot1, 0) tot1, coalesce(cs.aft, 0) aft, (nm.mode = 'NPA') npa
           from hl join parties p on p.id = hl.party_id left join lines ln on ln.id = p.line_id
           left join cs on cs.loan_id = hl.id left join loan_npa_marks nm on nm.loan_id = hl.id)
  select jsonb_build_object(
    'today', td,
    'open', (select coalesce(jsonb_agg(jsonb_build_object('loan_id', lx.id, 'customer', lx.pname, 'phone', lx.ph, 'line', lx.lname,
                  'loan_date', lx.loan_date, 'loan_amount', lx.loan_amount, 'frequency', lx.frequency, 'every_days', lx.every_days, 'n_dues', lx.n_dues,
                  'oldest', u1.oldest, 'days', p_to - u1.oldest, 'in_week', u1.oldest >= p_from, 'dues_wk', u1.n, 'unpaid_wk', u1.amt,
                  'paid_after', lx.aft, 'dues_now', coalesce(un.n, 0), 'unpaid_now', coalesce(un.amt, 0),
                  'balance', lx.loan_amount - lx.tot, 'last_paid', lx.last, 'npa', coalesce(lx.npa, false)) order by u1.oldest, lx.pname), '[]')
               from u1 join lx on lx.id = u1.loan_id left join un on un.loan_id = u1.loan_id
              where lx.loan_amount - lx.tot1 > 0),
    'quiet', (select coalesce(jsonb_agg(jsonb_build_object('loan_id', lx.id, 'customer', lx.pname, 'phone', lx.ph, 'line', lx.lname,
                  'loan_date', lx.loan_date, 'loan_amount', lx.loan_amount, 'frequency', lx.frequency, 'every_days', lx.every_days, 'n_dues', lx.n_dues,
                  'last_paid', lx.last, 'days', td - coalesce(lx.last, lx.loan_date), 'balance', lx.loan_amount - lx.tot,
                  'dues_now', ow.n, 'unpaid_now', ow.amt, 'oldest', ow.oldest,
                  'npa', coalesce(lx.npa, false)) order by coalesce(lx.last, lx.loan_date), lx.pname), '[]')
               from lx join ow on ow.loan_id = lx.id where lx.loan_amount - lx.tot > 0 and coalesce(lx.last, lx.loan_date) <= td - 15),
    'closed_n', (select count(*) from lx where lx.loan_date <= p_to and lx.tot1 >= lx.loan_amount and lx.tot0 < lx.loan_amount),
    'closed_amt', (select coalesce(sum(lx.loan_amount), 0) from lx where lx.loan_date <= p_to and lx.tot1 >= lx.loan_amount and lx.tot0 < lx.loan_amount),
    'bal_prev', (select coalesce(sum(lx.loan_amount - lx.tot0), 0) from lx where lx.loan_date <= pe and lx.loan_amount - lx.tot0 > 0),
    'bal_now', (select coalesce(sum(lx.loan_amount - lx.tot1), 0) from lx where lx.loan_date <= p_to and lx.loan_amount - lx.tot1 > 0)
  ) into r;
  return r;
end $$;
revoke all on function week_facts(uuid, date, date) from public, anon;
grant execute on function week_facts(uuid, date, date) to authenticated;
