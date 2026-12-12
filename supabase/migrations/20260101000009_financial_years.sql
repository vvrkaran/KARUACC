-- =====================================================================
-- Migration 009: financial years inside ONE company (no more company-per-year)
-- Run AFTER 008. Safe to run more than once.
--
--   * financial_years: each company has a list of years; status OPEN -> CLOSING -> FINALIZED
--       OPEN       normal work
--       CLOSING    next year is in use; old year still takes adjustments, but ONLY admin/manager may post
--       FINALIZED  locked for ever (only the administrator can reopen it)
--   * Every posting carries fy_id (stamped by the database from the posting date).
--   * Opening balances: transfer_opening() posts the balance-sheet balances of the earlier years as
--     'opening' postings on the new year's first day. It can be run again while the old year is not
--     finalized; opening_state() says whether the figures are out of date.
--   * Profit and loss accounts are NOT carried forward: they must be closed to Capital by a year-end
--     journal (manual, as decided). Journals (Dr/Cr entry between any accounts) are added here for that.
--   * Branch years follow the Common company: add / change status on the Common company and the
--     branches follow in the same step.
-- =====================================================================

-- ---------- 1. financial years ----------------------------------------
create table if not exists financial_years (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references companies(id) on delete cascade,
  label        text not null,
  start_date   date not null,
  end_date     date not null,
  status       text not null default 'OPEN' check (status in ('OPEN','CLOSING','FINALIZED')),
  opening_from uuid references financial_years(id) on delete set null,
  opening_at   timestamptz,
  finalized_at timestamptz,
  created_at   timestamptz not null default now(),
  check (end_date > start_date),
  unique (company_id, start_date),
  unique (company_id, label)
);
create index if not exists financial_years_company_idx on financial_years (company_id, start_date);

create or replace function fy_label(s date, e date) returns text
language sql immutable as $$
  select case when extract(month from s) = 4 and extract(day from s) = 1 and e = (s + interval '1 year' - interval '1 day')::date
              then to_char(s,'YYYY') || '-' || to_char(e,'YY')
              else to_char(s,'DD/MM/YYYY') || ' to ' || to_char(e,'DD/MM/YYYY') end
$$;

create or replace function fy_validate() returns trigger
language plpgsql as $$
declare o record;
begin
  select label, start_date, end_date into o from financial_years
   where company_id = new.company_id and id <> new.id
     and daterange(start_date, end_date, '[]') && daterange(new.start_date, new.end_date, '[]') limit 1;
  if found then
    raise exception 'Financial year % overlaps the existing year % (% to %)', new.label, o.label,
      to_char(o.start_date,'DD/MM/YYYY'), to_char(o.end_date,'DD/MM/YYYY');
  end if;
  return new;
end $$;
drop trigger if exists fy_validate_trg on financial_years;
create trigger fy_validate_trg before insert or update of start_date, end_date on financial_years
  for each row execute function fy_validate();

-- existing companies: their begin/end dates become their first year (only when they have no year yet)
insert into financial_years (company_id, label, start_date, end_date)
select c.id, fy_label(c.begin_date, c.end_date), c.begin_date, c.end_date from companies c
where not exists (select 1 from financial_years y where y.company_id = c.id);

-- a new company gets its first year from the dates on the form; a new branch copies its Common company's years
create or replace function companies_first_year() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.company_type = 'BRANCH' and exists (select 1 from financial_years where company_id = new.parent_id) then
    insert into financial_years (company_id, label, start_date, end_date, status)
      select new.id, label, start_date, end_date, status from financial_years where company_id = new.parent_id;
  elsif not exists (select 1 from financial_years where company_id = new.id) then
    insert into financial_years (company_id, label, start_date, end_date)
      values (new.id, fy_label(new.begin_date, new.end_date), new.begin_date, new.end_date);
  end if;
  return new;
end $$;
drop trigger if exists companies_first_year_trg on companies;
create trigger companies_first_year_trg after insert on companies for each row execute function companies_first_year();

alter table financial_years enable row level security;
drop policy if exists fy_read on financial_years;
create policy fy_read on financial_years for select using (can_access_company(company_id));
grant select on financial_years to authenticated;           -- changes only through the functions below

-- ---------- 2. year stamp on postings, vouchers ------------------------
alter table postings add column if not exists fy_id uuid references financial_years(id);
update postings p set fy_id = y.id from financial_years y
 where p.fy_id is null and y.company_id = p.company_id and p.post_date between y.start_date and y.end_date;
create index if not exists postings_fy_idx on postings (fy_id);
do $$ begin
  if not exists (select 1 from postings where fy_id is null) then
    alter table postings alter column fy_id set not null;
  end if;
end $$;

alter table vouchers add column if not exists fy_id uuid references financial_years(id);
create or replace function row_set_fy() returns trigger
language plpgsql security definer set search_path = public as $$
declare d date := (to_jsonb(new)->>TG_ARGV[0])::date;
begin
  new.fy_id := (select id from financial_years where company_id = new.company_id and d between start_date and end_date);
  return new;
end $$;
drop trigger if exists vouchers_fy_trg on vouchers;
create trigger vouchers_fy_trg before insert or update of vdate, company_id on vouchers
  for each row execute function row_set_fy('vdate');
update vouchers v set fy_id = y.id from financial_years y
 where v.fy_id is null and y.company_id = v.company_id and v.vdate between y.start_date and y.end_date;

-- ---------- 3. the posting rule: which year may take an entry ----------
create or replace function assert_year_postable(p_company uuid, p_date date) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare y record; cn text;
begin
  select * into y from financial_years where company_id = p_company and p_date between start_date and end_date;
  if not found then
    select name into cn from companies where id = p_company;
    raise exception 'No financial year of "%" covers %. Add the year under Companies > Financial years.', cn, to_char(p_date,'DD/MM/YYYY');
  end if;
  if y.status = 'FINALIZED' then
    raise exception 'Financial year % is finalized - entries dated % cannot be posted or changed', y.label, to_char(p_date,'DD/MM/YYYY');
  end if;
  if y.status = 'CLOSING' and not has_role(array['admin','manager']) then
    raise exception 'Financial year % is being closed - only the administrator or a manager can post or change entries in it', y.label;
  end if;
  return y.id;
end $$;

create or replace function repost_source(
  p_work_company uuid, p_source_type text, p_source_id text, p_date date, p_lines jsonb
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record; l jsonb; v_company uuid; v_type text; v_name text; v_parent uuid; n integer := 0; bad record; v_ledger_ok boolean;
begin
  if not has_role(array['admin','manager','agent']) then
    raise exception 'You are not allowed to post entries' using errcode = '42501';
  end if;
  if not can_access_company(p_work_company) then
    raise exception 'You do not have access to this company' using errcode = '42501';
  end if;
  perform assert_company_feature(p_work_company,
          case when p_source_type in ('loan','collection') then p_source_type else 'voucher' end);

  -- what this source posted before must still be changeable (period lock + financial year status)
  for r in select distinct company_id, post_date from postings
           where source_type = p_source_type and source_id = p_source_id loop
    if p_source_type not in ('opening','opening_adj') then      -- opening balances may be corrected in any year (admin / manager only)
      perform assert_not_locked(r.company_id, r.post_date);
      perform assert_year_postable(r.company_id, r.post_date);
    end if;
  end loop;

  create temp table if not exists _new_lines (company_id uuid, ledger_id uuid, amount numeric(14,2), narration text, fy_id uuid) on commit drop;
  truncate _new_lines;
  for l in select * from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
    select active into v_ledger_ok from ledger_accounts where id = (l->>'ledger_id')::uuid;
    if v_ledger_ok is null or not v_ledger_ok then
      raise exception 'Ledger account % not found or inactive', l->>'ledger_id';
    end if;
    if (l->>'amount')::numeric = 0 then continue; end if;
    v_company := coalesce((l->>'company_id')::uuid, p_work_company);
    select company_type, name, parent_id into v_type, v_name, v_parent from companies where id = v_company and active;
    if v_type is null then raise exception 'Company not found or inactive'; end if;
    -- only loans and collections may post into the branches of the working company
    if p_source_type not in ('loan','collection') and v_company <> p_work_company then
      raise exception 'A % can only post to the company it is raised in', p_source_type;
    end if;
    if p_source_type in ('loan','collection') and v_company <> p_work_company and v_parent is distinct from p_work_company then
      raise exception '"%" is not the company you are working in or one of its branches, so it cannot take a % posting', v_name, p_source_type;
    end if;
    insert into _new_lines (company_id, ledger_id, amount, narration)
      values (v_company, (l->>'ledger_id')::uuid, (l->>'amount')::numeric, l->>'narration');
  end loop;

  -- opening balances (typed in, corrected, or carried forward) may be out of balance when the books themselves are;
  -- the reports show the difference on its own line. Every other entry must balance.
  if p_source_type not in ('opening','opening_adj') then
    for bad in select company_id, sum(amount) s from _new_lines group by company_id having sum(amount) <> 0 loop
      raise exception 'Entries do not balance (difference %). Debits must equal credits.', bad.s;
    end loop;
  end if;

  for r in select distinct company_id from _new_lines loop
    if p_source_type in ('opening','opening_adj') then
      update _new_lines set fy_id = (select y.id from financial_years y where y.company_id = r.company_id and p_date between y.start_date and y.end_date)
       where company_id = r.company_id;
      if exists (select 1 from _new_lines where company_id = r.company_id and fy_id is null) then
        raise exception 'No financial year covers %', to_char(p_date,'DD/MM/YYYY');
      end if;
    else
      perform assert_not_locked(r.company_id, p_date);
      update _new_lines set fy_id = assert_year_postable(r.company_id, p_date) where company_id = r.company_id;
    end if;
  end loop;

  delete from postings where source_type = p_source_type and source_id = p_source_id;
  insert into postings (company_id, ledger_id, post_date, amount, source_type, source_id, narration, created_by, fy_id)
    select company_id, ledger_id, p_date, amount, p_source_type, p_source_id, narration, auth.uid(), fy_id from _new_lines;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function repost_source(uuid,text,text,date,jsonb) to authenticated;

-- ---------- 4. managing years -------------------------------------------
create or replace function add_financial_year(p_company uuid, p_start date, p_end date) returns uuid
language plpgsql security definer set search_path = public as $$
declare c record; y uuid; b record;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can do this' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select * into c from companies where id = p_company;
  if not found then raise exception 'Company not found'; end if;
  if c.company_type = 'BRANCH' then raise exception 'The years of a branch follow its common company - add the year on the common company'; end if;
  if p_start is null or p_end is null or p_end <= p_start then raise exception 'The year must end after it begins'; end if;
  insert into financial_years (company_id, label, start_date, end_date) values (p_company, fy_label(p_start, p_end), p_start, p_end) returning id into y;
  for b in select id from companies where parent_id = p_company loop
    insert into financial_years (company_id, label, start_date, end_date) values (b.id, fy_label(p_start, p_end), p_start, p_end);
  end loop;
  return y;
end $$;

create or replace function delete_financial_year(p_year uuid) returns void
language plpgsql security definer set search_path = public as $$
declare y record;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can do this' using errcode = '42501'; end if;
  select * into y from financial_years where id = p_year;
  if not found or not can_access_company(y.company_id) then raise exception 'Financial year not found'; end if;
  if y.status <> 'OPEN' then raise exception 'Only an Open year can be deleted'; end if;
  if exists (select 1 from postings po join companies c on c.id = po.company_id
             where (c.id = y.company_id or c.parent_id = y.company_id) and po.post_date between y.start_date and y.end_date) then
    raise exception 'Year % already has entries and cannot be deleted', y.label;
  end if;
  delete from financial_years where start_date = y.start_date and end_date = y.end_date
     and (company_id = y.company_id or company_id in (select id from companies where parent_id = y.company_id));
end $$;

-- the balance-sheet balances brought forward into a new year, compared with what was already transferred
create or replace function opening_rows(p_new uuid)
returns table(company_id uuid, company_name text, ledger_id uuid, ledger_name text, closing numeric, posted numeric)
language sql stable security definer set search_path = public as $$
  with y as (select * from financial_years where id = p_new),
  grp as (
    select gy.id as gy_id, c.id as cid, c.name as cname
      from y join companies c on (c.id = y.company_id or c.parent_id = y.company_id)
      join financial_years gy on gy.company_id = c.id and gy.start_date = y.start_date
     where can_access_company(c.id)),
  cl as (
    select po.company_id cid, po.ledger_id, sum(po.amount) amt
      from postings po join y on po.post_date < y.start_date
     where po.company_id in (select cid from grp) group by 1, 2),
  ps as (
    select po.company_id cid, po.ledger_id, sum(po.amount) amt
      from postings po where po.source_type = 'opening' and po.fy_id in (select gy_id from grp) group by 1, 2)
  select g.cid, g.cname, la.id, la.name, coalesce(cl.amt,0), coalesce(ps.amt,0)
    from grp g join ledger_accounts la on la.nature in ('Asset','Liability','Capital')
    left join cl on cl.cid = g.cid and cl.ledger_id = la.id
    left join ps on ps.cid = g.cid and ps.ledger_id = la.id
   where coalesce(cl.amt,0) <> 0 or coalesce(ps.amt,0) <> 0
$$;

create or replace function opening_state(p_year uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare y record; p record; n integer; st text;
begin
  select * into y from financial_years where id = p_year;
  if not found or not can_access_company(y.company_id) then raise exception 'Financial year not found'; end if;
  select * into p from financial_years where company_id = y.company_id and end_date < y.start_date order by end_date desc limit 1;
  if not found then return jsonb_build_object('state','na'); end if;
  select count(*) into n from opening_rows(p_year) r where r.closing <> r.posted;
  st := case when y.opening_at is null then 'not_done' when n = 0 then 'current' else 'stale' end;
  return jsonb_build_object('state', st, 'changes', n, 'transferred_at', y.opening_at, 'from_label', p.label, 'from_status', p.status);
end $$;

create or replace function transfer_opening(p_new_year uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare y record; p record; g record; gy record; pl numeric; lines jsonb; cnt integer := 0; k integer;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can do this' using errcode = '42501'; end if;
  select * into y from financial_years where id = p_new_year;
  if not found or not can_access_company(y.company_id) then raise exception 'Financial year not found'; end if;
  if (select company_type from companies where id = y.company_id) = 'BRANCH' then
    raise exception 'Transfer from the common company - it brings its branches along';
  end if;
  if y.status = 'FINALIZED' then raise exception 'Year % is finalized', y.label; end if;
  select * into p from financial_years where company_id = y.company_id and end_date < y.start_date order by end_date desc limit 1;
  if not found then raise exception 'There is no earlier financial year to bring balances from'; end if;
  if p.status = 'FINALIZED' then raise exception 'Year % is finalized - its balances are frozen and cannot be transferred again', p.label; end if;

  for g in select c.id, c.name from companies c where c.id = y.company_id or c.parent_id = y.company_id order by (c.id = y.company_id) desc, c.name loop
    select * into gy from financial_years where company_id = g.id and start_date = y.start_date;
    if not found then raise exception 'Company "%" has no year starting %', g.name, to_char(y.start_date,'DD/MM/YYYY'); end if;
    if not can_access_company(g.id) then raise exception 'You need access to "%" too (it is a branch of this company)', g.name using errcode = '42501'; end if;
    select coalesce(sum(po.amount),0) into pl from postings po join ledger_accounts la on la.id = po.ledger_id
     where po.company_id = g.id and po.post_date < y.start_date and la.nature in ('Income','Expense');
    if pl <> 0 then
      raise exception 'Profit and loss accounts of "%" are not closed (net %). Post the year-end Journal that moves the profit or loss to Capital, then transfer again.', g.name, pl;
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('ledger_id', r.ledger_id, 'amount', r.closing, 'narration', 'Opening balance')), '[]'::jsonb)
      into lines from opening_rows(p_new_year) r where r.company_id = g.id and r.closing <> 0;
    k := repost_source(g.id, 'opening', gy.id::text, y.start_date, lines);
    cnt := cnt + k;
    update financial_years set opening_from = p.id, opening_at = now() where id = gy.id;
  end loop;
  return cnt;
end $$;

create or replace function set_year_status(p_year uuid, p_status text) returns text
language plpgsql security definer set search_path = public as $$
declare y record; nxt record; st jsonb;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can do this' using errcode = '42501'; end if;
  select * into y from financial_years where id = p_year;
  if not found or not can_access_company(y.company_id) then raise exception 'Financial year not found'; end if;
  if (select company_type from companies where id = y.company_id) = 'BRANCH' then
    raise exception 'The years of a branch follow its common company - change the status on the common company';
  end if;
  if p_status = y.status then return y.status; end if;
  select * into nxt from financial_years where company_id = y.company_id and start_date > y.end_date order by start_date limit 1;

  if y.status = 'OPEN' and p_status = 'CLOSING' then
    if not found then raise exception 'Add the next financial year first, then start closing %', y.label; end if;
  elsif y.status = 'CLOSING' and p_status = 'OPEN' then
    null;
  elsif y.status = 'CLOSING' and p_status = 'FINALIZED' then
    if not has_role(array['admin']) then raise exception 'Only the administrator can finalize a year' using errcode = '42501'; end if;
    if nxt.id is not null then
      st := opening_state(nxt.id);
      if st->>'state' <> 'current' then
        raise exception 'Transfer the opening balances into % first (they are %)', nxt.label,
          case st->>'state' when 'stale' then 'out of date' else 'not transferred yet' end;
      end if;
    end if;
  elsif y.status = 'FINALIZED' and p_status = 'CLOSING' then
    if not has_role(array['admin']) then raise exception 'Only the administrator can reopen a finalized year' using errcode = '42501'; end if;
    if exists (select 1 from financial_years where company_id = y.company_id and start_date > y.end_date and status = 'FINALIZED') then
      raise exception 'A later year is finalized - reopen that one first';
    end if;
  else
    raise exception 'A year cannot go from % to %', y.status, p_status;
  end if;

  update financial_years set status = p_status, finalized_at = case when p_status = 'FINALIZED' then now() else null end
   where start_date = y.start_date and end_date = y.end_date
     and (company_id = y.company_id or company_id in (select id from companies where parent_id = y.company_id));
  return p_status;
end $$;

grant execute on function add_financial_year(uuid,date,date) to authenticated;
grant execute on function delete_financial_year(uuid) to authenticated;
grant execute on function opening_rows(uuid) to authenticated;
grant execute on function opening_state(uuid) to authenticated;
grant execute on function transfer_opening(uuid) to authenticated;
grant execute on function set_year_status(uuid,text) to authenticated;

-- ---------- 5. Journal: an entry between any accounts (year-end closing, corrections) ----------
create table if not exists journals (
  id         uuid primary key default gen_random_uuid(),
  jno        bigint generated always as identity,
  company_id uuid not null references companies(id),
  jdate      date not null,
  narration  text,
  fy_id      uuid references financial_years(id),
  version    integer not null default 1,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
create table if not exists journal_lines (
  id         uuid primary key default gen_random_uuid(),
  journal_id uuid not null references journals(id) on delete cascade,
  line_no    integer not null,
  direction  text not null check (direction in ('DR','CR')),
  ledger_id  uuid not null references ledger_accounts(id),
  amount     numeric(14,2) not null check (amount > 0),
  narration  text,
  unique (journal_id, line_no)
);
create index if not exists journals_company_date_idx on journals (company_id, jdate);
drop trigger if exists journals_fy_trg on journals;
create trigger journals_fy_trg before insert or update of jdate, company_id on journals
  for each row execute function row_set_fy('jdate');

alter table journals enable row level security;
alter table journal_lines enable row level security;
drop policy if exists jo_read on journals;
create policy jo_read on journals for select using (can_access_company(company_id));
drop policy if exists jl_read on journal_lines;
create policy jl_read on journal_lines for select using (exists (select 1 from journals j where j.id = journal_id and can_access_company(j.company_id)));
grant select on journals, journal_lines to authenticated;

create or replace function save_journal(p_company uuid, p_id uuid, p_date date, p_narration text, p_lines jsonb, p_version integer)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare jid uuid; ver integer; l jsonb; n integer := 0; amt numeric; dr numeric := 0; cr numeric := 0; plines jsonb := '[]'; jn bigint; old_date date;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can save journals' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_date is null then raise exception 'Enter the date'; end if;
  for l in select * from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
    n := n + 1;
    amt := (l->>'amount')::numeric;
    if amt is null or amt <= 0 then raise exception 'Line %: enter an amount', n; end if;
    if l->>'direction' not in ('DR','CR') then raise exception 'Line %: choose Dr or Cr', n; end if;
    if (l->>'ledger_id') is null then raise exception 'Line %: choose the account', n; end if;
    if l->>'direction' = 'DR' then dr := dr + amt; else cr := cr + amt; end if;
    plines := plines || jsonb_build_object('ledger_id', l->>'ledger_id', 'amount', case when l->>'direction' = 'DR' then amt else -amt end, 'narration', coalesce(l->>'narration', p_narration));
  end loop;
  if n < 2 then raise exception 'A journal needs at least two lines'; end if;
  if dr <> cr then raise exception 'Debits (%) and credits (%) are not equal', dr, cr; end if;

  if p_id is null then
    insert into journals (company_id, jdate, narration, created_by, updated_by)
      values (p_company, p_date, nullif(trim(coalesce(p_narration,'')),''), auth.uid(), auth.uid()) returning id, jno into jid, jn;
  else
    select id, version, jdate into jid, ver, old_date from journals where id = p_id and company_id = p_company for update;
    if jid is null then raise exception 'Journal not found'; end if;
    if ver <> coalesce(p_version,0) then raise exception 'This journal was changed by someone else. Reload it and try again.'; end if;
    update journals set jdate = p_date, narration = nullif(trim(coalesce(p_narration,'')),''), version = version + 1, updated_by = auth.uid(), updated_at = now()
     where id = jid returning jno, version into jn, ver;
  end if;
  delete from journal_lines where journal_id = jid;
  n := 0;
  for l in select * from jsonb_array_elements(p_lines) loop
    n := n + 1;
    insert into journal_lines (journal_id, line_no, direction, ledger_id, amount, narration)
      values (jid, n, l->>'direction', (l->>'ledger_id')::uuid, (l->>'amount')::numeric, nullif(trim(coalesce(l->>'narration','')),''));
  end loop;
  perform repost_source(p_company, 'journal', jid::text, p_date, plines);
  return jsonb_build_object('id', jid, 'jno', jn, 'version', (select version from journals where id = jid));
end $$;

create or replace function delete_journal(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare j record;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can delete journals' using errcode = '42501'; end if;
  select * into j from journals where id = p_id;
  if not found or not can_access_company(j.company_id) then raise exception 'Journal not found'; end if;
  perform repost_source(j.company_id, 'journal', j.id::text, j.jdate, '[]'::jsonb);
  delete from journals where id = j.id;
end $$;
grant execute on function save_journal(uuid,uuid,date,text,jsonb,integer) to authenticated;
grant execute on function delete_journal(uuid) to authenticated;
