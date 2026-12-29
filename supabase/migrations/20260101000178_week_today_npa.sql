-- THIS WEEK: RECEIPTS TO TODAY IN CARD 1, NPA LEFT OUT (owner, 29/12/2026: "Count receipts to today" for "How much came
-- in?"; "Second includes NPA - which we are not monitoring").
--   week_facts          loans MARKED NPA (loan_npa_marks, by today; migration 169: NPA = the mark only) stay in the open
--                       list with npa = true (card 2 has the tabs Live / NPA) and are left out of every other figure
--                       (card 1, the quiet list, paid off, money with customers); new keys due_wk / paid_now (the week's dues and how much of them is paid by
--                       TODAY, oldest dues first, the short tolerance counts as paid), paid_wk (the same at the week end)
--                       and npa_n / npa_bal (running NPA loans left out, and their balance).
--   week_due_customers  (By customer) the same: NPA loans left out, "paid of it" by TODAY; in_grace is always false now
--                       (no grace days on This week). Same columns, so nothing else changes.
-- Read only: changes no data. LOAD: as before (week_facts about 0.9 s on 12,000 made-up loans). Safe to re-run.
create or replace function week_facts(p_company uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; pe date := p_from - 1; td date := greatest(current_date, p_to);
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can see this' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'Choose a week'; end if;
  with
  wo as (select w.loan_id from loan_writeoffs w join loans l on l.id = w.loan_id where l.company_id = p_company and w.wo_date <= td),
  -- 178: loans MARKED NPA (by today; owner: "NPA - which we are not monitoring"; "For second question give 2 tabs: NPA and
  -- Live"): kept in the open list with npa = true (the page shows them on its own tab), left out of every other figure
  np as (select m.loan_id from loan_npa_marks m join loans l on l.id = m.loan_id where l.company_id = p_company and m.mode = 'NPA' and m.set_at::date <= td),
  hl as (select l.id, l.loan_amount, l.loan_date, l.party_id, l.frequency, l.every_days, l.n_dues, l.first_due from loans l
          where l.company_id = p_company and l.parent_id is null and l.loan_date <= td and l.id not in (select loan_id from wo)),
  lv as (select hl.id from hl where hl.id not in (select loan_id from np)),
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
                coalesce(cs.tot1, 0) tot1, coalesce(cs.aft, 0) aft, (hl.id in (select loan_id from np)) npa
           from hl join parties p on p.id = hl.party_id left join lines ln on ln.id = p.line_id
           left join cs on cs.loan_id = hl.id)
  select jsonb_build_object(
    'today', td,
    -- 178 card 1 with receipts to TODAY (owner: "Count receipts to today"): the week's dues and how much of them is paid now
    'due_wk', (select coalesce(sum(a.amount), 0) from rn a join lv on lv.id = a.loan_id where a.due_date between p_from and p_to),
    'paid_now', (select coalesce(sum(a.paid + a.short), 0) from rn a join lv on lv.id = a.loan_id where a.due_date between p_from and p_to),
    'paid_wk', (select coalesce(sum(a.paid + a.short), 0) from r1 a join lv on lv.id = a.loan_id where a.due_date between p_from and p_to),
    'npa_n', (select count(*) from loans l join np on np.loan_id = l.id left join cs on cs.loan_id = l.id
               where l.parent_id is null and l.id not in (select loan_id from wo) and l.loan_amount - coalesce(cs.tot, 0) > 0),
    'npa_bal', (select coalesce(sum(l.loan_amount - coalesce(cs.tot, 0)), 0) from loans l join np on np.loan_id = l.id left join cs on cs.loan_id = l.id
               where l.parent_id is null and l.id not in (select loan_id from wo) and l.loan_amount - coalesce(cs.tot, 0) > 0),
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
               from lx join ow on ow.loan_id = lx.id where not lx.npa and lx.loan_amount - lx.tot > 0 and coalesce(lx.last, lx.loan_date) <= td - 15),
    'closed_n', (select count(*) from lx where not lx.npa and lx.loan_date <= p_to and lx.tot1 >= lx.loan_amount and lx.tot0 < lx.loan_amount),
    'closed_amt', (select coalesce(sum(lx.loan_amount), 0) from lx where not lx.npa and lx.loan_date <= p_to and lx.tot1 >= lx.loan_amount and lx.tot0 < lx.loan_amount),
    'bal_prev', (select coalesce(sum(lx.loan_amount - lx.tot0), 0) from lx where not lx.npa and lx.loan_date <= pe and lx.loan_amount - lx.tot0 > 0),
    'bal_now', (select coalesce(sum(lx.loan_amount - lx.tot1), 0) from lx where not lx.npa and lx.loan_date <= p_to and lx.loan_amount - lx.tot1 > 0)
  ) into r;
  return r;
end $$;
revoke all on function week_facts(uuid, date, date) from public, anon;
grant execute on function week_facts(uuid, date, date) to authenticated;

create or replace function week_due_customers(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, customer text, line text, phone text, loan_date date, loan_amount numeric, frequency text, every_days integer,
              n_due integer, due numeric, paid numeric, balance numeric, last_paid date, in_grace boolean, grace integer)
language plpgsql stable security definer set search_path = public as $$
declare td date := greatest(current_date, p_to);
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can see this' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'Choose a week'; end if;
  return query
  with
  wo as (select w.loan_id from loan_writeoffs w join loans l on l.id = w.loan_id where l.company_id = p_company and w.wo_date <= td),
  np as (select m.loan_id from loan_npa_marks m join loans l on l.id = m.loan_id where l.company_id = p_company and m.mode = 'NPA' and m.set_at::date <= td),
  hl as (select l.id, l.loan_amount, l.loan_date, l.party_id, l.frequency, l.every_days from loans l
          where l.company_id = p_company and l.parent_id is null and l.loan_date <= p_to and l.id not in (select wo.loan_id from wo)
            and l.id not in (select np.loan_id from np)),
  ra as materialized (select * from loan_due_alloc(p_company, td)),
  wk as (select a.loan_id, count(*)::int n, sum(a.amount) due, sum(a.paid + a.short) paid
           from ra a join hl on hl.id = a.loan_id where a.due_date between p_from and p_to group by a.loan_id),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last
           from collections c where c.company_id = p_company and c.coll_date <= td group by c.loan_id)
  select hl.id, p.name::text, ln.name::text, nullif(p.phone, '')::text, hl.loan_date, hl.loan_amount, hl.frequency::text, hl.every_days,
         wk.n, wk.due, wk.paid, hl.loan_amount - coalesce(cs.tot, 0), cs.last, false, 0
    from hl join wk on wk.loan_id = hl.id join parties p on p.id = hl.party_id left join lines ln on ln.id = p.line_id
    left join cs on cs.loan_id = hl.id
   order by wk.due - wk.paid desc, p.name;
end $$;
revoke all on function week_due_customers(uuid, date, date) from public, anon;
grant execute on function week_due_customers(uuid, date, date) to authenticated;
