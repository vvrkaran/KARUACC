-- 061: LOAN REPORTS FOR A BRANCH (owner: "Loan reports not available for branches"; chose "the branch's share").
-- A branch has no loans of its own: it holds a SHARE LOAN (parent_id = the Common company's loan) for each Common loan
-- it shares in. Its Loan reports show those loans at the BRANCH'S SHARE: share = branch loan amount / loan amount;
-- loan, interest and documents are the share loan's own figures; the dues and the collections are the Common loan's,
-- multiplied by the share and rounded to whole rupees on the RUNNING TOTAL (so the dues add up to the branch loan amount
-- and a loan the Common company has closed is closed in the branch too). Paid / late / NPA are therefore the same as in
-- the Common company. Rows keep the COMMON loan's id (Loan detail, NPA marks and history belong to that loan).
-- A branch only reads: NPA marks are set in the Common company.
-- Safe to re-run.

-- The loans of a report company: a loan company's own loans (share 1), or a branch's share of each Common loan.
create or replace function loan_rpt_loans(p_company uuid)
returns table(id uuid, f numeric, loan_amount numeric, interest numeric, documents numeric)
language sql stable security definer set search_path = public as $$
  select l.id, 1::numeric, l.loan_amount, l.interest, l.documents
    from loans l where l.company_id = p_company and l.parent_id is null
  union all
  select h.id, s.loan_amount / h.loan_amount, s.loan_amount, s.interest, s.documents
    from loans s join loans h on h.id = s.parent_id
   where s.company_id = p_company and s.parent_id is not null
$$;
revoke all on function loan_rpt_loans(uuid) from public;
revoke all on function loan_rpt_loans(uuid) from authenticated;

-- Their dues (a branch: scaled on the running total).
create or replace function loan_rpt_dues(p_company uuid, p_loan uuid default null)
returns table(loan_id uuid, due_no integer, due_date date, amount numeric)
language sql stable security definer set search_path = public as $$
  select d.loan_id, d.due_no, d.due_date, d.amount
    from loan_dues d join loans l on l.id = d.loan_id
   where l.company_id = p_company and l.parent_id is null and (p_loan is null or d.loan_id = p_loan)
  union all
  select x.loan_id, x.due_no, x.due_date, (round(x.cum * x.f) - round((x.cum - x.amount) * x.f))::numeric
    from (select d.loan_id, d.due_no, d.due_date, d.amount, s.loan_amount / h.loan_amount f,
                 sum(d.amount) over (partition by d.loan_id order by d.due_no) cum
            from loans s join loans h on h.id = s.parent_id join loan_dues d on d.loan_id = h.id
           where s.company_id = p_company and s.parent_id is not null and (p_loan is null or h.id = p_loan)) x
$$;
revoke all on function loan_rpt_dues(uuid, uuid) from public;
revoke all on function loan_rpt_dues(uuid, uuid) from authenticated;

-- Their collections up to a date, line by line (a branch: scaled on the running total, in date / line order).
create or replace function loan_rpt_colls(p_company uuid, p_to date, p_loan uuid default null)
returns table(id uuid, loan_id uuid, party_id uuid, coll_date date, line_no integer, amount numeric, ledger_id uuid, narration text)
language sql stable security definer set search_path = public as $$
  select c.id, c.loan_id, c.party_id, c.coll_date, c.line_no, c.amount, c.ledger_id, c.narration
    from collections c join loans l on l.id = c.loan_id
   where l.company_id = p_company and l.parent_id is null and c.coll_date <= p_to and (p_loan is null or c.loan_id = p_loan)
  union all
  select x.id, x.loan_id, x.party_id, x.coll_date, x.line_no, (round(x.cum * x.f) - round((x.cum - x.amount) * x.f))::numeric,
         x.ledger_id, x.narration
    from (select c.id, c.loan_id, c.party_id, c.coll_date, c.line_no, c.amount, c.ledger_id, c.narration, s.loan_amount / h.loan_amount f,
                 sum(c.amount) over (partition by c.loan_id order by c.coll_date, c.line_no, c.id) cum
            from loans s join loans h on h.id = s.parent_id join collections c on c.loan_id = h.id
           where s.company_id = p_company and s.parent_id is not null and c.coll_date <= p_to and (p_loan is null or h.id = p_loan)) x
$$;
revoke all on function loan_rpt_colls(uuid, date, uuid) from public;
revoke all on function loan_rpt_colls(uuid, date, uuid) from authenticated;

-- Dues paid oldest first. p_company null (old callers) = the loan's own company.
create or replace function loan_due_alloc(p_company uuid, p_ason date, p_loan uuid default null)
returns table(loan_id uuid, due_no integer, due_date date, amount numeric, paid numeric, paid_on date)
language sql stable security definer set search_path = public as $$
  with co as (select coalesce(p_company, (select l.company_id from loans l where l.id = p_loan)) id),
  d as (select x.loan_id, x.due_no, x.due_date, x.amount,
               sum(x.amount) over (partition by x.loan_id order by x.due_no) cum
          from loan_rpt_dues((select id from co), p_loan) x join loans l on l.id = x.loan_id
         where l.loan_date <= p_ason),
  c as (select c.loan_id, c.coll_date, sum(sum(c.amount)) over (partition by c.loan_id order by c.coll_date) cum
          from loan_rpt_colls((select id from co), p_ason, p_loan) c          -- a collection is never dated before its loan
         group by c.loan_id, c.coll_date),
  t as (select c.loan_id, max(c.cum) tot from c group by c.loan_id)
  select d.loan_id, d.due_no, d.due_date, d.amount,
         greatest(0, least(d.amount, coalesce(t.tot, 0) - (d.cum - d.amount)))::numeric,
         (select min(c.coll_date) from c where c.loan_id = d.loan_id and c.cum >= d.cum)
    from d left join t on t.loan_id = d.loan_id
$$;
revoke all on function loan_due_alloc(uuid, date, uuid) from public;
revoke all on function loan_due_alloc(uuid, date, uuid) from authenticated;

create or replace function rpt_loan_status(p_company uuid, p_ason date)
returns table(loan_id uuid, loan_no bigint, party_id uuid, customer text, party_code text, line_id uuid, line_name text, loan_date date,
              frequency text, every_days integer, n_dues integer, first_due date, last_due date, loan_amount numeric, interest numeric,
              documents numeric, dues_now integer, to_pay numeric, collected numeric, paid_dues integer, pending_dues integer, pending numeric,
              balance numeric, oldest_unpaid date, last_coll date, closed_on date, next_due date, next_amount numeric, receipts integer, old_no text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null then raise exception 'Enter the date'; end if;
  return query
  with a as (select * from loan_due_alloc(p_company, p_ason)),
  ag as (select a.loan_id,
                max(a.due_date) last_due,
                count(*) filter (where a.due_date <= p_ason)::integer dues_now,
                coalesce(sum(a.amount) filter (where a.due_date <= p_ason), 0) to_pay,
                count(*) filter (where a.due_date <= p_ason and a.paid >= a.amount)::integer paid_dues,
                count(*) filter (where a.due_date <= p_ason and a.paid < a.amount)::integer pending_dues,
                coalesce(sum(a.amount - a.paid) filter (where a.due_date <= p_ason), 0) pending,
                min(a.due_date) filter (where a.paid < a.amount and a.due_date <= p_ason) oldest_unpaid,
                min(a.due_date) filter (where a.paid < a.amount and a.due_date > p_ason) next_due
           from a group by a.loan_id),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last_coll, count(*)::integer n
           from loan_rpt_colls(p_company, p_ason) c group by c.loan_id)
  select l.id, l.loan_no, l.party_id, p.name, p.code, p.line_id, ln.name,
         l.loan_date, l.frequency, l.every_days, l.n_dues, l.first_due, ag.last_due,
         r.loan_amount, r.interest, r.documents,
         coalesce(ag.dues_now, 0), coalesce(ag.to_pay, 0)::numeric, coalesce(cs.tot, 0)::numeric,
         coalesce(ag.paid_dues, 0), coalesce(ag.pending_dues, 0), coalesce(ag.pending, 0)::numeric,
         (r.loan_amount - coalesce(cs.tot, 0))::numeric, ag.oldest_unpaid, cs.last_coll,
         case when r.loan_amount - coalesce(cs.tot, 0) <= 0 then
           (select min(x.paid_on) from a x where x.loan_id = l.id and x.due_no = (select max(y.due_no) from a y where y.loan_id = l.id)) end,
         ag.next_due,
         (select (x.amount - x.paid)::numeric from a x where x.loan_id = l.id and x.due_date = ag.next_due order by x.due_no limit 1),
         coalesce(cs.n, 0), l.old_no
    from loan_rpt_loans(p_company) r
    join loans l on l.id = r.id
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join ag on ag.loan_id = l.id
    left join cs on cs.loan_id = l.id
   where l.loan_date <= p_ason
   order by ln.name nulls last, p.name, l.loan_date, l.loan_no;
end $$;

create or replace function rpt_loan_flows(p_company uuid, p_ason date)
returns table(loan_id uuid, dues jsonb, colls jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null then raise exception 'Enter the date'; end if;
  return query
  with a as (select * from loan_due_alloc(p_company, p_ason)),
  d as (select a.loan_id, jsonb_agg(jsonb_build_array(a.due_date, a.amount, a.paid) order by a.due_date) j from a group by a.loan_id),
  c as (select k.loan_id, jsonb_agg(jsonb_build_array(k.coll_date, k.amount) order by k.coll_date) j
          from loan_rpt_colls(p_company, p_ason) k group by k.loan_id)
  select d.loan_id, d.j, coalesce(c.j, '[]'::jsonb) from d left join c on c.loan_id = d.loan_id
   order by d.loan_id;
end $$;

-- Loan detail: p_company = the report company (a branch: its share of the Common loan); null = the loan's own company.
drop function if exists rpt_loan_detail(uuid, date);
create or replace function rpt_loan_detail(p_loan uuid, p_ason date, p_company uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l record; r record; co uuid;
begin
  select lo.*, p.name pname, p.code pcode, ln.name lname into l
    from loans lo join parties p on p.id = lo.party_id left join lines ln on ln.id = p.line_id
   where lo.id = p_loan and lo.parent_id is null;
  if not found then raise exception 'Loan not found'; end if;
  co := coalesce(p_company, l.company_id);
  perform 1 from report_companies(co, false);
  select * into r from loan_rpt_loans(co) x where x.id = p_loan;
  if not found then raise exception 'Loan not found'; end if;
  return jsonb_build_object(
    'loan', jsonb_build_object('id', l.id, 'loan_no', l.loan_no, 'old_no', l.old_no, 'customer', l.pname, 'party_code', l.pcode, 'line_name', l.lname,
                               'loan_date', l.loan_date, 'frequency', l.frequency, 'every_days', l.every_days, 'n_dues', l.n_dues,
                               'loan_amount', r.loan_amount, 'interest', r.interest, 'documents', r.documents, 'status', l.status, 'narration', l.narration,
                               'share', case when co <> l.company_id then round(r.f * 100, 2) end,
                               'full_amount', case when co <> l.company_id then l.loan_amount end),
    'dues', coalesce((select jsonb_agg(jsonb_build_object('due_no', a.due_no, 'due_date', a.due_date, 'amount', a.amount, 'paid', a.paid,
                                                         'paid_on', a.paid_on) order by a.due_no)
                        from loan_due_alloc(co, greatest(p_ason, l.loan_date), p_loan) a), '[]'),
    'collections', coalesce((select jsonb_agg(jsonb_build_object('coll_date', c.coll_date, 'amount', c.amount, 'book', la.name, 'narration', c.narration)
                                              order by c.coll_date, c.line_no)
                               from loan_rpt_colls(co, p_ason, p_loan) c left join ledger_accounts la on la.id = c.ledger_id), '[]'));
end $$;
revoke all on function rpt_loan_detail(uuid, date, uuid) from public;
grant execute on function rpt_loan_detail(uuid, date, uuid) to authenticated;

create or replace function rpt_collections(p_company uuid, p_from date, p_to date)
returns table(coll_date date, line_no integer, loan_id uuid, loan_no bigint, customer text, party_code text, line_name text, amount numeric,
              book text, narration text, old_no text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 400 then raise exception 'Choose at most about a year'; end if;
  return query
  select c.coll_date, c.line_no, l.id, l.loan_no, p.name, p.code, ln.name, c.amount, la.name, c.narration, l.old_no
    from loan_rpt_colls(p_company, p_to) c join loans l on l.id = c.loan_id join parties p on p.id = c.party_id
    left join lines ln on ln.id = p.line_id left join ledger_accounts la on la.id = c.ledger_id
   where c.coll_date >= p_from
   order by c.coll_date, c.line_no;
end $$;

create or replace function rpt_loan_due_list(p_company uuid, p_ason date, p_from date, p_to date)
returns table(loan_id uuid, party_id uuid, customer text, party_code text, phone text, area text, line_id uuid, line_name text,
              loan_date date, frequency text, every_days integer, n_dues integer, loan_amount numeric, dues integer, due_nos text,
              first_date date, last_date date, amount numeric, overdue numeric, balance numeric, last_coll date)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_from is not null and p_to - p_from > 400 then raise exception 'Choose at most about a year'; end if;
  return query
  with np as (select x.loan_id from loan_npa(p_company, p_ason) x where x.npa),
  a as (select * from loan_due_alloc(p_company, p_ason) y where y.loan_id not in (select np.loan_id from np)),
  pick as (select a.loan_id, count(*)::integer n, string_agg(a.due_no::text, ', ' order by a.due_no) nos,
                  min(a.due_date) d1, max(a.due_date) d2, sum(a.amount - a.paid)::numeric amt
             from a where a.paid < a.amount and a.due_date <= p_to and (p_from is null or a.due_date >= p_from)
            group by a.loan_id),
  od as (select a.loan_id, sum(a.amount - a.paid)::numeric amt from a where a.paid < a.amount and a.due_date <= p_ason group by a.loan_id),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last from loan_rpt_colls(p_company, p_ason) c
          where c.loan_id in (select pick.loan_id from pick) group by c.loan_id)
  select l.id, p.id, p.name, p.code, p.phone, p.area, p.line_id, ln.name,
         l.loan_date, l.frequency, l.every_days, l.n_dues, r.loan_amount,
         pick.n, pick.nos, pick.d1, pick.d2, pick.amt,
         coalesce(od.amt, 0)::numeric, (r.loan_amount - coalesce(cs.tot, 0))::numeric, cs.last
    from pick join loans l on l.id = pick.loan_id
    join loan_rpt_loans(p_company) r on r.id = l.id
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join od on od.loan_id = l.id
    left join cs on cs.loan_id = l.id
   order by ln.name nulls last, p.name, l.loan_date;
end $$;

-- NPA: a branch's share loan follows the Common loan (same dues dates, same marks); its balance is the branch's.
create or replace function loan_npa(p_company uuid, p_ason date)
returns table(loan_id uuid, npa boolean, hand text, since date, oldest_unpaid date, balance numeric)
language sql stable security definer set search_path = public as $$
  with a as (select * from loan_due_alloc(p_company, p_ason)),
  od as (select a.loan_id, min(a.due_date) filter (where a.paid < a.amount and a.due_date <= p_ason) oldest from a group by a.loan_id),
  cs as (select c.loan_id, sum(c.amount) tot from loan_rpt_colls(p_company, p_ason) c group by c.loan_id),
  l as (select lo.id, r.loan_amount - coalesce(cs.tot, 0) bal
          from loan_rpt_loans(p_company) r join loans lo on lo.id = r.id left join cs on cs.loan_id = r.id
         where lo.loan_date <= p_ason),
  n as (select npa_days(p_company) d)
  select l.id,
         coalesce(m.mode = 'NPA', false) or (m.mode is null and od.oldest is not null and p_ason - od.oldest > n.d),
         m.mode,
         case when m.mode = 'NPA' then m.set_at::date when m.mode is null and od.oldest is not null and p_ason - od.oldest > n.d then od.oldest + n.d + 1 end,
         od.oldest, l.bal
    from l cross join n
    left join od on od.loan_id = l.id
    left join loan_npa_marks m on m.loan_id = l.id and m.set_at::date <= p_ason
   where l.bal > 0
$$;
revoke all on function loan_npa(uuid, date) from public;
revoke all on function loan_npa(uuid, date) from authenticated;

create or replace function rpt_loan_npa(p_company uuid, p_ason date)
returns table(loan_id uuid, npa boolean, hand text, since date, npa_days integer, note text, set_by text, set_at timestamptz,
              phone text, recovered numeric, last_coll date)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null then raise exception 'Enter the date'; end if;
  return query
  with c as (select * from loan_rpt_colls(p_company, p_ason))
  select x.loan_id, x.npa, x.hand, x.since, npa_days(p_company), m.note, coalesce(u.name, u.email), m.set_at, p.phone,
         coalesce((select sum(c.amount) from c where c.loan_id = x.loan_id and x.npa and c.coll_date >= x.since), 0)::numeric,
         (select max(c.coll_date) from c where c.loan_id = x.loan_id)
    from loan_npa(p_company, p_ason) x
    join loans lo on lo.id = x.loan_id join parties p on p.id = lo.party_id
    left join loan_npa_marks m on m.loan_id = x.loan_id
    left join app_users u on u.user_id = m.set_by
   where x.npa or m.mode is not null;
end $$;

-- History: also readable from a branch that shares the loan.
create or replace function loan_npa_history(p_loan uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare co uuid;
begin
  select company_id into co from loans where id = p_loan;
  if co is null or not (can_access_company(co)
       or exists (select 1 from loans s where s.parent_id = p_loan and can_access_company(s.company_id))) then
    raise exception 'Loan not found';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('old', g.old_mode, 'new', g.new_mode, 'note', g.note, 'by', coalesce(u.name, u.email), 'at', g.set_at)
                          order by g.set_at desc, g.id desc), '[]') from loan_npa_log g left join app_users u on u.user_id = g.set_by where g.loan_id = p_loan);
end $$;
