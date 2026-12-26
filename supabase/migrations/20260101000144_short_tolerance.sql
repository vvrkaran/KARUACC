-- SHORT TOLERANCE (owner, a loan whose due was paid 5,14,000 + 35,900 = 100 short: every later due then looked one receipt
-- late, the next due "Part paid · 100 left", the Dues list carried a 100 row; "put some advance algorithm"; then "what about
-- % tolerance? for a 500 due 100 is 20%"; chose "Build A and B"). Like the "arrears tolerance" of core banking systems.
--   Settings (per workspace, Settings > Loans > "Small short"): shortpct = % of the due (0 = OFF, the default: every
--   answer exactly as before) and shortcap = at most this many rupees (default 500). A due's tolerance = the smaller.
--   RULE: a due counts as PAID (status, days late, paid-on day, NPA days, pending dues, Forecast, collection list, Dues list,
--   the phone's next due) once what is still unpaid on it AND on every older due is within its tolerance; the LAST due
--   never (a loan closes only when paid in full). So one short is tolerated on every due after it, and shorts that add up
--   past the tolerance show late again. THE MONEY NEVER CHANGES: receipts still pay the oldest due first, paid / pending /
--   overdue / balance stay the real rupees; loan_due_alloc adds `short` = the tolerated unpaid part of a due (0 otherwise),
--   which the screens show as "short 100".
--   Functions re-made from their latest versions with only the paid / unpaid test changed: loan_due_alloc (paid_on and
--   short), loan_npa, rpt_loan_status, rpt_loan_forecast, rpt_loan_due_list, rpt_loan_detail (dues carry short),
--   dues_list_loan, agent_coll_pack, dues_list (also returns short: the loan's tolerated short as on now).
--   loan_due_alloc and dues_list change their columns, so they are dropped and made again.


create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop',
               'tbcolor', 'tbhead', 'tbcursor', 'tbtotal', 'tbbar', 'tbframe', 'dcorder', 'bsside', 'plside', 'lang', 'backclr',
               'mkdate', 'mkdup', 'mkover', 'mkbook', 'nrbold', 'nrsize', 'collgap', 'ppdays', 'shortpct', 'shortcap']
$$;


-- the tolerance of one due: the smaller of shortpct % of the due and shortcap rupees (0 = off); whole paise
create or replace function loan_tol(p_company uuid) returns table(pct numeric, cap numeric)
language sql stable security definer set search_path = public as $$
  select least(5, greatest(0, coalesce(nullif(w.app_settings->>'shortpct', '')::numeric, 0))),
         greatest(0, coalesce(nullif(w.app_settings->>'shortcap', '')::numeric, 500))
    from companies c join workspaces w on w.id = c.workspace_id where c.id = p_company
$$;
revoke all on function loan_tol(uuid) from public;
revoke all on function loan_tol(uuid) from authenticated;

drop function if exists loan_due_alloc(uuid, date, uuid);
create or replace function loan_due_alloc(p_company uuid, p_ason date, p_loan uuid default null)
returns table(loan_id uuid, due_no integer, due_date date, amount numeric, paid numeric, paid_on date, short numeric)
language sql stable security definer set search_path = public as $$
  with co as (select coalesce(p_company, (select l.company_id from loans l where l.id = p_loan)) id),
  tl as (select coalesce((select t.pct from loan_tol((select id from co)) t), 0) pct, coalesce((select t.cap from loan_tol((select id from co)) t), 0) cap),
  d0 as (select x.loan_id, x.due_no, x.due_date, x.amount,
               sum(x.amount) over (partition by x.loan_id order by x.due_no) cum,
               x.due_no = max(x.due_no) over (partition by x.loan_id) last
          from loan_rpt_dues((select id from co), p_loan) x join loans l on l.id = x.loan_id
         where l.loan_date <= p_ason),
  -- SHORT TOLERANCE (migration 144): a due counts as paid once what is unpaid on it AND every older due is within its
  -- tolerance (the smaller of pct % of the due and cap rupees); the LAST due never (a loan closes only when paid in full)
  d as (select d0.*, case when d0.last or tl.pct <= 0 then 0 else round(least(d0.amount * tl.pct / 100, tl.cap), 2) end tol
          from d0 cross join tl),
  c as (select c.loan_id, c.coll_date, sum(sum(c.amount)) over (partition by c.loan_id order by c.coll_date) cum
          from loan_rpt_colls((select id from co), p_ason, p_loan) c          -- a collection is never dated before its loan
         group by c.loan_id, c.coll_date),
  t as (select c.loan_id, max(c.cum) tot from c group by c.loan_id),
  -- dues and collection days of a loan in one list, the largest running total first (a collection before a due on the same
  -- total): the earliest collection day seen so far is the first day the collections covered the due
  ev as (select d.loan_id, d.cum - d.tol cum, 1 k, d.due_no, null::date dt from d
         union all
         select c.loan_id, c.cum, 0, null, c.coll_date from c),
  po as (select y.loan_id, y.due_no, y.paid_on
           from (select ev.loan_id, ev.due_no, ev.k,
                        min(ev.dt) over (partition by ev.loan_id order by ev.cum desc, ev.k rows between unbounded preceding and current row) paid_on
                   from ev) y
          where y.k = 1)
  select d.loan_id, d.due_no, d.due_date, d.amount,
         greatest(0, least(d.amount, coalesce(t.tot, 0) - (d.cum - d.amount)))::numeric,
         po.paid_on,
         -- the tolerated short: what is still unpaid on this due once it counts as paid (0 otherwise)
         case when d.tol > 0 and coalesce(t.tot, 0) >= d.cum - d.tol and coalesce(t.tot, 0) < d.cum
              then (d.amount - greatest(0, least(d.amount, coalesce(t.tot, 0) - (d.cum - d.amount))))::numeric else 0::numeric end
    from d left join t on t.loan_id = d.loan_id
    left join po on po.loan_id = d.loan_id and po.due_no = d.due_no
$$;
revoke all on function loan_due_alloc(uuid, date, uuid) from public;
revoke all on function loan_due_alloc(uuid, date, uuid) from authenticated;

create or replace function loan_npa(p_company uuid, p_ason date)
returns table(loan_id uuid, npa boolean, hand text, since date, oldest_unpaid date, balance numeric)
language sql stable security definer set search_path = public as $$
  with cs as (select c.loan_id, sum(c.amount) tot from loan_rpt_colls(p_company, p_ason) c group by c.loan_id),
  -- the short tolerance (migration 144): a due within it is not "unpaid" (the last due always counts in full)
  tl as (select coalesce((select t.pct from loan_tol(p_company) t), 0) pct, coalesce((select t.cap from loan_tol(p_company) t), 0) cap),
  d as (select x.loan_id, x.due_date, x.amount, sum(x.amount) over (partition by x.loan_id order by x.due_no) cum,
               x.due_no = max(x.due_no) over (partition by x.loan_id) last
          from loan_rpt_dues(p_company, null) x),
  -- the oldest due on or before the date that the collections have not fully paid (oldest first)
  od as (select d.loan_id, min(d.due_date) oldest from d left join cs on cs.loan_id = d.loan_id
          cross join tl
          where d.due_date <= p_ason and d.amount > 0
            and coalesce(cs.tot, 0) < d.cum - case when d.last or tl.pct <= 0 then 0 else round(least(d.amount * tl.pct / 100, tl.cap), 2) end
          group by d.loan_id),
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
                count(*) filter (where a.due_date <= p_ason and (a.paid + a.short >= a.amount))::integer paid_dues,
                count(*) filter (where a.due_date <= p_ason and (a.paid + a.short < a.amount))::integer pending_dues,
                coalesce(sum(a.amount - a.paid) filter (where a.due_date <= p_ason), 0) pending,
                min(a.due_date) filter (where (a.paid + a.short < a.amount) and a.due_date <= p_ason) oldest_unpaid,
                min(a.due_date) filter (where (a.paid + a.short < a.amount) and a.due_date > p_ason) next_due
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


create or replace function rpt_loan_forecast(p_company uuid, p_ason date, p_to date, p_step text default 'week')
returns table(period date, line_id uuid, line_name text, loans integer, dues integer, amount numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);
  if p_ason is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_ason then raise exception 'The To date is before the As on date'; end if;
  if p_to - p_ason > 400 then raise exception 'Choose at most about a year ahead'; end if;
  if p_step not in ('week', 'month') then raise exception 'Choose week or month'; end if;
  return query
  with np as (select x.loan_id from loan_npa(p_company, p_ason) x where x.npa),
  a as (select * from loan_due_alloc(p_company, p_ason) x where x.paid + x.short < x.amount and x.due_date <= p_to and x.loan_id not in (select np.loan_id from np))
  select case when a.due_date <= p_ason then null::date else date_trunc(p_step, a.due_date)::date end,
         p.line_id, ln.name, count(distinct a.loan_id)::integer, count(*)::integer, sum(a.amount - a.paid)::numeric
    from a join loans l on l.id = a.loan_id join parties p on p.id = l.party_id left join lines ln on ln.id = p.line_id
   group by 1, 2, 3
   order by 1 nulls first, 3 nulls last;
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
             from a where (a.paid + a.short < a.amount) and a.due_date <= p_to and (p_from is null or a.due_date >= p_from)
            group by a.loan_id),
  od as (select a.loan_id, sum(a.amount - a.paid)::numeric amt from a where (a.paid + a.short < a.amount) and a.due_date <= p_ason group by a.loan_id),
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
                               'mediator_name', nullif(l.mediator_name, ''),
                               'mediator_amount', case when coalesce(l.mediator_amount, 0) <> 0 then case when co <> l.company_id
                                 then coalesce((select b.mediator_amount from loans b where b.parent_id = l.id and b.company_id = co
                                                  and (select sum(x.mediator_amount) from loans x where x.parent_id = l.id) = l.mediator_amount),
                                               round(l.mediator_amount * coalesce(r.f, 1), 2))
                                 else l.mediator_amount end end,
                               'share', case when co <> l.company_id then round(r.f * 100, 2) end,
                               'full_amount', case when co <> l.company_id then l.loan_amount end),
    'dues', coalesce((select jsonb_agg(jsonb_build_object('due_no', a.due_no, 'due_date', a.due_date, 'amount', a.amount, 'paid', a.paid,
                                                         'paid_on', a.paid_on, 'short', a.short) order by a.due_no)
                        from loan_due_alloc(co, greatest(p_ason, l.loan_date), p_loan) a), '[]'),
    'collections', coalesce((select jsonb_agg(jsonb_build_object('coll_date', c.coll_date, 'line_no', c.line_no, 'amount', c.amount, 'book', la.name,
                                                                'mode', coalesce(cc.pay_mode, 'CASH'), 'narration', c.narration, 'posted_on', cc.coll_date,
                                                                'by', coalesce(nullif(au.login_name, ''), nullif(au.mobile, ''), split_part(au.email, '@', 1), nullif(au.name, '')),
                                                                'at', cc.created_at)
                                              order by c.coll_date, c.line_no)
                               from loan_rpt_colls(co, p_ason, p_loan) c left join ledger_accounts la on la.id = c.ledger_id
                               left join collections cc on cc.id = c.id left join app_users au on au.user_id = cc.created_by), '[]'));
end $$;
revoke all on function rpt_loan_detail(uuid, date, uuid) from public;
grant execute on function rpt_loan_detail(uuid, date, uuid) to authenticated;

create or replace function dues_list_loan(p_company uuid, p_loan uuid, p_ason date)
returns table(due_no integer, due_date date, amount numeric, to_pay numeric, marked boolean, expect_on date, status text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);
  return query
  select a.due_no, a.due_date, a.amount, (a.amount - a.paid)::numeric, k.loan_id is not null, k.expect_on, k.status
    from loan_due_alloc(p_company, p_ason, p_loan) a
    left join due_list_marks k on k.loan_id = a.loan_id and k.due_no = a.due_no
   where a.loan_id = p_loan and a.paid + a.short < a.amount and a.due_date <= p_ason
   order by a.due_no;
end $$;
revoke execute on function dues_list_loan(uuid, uuid, date) from public;
grant execute on function dues_list_loan(uuid, uuid, date) to authenticated;

create or replace function agent_coll_pack(p_company uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to enter collections' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  return coalesce((
    with lo as (select id, loan_amount, n_dues from loans where company_id = p_company and parent_id is null and status = 'ACTIVE'),
         d as (select * from loan_due_alloc(p_company, coalesce(p_date, current_date)) x where x.loan_id in (select id from lo)),
         nd as (select distinct on (loan_id) loan_id, due_no, due_date, amount - paid due from d where paid + short < amount order by loan_id, due_no),
         od as (select loan_id, sum(amount - paid) od from d where due_date <= coalesce(p_date, current_date) and paid + short < amount group by loan_id),
         c as (select loan_id, sum(amount) s from collections where company_id = p_company and loan_id in (select id from lo) group by loan_id)
    select jsonb_object_agg(lo.id, jsonb_build_object('n_dues', lo.n_dues, 'due_no', nd.due_no, 'due_date', nd.due_date, 'due', coalesce(nd.due, 0),
             'overdue', coalesce(od.od, 0), 'balance', lo.loan_amount - coalesce(c.s, 0)))
      from lo left join nd on nd.loan_id = lo.id left join od on od.loan_id = lo.id left join c on c.loan_id = lo.id), '{}'::jsonb);
end $$;
revoke all on function agent_coll_pack(uuid, date) from public, anon;
grant execute on function agent_coll_pack(uuid, date) to authenticated;

drop function if exists dues_list(uuid, date, date);
create or replace function dues_list(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, expect_on date, carried boolean, added boolean, amount numeric, to_pay numeric,
              customer text, party_code text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, state text, paid_week numeric, cheque_no text, cheque_bank text, note text, by_name text, at timestamptz,
              overdue numeric, last_due date, balance numeric, descr text, pr_name text, left_now numeric, nc_on date, pp_count integer, pays jsonb, col_amt numeric, ready_amt numeric, short numeric)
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
  a as (select * from al where al.paid + al.short < al.amount),
  -- per loan, AS ON NOW: overdue = dues dated before the week still unpaid (so Overdue + To pay = Loan detail's Pending),
  -- the balance, the last due (the closing date)
  lt as (select nw.loan_id, sum(case when nw.due_date < p_from then nw.amount - nw.paid else 0 end) od,
                sum(nw.amount - nw.paid) bal, max(nw.due_date) last,
                sum(nw.short) short from nw group by nw.loan_id),          -- the tolerated short as on now (migration 144)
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
  -- the payments of the listed dues (migration 142), each with the Collections day it is on (posted_on)
  py as (select q.loan_id, q.due_no,
                jsonb_agg(jsonb_build_object('id', q.id, 'mode', q.mode, 'cheque_no', q.cheque_no, 'bank', q.bank, 'amount', q.amount, 'status', q.status,
                          'status_on', q.status_on, 'ledger_id', q.ledger_id, 'note', q.note, 'bounces', q.bounces, 'posted_on', x.coll_date) order by q.created_at) pays,
                sum(case when q.status = 'CLEARED' then q.amount else 0 end) col_amt,
                sum(case when q.status = 'CLEARED' and x.coll_date is null then q.amount else 0 end) ready_amt
           from due_payments q left join collections x on x.due_pay_id = q.id
          where q.company_id = p_company and (q.loan_id, q.due_no) in (select pick.loan_id, pick.due_no from pick)
          group by q.loan_id, q.due_no),
  ph as (select distinct g.loan_id from agent_collections g
          where g.company_id = p_company and g.coll_date between p_from and p_to and g.status in ('WAITING', 'APPROVED')
            and g.loan_id in (select pick.loan_id from pick)),
  -- what the receipts have paid on THIS due as on now (oldest first); a receipt that went to older dues is not counted here
  cv as (select pick.*, coalesce(nw.paid, pick.paid) paid_now, coalesce(nw.short, 0) short_now
           from pick left join nw on nw.loan_id = pick.loan_id and nw.due_no = pick.due_no)
  select cv.loan_id, cv.due_no, cv.due_date, cv.mk_on, cv.show_on < p_from, coalesce(cv.mk_added, false), cv.amount, (cv.amount - cv.paid)::numeric,
         p.name, p.code, p.phone, ln.name, l.loan_date, l.frequency, l.every_days, l.n_dues, r.loan_amount,
         -- POSTED (shown "Posted": the week's saved Collections lines cover the due in full) comes FIRST, so a cheque or a
         -- not-collected mark that was then posted reads Posted (owner: "Posted full fills the line")
         case when cv.paid_now + cv.short_now >= cv.amount then 'COLLECTED'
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
         case when cv.mk_status = 'NOT_COLLECTED' then cv.nc_on end, coalesce(cv.pp_count, 0),
         coalesce(py.pays, '[]'::jsonb), coalesce(py.col_amt, 0)::numeric, coalesce(py.ready_amt, 0)::numeric,
         coalesce(lt.short, 0)::numeric
    from cv join loans l on l.id = cv.loan_id
    join loan_rpt_loans(p_company) r on r.id = l.id
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join ph on ph.loan_id = cv.loan_id
    left join lt on lt.loan_id = cv.loan_id
    left join py on py.loan_id = cv.loan_id and py.due_no = cv.due_no
    left join loan_dues ld on ld.loan_id = cv.loan_id and ld.due_no = cv.due_no
   order by cv.show_on, ln.name nulls last, p.name, l.loan_date, cv.due_no;
end $$;
revoke execute on function dues_list(uuid, date, date) from public;
grant execute on function dues_list(uuid, date, date) to authenticated;
