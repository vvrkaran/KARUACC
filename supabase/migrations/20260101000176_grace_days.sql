-- GRACE DAYS BY LOAN TYPE (owner, 28/12/2026: a monthly due on Sunday 20/12 paid on Monday 21/12 showed as "missed" in the
-- week to 20/12; "apply grace logic for monthly or every 2 weeks loans"; chose the suggested defaults): new App settings
-- (Settings > Loans) grw (Weekly, standard 0), gr10 (Every 10 days, 3), gr14 (Every 2 weeks / 15 days, 3), grm (Monthly, 7);
-- Daily 0, any other N days about N / 4 (at most 7). week_summary counts a due as MISSED on a day only when it is more than
-- its grace days old then and not yet paid (This week: Who is slipping, Who came back, How customers are paying);
-- week_due_customers adds in_grace / grace. Loan detail, Loan status, NPA and the Dues list are unchanged.
-- LIVE DATA: no rows, columns or settings are changed (the new settings read their standard values until saved).

create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop',
               'tbcolor', 'tbhead', 'tbcursor', 'tbtotal', 'tbbar', 'tbframe', 'dcorder', 'bsside', 'plside', 'lang', 'backclr',
               'mkdate', 'mkdup', 'mkover', 'mkbook', 'nrbold', 'nrsize', 'collgap', 'ppdays', 'shortpct', 'shortcap', 'fugrace', 'duewk', 'odword', 'rpdays', 'grw', 'gr10', 'gr14', 'grm']
$$;

create or replace function loan_grace_days(p_company uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'w', coalesce(case when s->>'grw' ~ '^[0-9]{1,2}$' then least(30, (s->>'grw')::int) end, 0),
    'd10', coalesce(case when s->>'gr10' ~ '^[0-9]{1,2}$' then least(30, (s->>'gr10')::int) end, 3),
    'd14', coalesce(case when s->>'gr14' ~ '^[0-9]{1,2}$' then least(30, (s->>'gr14')::int) end, 3),
    'm', coalesce(case when s->>'grm' ~ '^[0-9]{1,2}$' then least(30, (s->>'grm')::int) end, 7))
    from (select coalesce((select w.app_settings from companies c join workspaces w on w.id = c.workspace_id where c.id = p_company), '{}'::jsonb) s) x
$$;
revoke all on function loan_grace_days(uuid) from public;
revoke all on function loan_grace_days(uuid) from authenticated;

-- the grace of one loan: Daily 0, Weekly w, Every 10 days d10, Every 2 weeks / 15 days d14, Monthly m, any other N days
-- about a quarter of N (at most 7)
create or replace function loan_grace_of(g jsonb, p_freq text, p_every integer) returns integer
language sql immutable as $$
  select case when p_freq = 'MONTHLY' then (g->>'m')::int
              when coalesce(p_every, 1) <= 1 then 0
              when p_every = 7 then (g->>'w')::int
              when p_every = 10 then (g->>'d10')::int
              when p_every in (14, 15) then (g->>'d14')::int
              else least(7, p_every / 4) end
$$;

create or replace function week_summary(p_company uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; pe date := p_from - 1; g jsonb := loan_grace_days(p_company);
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can see this' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'Choose a week'; end if;
  with
  wo as (select w.loan_id from loan_writeoffs w join loans l on l.id = w.loan_id where l.company_id = p_company and w.wo_date <= p_to),
  hl as (select l.id, l.loan_amount, l.loan_date, l.party_id, l.frequency, l.every_days, loan_grace_of(g, l.frequency, l.every_days) gd from loans l
          where l.company_id = p_company and l.parent_id is null and l.loan_date <= p_to and l.id not in (select loan_id from wo)),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last,
                sum(c.amount) filter (where c.coll_date >= p_from) wk
           from collections c where c.company_id = p_company and c.coll_date <= p_to group by c.loan_id),
  a1 as (select * from loan_due_alloc(p_company, p_to)),
  a0 as (select * from loan_due_alloc(p_company, pe)),
  -- 176 GRACE: a due counts as missed on a day only when it is more than the loan type's grace days old then
  m1 as (select a.loan_id, count(*) filter (where a.due_date + hl.gd <= p_to and (a.paid_on is null or a.paid_on > p_to)) n from a1 a join hl on hl.id = a.loan_id group by a.loan_id),
  m0 as (select a.loan_id, count(*) filter (where a.due_date + hl.gd <= pe and (a.paid_on is null or a.paid_on > pe)) n from a0 a join hl on hl.id = a.loan_id group by a.loan_id),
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

-- week_due_customers: also says whether the week's unpaid dues are all still within their grace (in_grace)
drop function if exists week_due_customers(uuid, date, date);
create or replace function week_due_customers(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, customer text, line text, phone text, loan_date date, loan_amount numeric, frequency text, every_days integer,
              n_due integer, due numeric, paid numeric, balance numeric, last_paid date, in_grace boolean, grace integer)
language plpgsql stable security definer set search_path = public as $$
declare g jsonb := loan_grace_days(p_company);
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can see this' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'Choose a week'; end if;
  return query
  with
  wo as (select w.loan_id from loan_writeoffs w join loans l on l.id = w.loan_id where l.company_id = p_company and w.wo_date <= p_to),
  hl as (select l.id, l.loan_amount, l.loan_date, l.party_id, l.frequency, l.every_days, loan_grace_of(g, l.frequency, l.every_days) gd from loans l
          where l.company_id = p_company and l.parent_id is null and l.loan_date <= p_to and l.id not in (select wo.loan_id from wo)),
  wk as (select a.loan_id, count(*)::int n, sum(a.amount) due, sum(a.paid) paid,
                count(*) filter (where a.paid < a.amount and a.due_date + hl.gd <= p_to)::int late
           from loan_due_alloc(p_company, p_to) a join hl on hl.id = a.loan_id where a.due_date between p_from and p_to group by a.loan_id),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last
           from collections c where c.company_id = p_company and c.coll_date <= p_to group by c.loan_id)
  select hl.id, p.name::text, ln.name::text, nullif(p.phone, '')::text, hl.loan_date, hl.loan_amount, hl.frequency::text, hl.every_days,
         wk.n, wk.due, wk.paid, hl.loan_amount - coalesce(cs.tot, 0), cs.last, (wk.due > wk.paid and wk.late = 0), hl.gd
    from hl join wk on wk.loan_id = hl.id join parties p on p.id = hl.party_id left join lines ln on ln.id = p.line_id
    left join cs on cs.loan_id = hl.id
   order by wk.due - wk.paid desc, p.name;
end $$;
revoke all on function week_due_customers(uuid, date, date) from public, anon;
grant execute on function week_due_customers(uuid, date, date) to authenticated;
