-- 025: Narration suggestions and standing entries (EMI, rent ...).
-- * narration_pins: narrations kept at the top of an account's suggestions (shared by all users and companies, like ledgers).
--   A narration may hold {month}: it is filled in with the entry's month ("Rent for {month}" -> "Rent for December 2026").
-- * narration_suggestions(company, account): the pinned narrations, then the last different narrations used with that
--   account in this company (2 years back, at most 12 in all). One small query, only when the narration box is opened.
-- * standing_entries: a fixed entry that falls due again and again (every month on a day, or every N days) in the Cash book
--   or a Bank book of one company.
-- * standing_marks: which due dates were posted or skipped.
-- * standing_due(company, from, to): every due date in the period with its status (null = still due).
-- * standing_mark(company, items, status): mark due dates posted / skipped, or '' to clear the mark (undo).
-- Posting itself goes through the normal Cash / Bank book (save_voucher), so all the usual checks apply.
-- Safe to re-run.

-- ---------- narrations ----------
create index if not exists voucher_lines_ledger_idx on voucher_lines (ledger_id);

create table if not exists narration_pins (
  id         uuid primary key default gen_random_uuid(),
  ledger_id  uuid not null references ledger_accounts(id) on delete cascade,
  text       text not null check (length(trim(text)) between 1 and 120),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (ledger_id, text)
);
alter table narration_pins enable row level security;
drop policy if exists np_read on narration_pins;
create policy np_read on narration_pins for select using (has_role(array['admin','manager','agent','viewer']));
grant select on narration_pins to authenticated;   -- changes only through narration_pin below

create or replace function narration_pin(p_ledger uuid, p_text text, p_pin boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change saved narrations' using errcode = '42501'; end if;
  if length(trim(coalesce(p_text, ''))) = 0 then raise exception 'The narration is empty'; end if;
  if p_pin then
    insert into narration_pins(ledger_id, text, created_by) values (p_ledger, trim(p_text), auth.uid()) on conflict (ledger_id, text) do nothing;
  else
    delete from narration_pins where ledger_id = p_ledger and text = trim(p_text);
  end if;
end $$;

create or replace function narration_suggestions(p_company uuid, p_ledger uuid)
returns table (narration text, pinned boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not has_role(array['admin','manager','agent','viewer']) or not can_access_company(p_company) then return; end if;
  return query
  select t.narration, t.pinned from (
    select p.text as narration, true as pinned, 0 as k, p.created_at as d
      from narration_pins p where p.ledger_id = p_ledger
    union all
    select x.narration, false, 1, x.d from (
      select l.narration, max(v.vdate)::timestamptz as d
        from voucher_lines l join vouchers v on v.id = l.voucher_id
       where l.ledger_id = p_ledger and v.company_id = p_company
         and length(trim(coalesce(l.narration, ''))) > 0 and v.vdate >= current_date - 730
       group by l.narration order by max(v.vdate) desc limit 12) x
     where not exists (select 1 from narration_pins p where p.ledger_id = p_ledger and p.text = x.narration)
  ) t
  order by t.k, t.d desc
  limit 12;
end $$;

-- ---------- standing entries ----------
create table if not exists standing_entries (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references companies(id),
  name         text not null,
  mode         text not null default 'CASH' check (mode in ('CASH','BANK')),
  bank_id      uuid references ledger_accounts(id),
  ledger_id    uuid not null references ledger_accounts(id),
  direction    text not null default 'OUT' check (direction in ('IN','OUT')),
  amount       numeric(14,2) not null check (amount > 0),
  narration    text,
  freq         text not null default 'MONTHLY' check (freq in ('MONTHLY','DAYS')),
  day_of_month integer check (day_of_month between 1 and 31),     -- empty: the day of the start date
  every_days   integer check (every_days between 1 and 365),
  start_date   date not null,
  end_date     date,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  constraint standing_bank check (mode = 'CASH' or bank_id is not null),
  constraint standing_days check (freq = 'MONTHLY' or every_days is not null),
  constraint standing_end check (end_date is null or end_date >= start_date)
);
create table if not exists standing_marks (
  standing_id uuid not null references standing_entries(id) on delete cascade,
  due_date    date not null,
  status      text not null check (status in ('POSTED','SKIPPED')),
  marked_by   uuid references auth.users(id),
  marked_at   timestamptz not null default now(),
  primary key (standing_id, due_date)
);
alter table standing_entries enable row level security;
alter table standing_marks enable row level security;
drop policy if exists se_read on standing_entries;
create policy se_read on standing_entries for select using (can_access_company(company_id));
drop policy if exists se_ins on standing_entries;
create policy se_ins on standing_entries for insert with check (has_role(array['admin','manager']) and can_access_company(company_id));
drop policy if exists se_upd on standing_entries;
create policy se_upd on standing_entries for update using (has_role(array['admin','manager']) and can_access_company(company_id))
  with check (has_role(array['admin','manager']) and can_access_company(company_id));
drop policy if exists sm_read on standing_marks;
create policy sm_read on standing_marks for select
  using (exists (select 1 from standing_entries s where s.id = standing_id and can_access_company(s.company_id)));
grant select, insert, update on standing_entries to authenticated;
grant select on standing_marks to authenticated;   -- changes only through standing_mark

-- every due date of the company's active standing entries between p_from and p_to
create or replace function standing_due(p_company uuid, p_from date, p_to date)
returns table (standing_id uuid, due_date date, name text, mode text, bank_id uuid, ledger_id uuid, direction text,
               amount numeric, narration text, status text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not has_role(array['admin','manager','agent','viewer']) or not can_access_company(p_company) then return; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'Choose a period of at most one year'; end if;
  return query
  with s as (
    select * from standing_entries se
     where se.company_id = p_company and se.active and se.start_date <= p_to and (se.end_date is null or se.end_date >= p_from)
  ), d as (
    -- every month: that day of the month (the last day when the month is shorter)
    select s.id, (date_trunc('month', m) + (least(coalesce(s.day_of_month, extract(day from s.start_date)::int),
              extract(day from date_trunc('month', m) + interval '1 month - 1 day')::int) - 1) * interval '1 day')::date as dd
      from s, generate_series(date_trunc('month', greatest(s.start_date, p_from)), p_to, interval '1 month') m
     where s.freq = 'MONTHLY'
    union all
    -- every N days from the start date
    select s.id, g::date
      from s, generate_series(s.start_date::timestamp, least(p_to, coalesce(s.end_date, p_to))::timestamp, s.every_days * interval '1 day') g
     where s.freq = 'DAYS'
  )
  select s.id, d.dd, s.name, s.mode, s.bank_id, s.ledger_id, s.direction, s.amount,
         replace(coalesce(s.narration, s.name), '{month}', to_char(d.dd, 'FMMonth YYYY')), mk.status
    from d join s on s.id = d.id
    left join standing_marks mk on mk.standing_id = s.id and mk.due_date = d.dd
   where d.dd between greatest(p_from, s.start_date) and least(p_to, coalesce(s.end_date, p_to))
   order by d.dd, s.mode, s.name;
end $$;

-- p_items: [{"id": standing id, "date": due date}, ...]; p_status 'POSTED' / 'SKIPPED', or '' to clear the mark
create or replace function standing_mark(p_company uuid, p_items jsonb, p_status text) returns integer
language plpgsql security definer set search_path = public as $$
declare x jsonb; n integer := 0;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to post standing entries' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if coalesce(p_status, '') not in ('POSTED', 'SKIPPED', '') then raise exception 'Unknown status'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if not exists (select 1 from standing_entries where id = (x->>'id')::uuid and company_id = p_company) then
      raise exception 'That standing entry is not in this company'; end if;
    if coalesce(p_status, '') = '' then
      delete from standing_marks where standing_id = (x->>'id')::uuid and due_date = (x->>'date')::date;
    else
      insert into standing_marks(standing_id, due_date, status, marked_by) values ((x->>'id')::uuid, (x->>'date')::date, p_status, auth.uid())
        on conflict (standing_id, due_date) do update set status = excluded.status, marked_by = auth.uid(), marked_at = now();
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
