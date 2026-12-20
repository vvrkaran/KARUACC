-- LOAN REPORTS SPEED (owner's PDF of Reports > Common: the big companies stopped with "canceling statement due to
-- statement timeout"). Measured on 1,500 made-up loans: rpt_loan_status and rpt_loan_npa took about 43 seconds each.
-- The cause was loan_due_alloc (used by every loan report): the "paid on" date of EACH due was found by scanning ALL the
-- company's collection days again (dues x collection days). It now joins each loan's dues to that loan's own collection
-- days once. rpt_loan_status (closed on, next amount) and rpt_loan_npa (recovered, last paid) also looked up rows one
-- loan at a time in a big list; they now join grouped figures. The answers are the same (checked row by row against
-- the old functions). Safe to re-run.

-- Dues paid oldest first (same columns and figures as migration 061).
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
  t as (select c.loan_id, max(c.cum) tot from c group by c.loan_id),
  po as (select d.loan_id, d.due_no, min(c.coll_date) paid_on            -- the first day the collections covered the due
           from d join c on c.loan_id = d.loan_id and c.cum >= d.cum group by d.loan_id, d.due_no)
  select d.loan_id, d.due_no, d.due_date, d.amount,
         greatest(0, least(d.amount, coalesce(t.tot, 0) - (d.cum - d.amount)))::numeric,
         po.paid_on
    from d left join t on t.loan_id = d.loan_id
    left join po on po.loan_id = d.loan_id and po.due_no = d.due_no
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
  lastd as (select distinct on (a.loan_id) a.loan_id, a.paid_on from a order by a.loan_id, a.due_no desc),     -- the last due
  nx as (select distinct on (a.loan_id) a.loan_id, (a.amount - a.paid)::numeric amt
           from a join ag on ag.loan_id = a.loan_id and a.due_date = ag.next_due order by a.loan_id, a.due_no),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last_coll, count(*)::integer n
           from loan_rpt_colls(p_company, p_ason) c group by c.loan_id)
  select l.id, l.loan_no, l.party_id, p.name, p.code, p.line_id, ln.name,
         l.loan_date, l.frequency, l.every_days, l.n_dues, l.first_due, ag.last_due,
         r.loan_amount, r.interest, r.documents,
         coalesce(ag.dues_now, 0), coalesce(ag.to_pay, 0)::numeric, coalesce(cs.tot, 0)::numeric,
         coalesce(ag.paid_dues, 0), coalesce(ag.pending_dues, 0), coalesce(ag.pending, 0)::numeric,
         (r.loan_amount - coalesce(cs.tot, 0))::numeric, ag.oldest_unpaid, cs.last_coll,
         case when r.loan_amount - coalesce(cs.tot, 0) <= 0 then lastd.paid_on end,
         ag.next_due, nx.amt,
         coalesce(cs.n, 0), l.old_no
    from loan_rpt_loans(p_company) r
    join loans l on l.id = r.id
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join ag on ag.loan_id = l.id
    left join lastd on lastd.loan_id = l.id
    left join nx on nx.loan_id = l.id
    left join cs on cs.loan_id = l.id
   where l.loan_date <= p_ason
   order by ln.name nulls last, p.name, l.loan_date, l.loan_no;
end $$;

create or replace function rpt_loan_npa(p_company uuid, p_ason date)
returns table(loan_id uuid, npa boolean, hand text, since date, npa_days integer, note text, set_by text, set_at timestamptz,
              phone text, recovered numeric, last_coll date)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null then raise exception 'Enter the date'; end if;
  return query
  with x as (select * from loan_npa(p_company, p_ason) y),
  c as (select c.loan_id, c.coll_date, c.amount from loan_rpt_colls(p_company, p_ason) c where c.loan_id in (select x.loan_id from x)),
  cg as (select x.loan_id,
                sum(c.amount) filter (where x.npa and c.coll_date >= x.since) rec, max(c.coll_date) last_coll
           from x join c on c.loan_id = x.loan_id group by x.loan_id)
  select x.loan_id, x.npa, x.hand, x.since, npa_days(p_company), m.note, coalesce(u.name, u.email), m.set_at, p.phone,
         coalesce(cg.rec, 0)::numeric, cg.last_coll
    from x
    join loans lo on lo.id = x.loan_id join parties p on p.id = lo.party_id
    left join loan_npa_marks m on m.loan_id = x.loan_id
    left join app_users u on u.user_id = m.set_by
    left join cg on cg.loan_id = x.loan_id
   where x.npa or m.mode is not null;
end $$;

-- Loan reports > Collections (and the Loans & Collections drill-down): the due each receipt paid into and the overdue
-- on its day were looked up receipt by receipt in the list of all dues; now one grouped join per loan. Same answers.
create or replace function rpt_collections(p_company uuid, p_from date, p_to date)
returns table(coll_date date, line_no integer, loan_id uuid, loan_no bigint, customer text, party_code text, line_name text, amount numeric,
              book text, narration text, old_no text,
              loan_date date, frequency text, every_days integer, loan_amount numeric, n_dues integer,
              due_no integer, due_date date, overdue numeric, balance numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform 1 from report_companies(p_company, false);
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 400 then raise exception 'Choose at most about a year'; end if;
  return query
  with k as (select c.id, c.loan_id, c.party_id, c.coll_date, c.line_no, c.amount, c.ledger_id, c.narration,
                    coalesce(sum(c.amount) over (partition by c.loan_id order by c.coll_date, c.line_no, c.id
                                                 rows between unbounded preceding and 1 preceding), 0) before
               from loan_rpt_colls(p_company, p_to) c),
  s as (select * from k where k.coll_date >= p_from),
  d as (select x.loan_id, x.due_no, x.due_date, sum(x.amount) over (partition by x.loan_id order by x.due_no) cum
          from loan_rpt_dues(p_company) x where x.loan_id in (select s.loan_id from s)),
  nd as (select d.loan_id, count(*)::integer n from d group by d.loan_id),
  sx as (select s.id, min(d.due_no) filter (where d.cum > s.before) nxno,           -- the due this receipt pays into
                max(d.cum) filter (where d.due_date <= s.coll_date) upto            -- what was due by the receipt day
           from s join d on d.loan_id = s.loan_id group by s.id),
  rl as (select r.id, r.loan_amount from loan_rpt_loans(p_company) r)
  select s.coll_date, s.line_no, l.id, l.loan_no, p.name, p.code, ln.name, s.amount, la.name, s.narration, l.old_no,
         l.loan_date, l.frequency, l.every_days, rl.loan_amount, nd.n,
         dn.due_no, dn.due_date, greatest(0, coalesce(sx.upto, 0) - s.before)::numeric, (rl.loan_amount - s.before - s.amount)::numeric
    from s join loans l on l.id = s.loan_id join parties p on p.id = s.party_id
    left join lines ln on ln.id = p.line_id left join ledger_accounts la on la.id = s.ledger_id
    left join rl on rl.id = s.loan_id left join nd on nd.loan_id = s.loan_id
    left join sx on sx.id = s.id
    left join d dn on dn.loan_id = s.loan_id and dn.due_no = sx.nxno
   order by s.coll_date, s.line_no;
end $$;

-- Reports > Common: a LIGHT list of a company's collections in a period (owner: "the report looks wrong": the
-- Common tab ran rpt_collections for every company at once and the big ones stopped with "statement timeout").
-- rpt_collections also works out, for EACH receipt, the due it paid and the overdue (a scan of the loan's dues per
-- receipt); the Common tab needs only the amounts. Same rows and shares as rpt_collections (loan_rpt_colls: a branch
-- gets its share), no due columns. Safe to re-run.
create or replace function rpt_coll_lines(p_company uuid, p_from date, p_to date)
returns table(coll_date date, line_no integer, loan_id uuid, customer text, party_code text, line_name text, amount numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform 1 from report_companies(p_company, false);
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 400 then raise exception 'Choose at most about a year'; end if;
  return query
  select c.coll_date, c.line_no, c.loan_id, p.name, p.code, ln.name, c.amount
    from loan_rpt_colls(p_company, p_to) c join parties p on p.id = c.party_id
    left join lines ln on ln.id = p.line_id
   where c.coll_date >= p_from
   order by c.coll_date, c.line_no;
end $$;
revoke all on function rpt_coll_lines(uuid, date, date) from public;
grant execute on function rpt_coll_lines(uuid, date, date) to authenticated;
