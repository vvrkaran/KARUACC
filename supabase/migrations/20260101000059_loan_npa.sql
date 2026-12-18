-- 059: LIVE / NPA LOANS (owner: "Live loan accounts / NPA accounts (user selected or automatic based on days). All our
-- reports to be focused on live loan accounts but without leaving uncertain old loans").
-- * A running loan (balance left) is NPA when its oldest unpaid due is more than N days late (App setting 'npa_days',
--   per workspace, default 90). It is Live again by itself once the customer catches up.
-- * By hand (administrator / manager, with a reason): 'NPA' = NPA whatever the days, 'LIVE' = "Keep live" whatever the
--   days; removing the mark goes back to automatic. Every change is kept in loan_npa_log.
-- * Only a label for follow-up and reports: NOTHING is posted to the accounts, and collections stay open for any loan.
-- * Forecast and the collection list count only Live loans (the screen lists NPA loans separately).
-- Safe to re-run.

create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days']
$$;

create table if not exists loan_npa_marks (
  loan_id    uuid primary key references loans(id) on delete cascade,
  mode       text not null check (mode in ('NPA', 'LIVE')),
  note       text not null,
  set_by     uuid,
  set_at     timestamptz not null default now()
);
alter table loan_npa_marks enable row level security;     -- no policies: read / written only through the functions below

create table if not exists loan_npa_log (
  id         bigserial primary key,
  loan_id    uuid not null references loans(id) on delete cascade,
  old_mode   text,
  new_mode   text,
  note       text,
  set_by     uuid,
  set_at     timestamptz not null default now()
);
create index if not exists loan_npa_log_loan_idx on loan_npa_log (loan_id);
alter table loan_npa_log enable row level security;

-- the workspace's NPA days (App setting npa_days, a whole number of days; default 90)
create or replace function npa_days(p_company uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select case when w.app_settings->>'npa_days' ~ '^[0-9]{1,4}$' and (w.app_settings->>'npa_days')::integer > 0
                               then (w.app_settings->>'npa_days')::integer end
                     from companies c join workspaces w on w.id = c.workspace_id where c.id = p_company), 90)
$$;

-- every running loan of a loan company as on a date with its NPA state (not callable from the app)
--   hand  = the hand mark in force on that date (NPA / LIVE) or null; npa = NPA on that date; since = NPA from
create or replace function loan_npa(p_company uuid, p_ason date)
returns table(loan_id uuid, npa boolean, hand text, since date, oldest_unpaid date, balance numeric)
language sql stable security definer set search_path = public as $$
  with a as (select * from loan_due_alloc(p_company, p_ason)),
  od as (select a.loan_id, min(a.due_date) filter (where a.paid < a.amount and a.due_date <= p_ason) oldest from a group by a.loan_id),
  l as (select lo.id, lo.loan_amount - coalesce((select sum(c.amount) from collections c where c.loan_id = lo.id and c.coll_date <= p_ason), 0) bal
          from loans lo where lo.company_id = p_company and lo.parent_id is null and lo.loan_date <= p_ason),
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

-- the screen's list: every NPA loan and every loan with a hand mark, as on a date
create or replace function rpt_loan_npa(p_company uuid, p_ason date)
returns table(loan_id uuid, npa boolean, hand text, since date, npa_days integer, note text, set_by text, set_at timestamptz,
              phone text, recovered numeric, last_coll date)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null then raise exception 'Enter the date'; end if;
  return query
  select x.loan_id, x.npa, x.hand, x.since, npa_days(p_company), m.note, coalesce(u.name, u.email), m.set_at, p.phone,
         coalesce((select sum(c.amount) from collections c where c.loan_id = x.loan_id and x.npa and c.coll_date >= x.since and c.coll_date <= p_ason), 0)::numeric,
         (select max(c.coll_date) from collections c where c.loan_id = x.loan_id and c.coll_date <= p_ason)
    from loan_npa(p_company, p_ason) x
    join loans lo on lo.id = x.loan_id join parties p on p.id = lo.party_id
    left join loan_npa_marks m on m.loan_id = x.loan_id
    left join app_users u on u.user_id = m.set_by
   where x.npa or m.mode is not null;
end $$;
revoke all on function rpt_loan_npa(uuid, date) from public;
grant execute on function rpt_loan_npa(uuid, date) to authenticated;

-- a loan's NPA history (newest first)
create or replace function loan_npa_history(p_loan uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare co uuid;
begin
  select company_id into co from loans where id = p_loan;
  if co is null or not can_access_company(co) then raise exception 'Loan not found'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('old', g.old_mode, 'new', g.new_mode, 'note', g.note, 'by', coalesce(u.name, u.email), 'at', g.set_at)
                          order by g.set_at desc, g.id desc), '[]') from loan_npa_log g left join app_users u on u.user_id = g.set_by where g.loan_id = p_loan);
end $$;
revoke all on function loan_npa_history(uuid) from public;
grant execute on function loan_npa_history(uuid) to authenticated;

-- mark a loan by hand: 'NPA', 'LIVE' (keep live) or null (automatic by days again); a reason is needed
create or replace function set_loan_npa(p_loan uuid, p_mode text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare lo record; old text; nt text := nullif(left(trim(coalesce(p_note, '')), 300), '');
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can mark a loan NPA / Live' using errcode = '42501'; end if;
  select * into lo from loans where id = p_loan and parent_id is null;
  if not found or not can_access_company(lo.company_id) then raise exception 'Loan not found'; end if;
  if p_mode is not null and p_mode not in ('NPA', 'LIVE') then raise exception 'Choose NPA, Keep live or Automatic'; end if;
  if nt is null then raise exception 'Type the reason'; end if;
  select mode into old from loan_npa_marks where loan_id = p_loan;
  if old is not distinct from p_mode then return; end if;
  if p_mode is null then delete from loan_npa_marks where loan_id = p_loan;
  else
    insert into loan_npa_marks (loan_id, mode, note, set_by, set_at) values (p_loan, p_mode, nt, auth.uid(), now())
      on conflict (loan_id) do update set mode = excluded.mode, note = excluded.note, set_by = excluded.set_by, set_at = excluded.set_at;
  end if;
  insert into loan_npa_log (loan_id, old_mode, new_mode, note, set_by) values (p_loan, old, p_mode, nt, auth.uid());
end $$;
revoke all on function set_loan_npa(uuid, text, text) from public;
grant execute on function set_loan_npa(uuid, text, text) to authenticated;

-- Forecast: Live loans only (NPA loans are listed on their own)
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
  a as (select * from loan_due_alloc(p_company, p_ason) x where x.paid < x.amount and x.due_date <= p_to and x.loan_id not in (select np.loan_id from np))
  select case when a.due_date <= p_ason then null::date else date_trunc(p_step, a.due_date)::date end,
         p.line_id, ln.name, count(distinct a.loan_id)::integer, count(*)::integer, sum(a.amount - a.paid)::numeric
    from a join loans l on l.id = a.loan_id join parties p on p.id = l.party_id left join lines ln on ln.id = p.line_id
   group by 1, 2, 3
   order by 1 nulls first, 3 nulls last;
end $$;

-- the collection list of a period: Live loans only
create or replace function rpt_loan_due_list(p_company uuid, p_ason date, p_from date, p_to date)
returns table(loan_id uuid, party_id uuid, customer text, party_code text, phone text, area text, line_id uuid, line_name text,
              loan_date date, frequency text, every_days integer, n_dues integer, loan_amount numeric,
              dues integer, due_nos text, first_date date, last_date date, amount numeric,
              overdue numeric, balance numeric, last_coll date)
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
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last from collections c
          where c.loan_id in (select pick.loan_id from pick) and c.coll_date <= p_ason group by c.loan_id)
  select l.id, p.id, p.name, p.code, p.phone, p.area, p.line_id, ln.name,
         l.loan_date, l.frequency, l.every_days, l.n_dues, l.loan_amount,
         pick.n, pick.nos, pick.d1, pick.d2, pick.amt,
         coalesce(od.amt, 0)::numeric, (l.loan_amount - coalesce(cs.tot, 0))::numeric, cs.last
    from pick join loans l on l.id = pick.loan_id
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join od on od.loan_id = l.id
    left join cs on cs.loan_id = l.id
   order by ln.name nulls last, p.name, l.loan_date;
end $$;
