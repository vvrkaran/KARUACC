-- =====================================================================
-- Loan & Accounts system - Migration 001: foundation
-- Users and roles, companies, ledger accounts, parties,
-- period lock, and the posting engine (the new post()/ACBAL).
-- Run this once in Supabase: SQL Editor -> New query -> paste -> Run.
-- =====================================================================

-- ---------- 1. Users and roles ---------------------------------------
-- role: admin (everything), manager (masters + entries), agent (collections), viewer (read only)
create table if not exists app_users (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text,
  name       text,
  role       text not null default 'viewer' check (role in ('admin','manager','agent','viewer')),
  active     boolean not null default false,
  created_at timestamptz not null default now()
);

-- The FIRST person who signs up becomes an active admin.
-- Everyone after that waits (inactive) until an admin approves them.
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare first_user boolean;
begin
  select not exists (select 1 from app_users) into first_user;
  insert into app_users(user_id, email, name, role, active)
  values (new.id, new.email, split_part(new.email,'@',1),
          case when first_user then 'admin' else 'viewer' end, first_user);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- helpers used by the access rules
create or replace function current_role_name() returns text
language sql stable security definer set search_path = public as $$
  select role from app_users where user_id = auth.uid() and active
$$;

create or replace function has_role(roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(current_role_name() = any(roles), false)
$$;

-- ---------- 2. Masters -----------------------------------------------
create table if not exists companies (
  id        uuid primary key default gen_random_uuid(),
  code      text not null unique,
  name      text not null,
  is_common boolean not null default false,   -- the "common" company that loans are shared from
  active    boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists ledger_accounts (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  code       text,
  name       text not null,
  nature     text not null default 'Asset'
             check (nature in ('Asset','Liability','Income','Expense','Capital')),
  kind       text not null default 'Normal' check (kind in ('Normal','Bank')),  -- Bank = shows in voucher Bank list
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, name)
);

create table if not exists parties (
  id      uuid primary key default gen_random_uuid(),
  code    text unique,
  name    text not null,
  phone   text,
  address text,
  area    text,
  line    text,
  notes   text,
  active  boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists parties_name_idx on parties (lower(name));

-- ---------- 3. Period lock -------------------------------------------
-- Nothing can be posted, changed or deleted on or before locked_upto.
create table if not exists period_locks (
  company_id   uuid primary key references companies(id),
  locked_upto  date not null,
  updated_by   uuid references auth.users(id),
  updated_at   timestamptz not null default now()
);

-- ---------- 4. Postings (the ledger) ---------------------------------
-- Same idea as the Clipper ACBAL: debit is +, credit is -.
-- Every set of postings from one source must add up to zero.
create table if not exists postings (
  id          bigserial primary key,
  company_id  uuid not null references companies(id),
  ledger_id   uuid not null references ledger_accounts(id),
  post_date   date not null,
  amount      numeric(14,2) not null check (amount <> 0),   -- Dr +, Cr -
  source_type text not null,                                -- 'voucher','loan','collection',...
  source_id   text not null,                                -- id of the voucher/loan/collection-day
  narration   text,
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now()
);
create index if not exists postings_ledger_date_idx on postings (company_id, ledger_id, post_date);
create index if not exists postings_source_idx on postings (source_type, source_id);

-- ---------- 5. Posting engine ----------------------------------------
create or replace function assert_not_locked(p_company uuid, p_date date) returns void
language plpgsql stable as $$
declare lk date;
begin
  select locked_upto into lk from period_locks where company_id = p_company;
  if lk is not null and p_date <= lk then
    raise exception 'Period is locked up to % - cannot post or change entries dated %', lk, p_date
      using errcode = 'P0001';
  end if;
end $$;

-- repost_source: delete everything this source posted before, then post the new lines.
-- One call = one transaction (all or nothing). Pass an empty array to just delete.
-- p_lines example: [{"ledger_id":"...","amount":10000,"narration":"..."},{"ledger_id":"...","amount":-10000}]
-- Lines are grouped by company (taken from the ledger), and each company's lines must add up to zero.
create or replace function repost_source(
  p_source_type text, p_source_id text, p_date date, p_lines jsonb
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record; l jsonb; v_company uuid; n integer := 0; bad record;
begin
  if not has_role(array['admin','manager','agent']) then
    raise exception 'You are not allowed to post entries' using errcode = '42501';
  end if;

  -- period lock: old postings of this source ...
  for r in select distinct company_id, post_date from postings
           where source_type = p_source_type and source_id = p_source_id loop
    perform assert_not_locked(r.company_id, r.post_date);
  end loop;

  -- ... and the new lines
  create temp table if not exists _new_lines (company_id uuid, ledger_id uuid, amount numeric(14,2), narration text) on commit drop;
  truncate _new_lines;
  for l in select * from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
    select company_id into v_company from ledger_accounts where id = (l->>'ledger_id')::uuid and active;
    if v_company is null then
      raise exception 'Ledger account % not found or inactive', l->>'ledger_id';
    end if;
    if (l->>'amount')::numeric = 0 then continue; end if;
    insert into _new_lines values (v_company, (l->>'ledger_id')::uuid, (l->>'amount')::numeric, l->>'narration');
  end loop;

  for bad in select company_id, sum(amount) s from _new_lines group by company_id having sum(amount) <> 0 loop
    raise exception 'Entries do not balance (difference %). Debits must equal credits.', bad.s;
  end loop;
  for r in select distinct company_id from _new_lines loop
    perform assert_not_locked(r.company_id, p_date);
  end loop;

  delete from postings where source_type = p_source_type and source_id = p_source_id;
  insert into postings (company_id, ledger_id, post_date, amount, source_type, source_id, narration, created_by)
    select company_id, ledger_id, p_date, amount, p_source_type, p_source_id, narration, auth.uid() from _new_lines;
  get diagnostics n = row_count;
  return n;
end $$;

-- balance of one ledger account up to (and including) a date. Dr positive, Cr negative.
create or replace function ledger_balance(p_ledger uuid, p_upto date) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount),0) from postings
  where ledger_id = p_ledger and post_date <= p_upto and has_role(array['admin','manager','agent','viewer'])
$$;

-- ---------- 6. Access rules (Row Level Security) ---------------------
alter table app_users       enable row level security;
alter table companies       enable row level security;
alter table ledger_accounts enable row level security;
alter table parties         enable row level security;
alter table period_locks    enable row level security;
alter table postings        enable row level security;

-- app_users: you see yourself; admin sees and manages everyone
drop policy if exists au_self on app_users;
create policy au_self on app_users for select using (user_id = auth.uid() or has_role(array['admin']));
drop policy if exists au_admin_write on app_users;
create policy au_admin_write on app_users for update using (has_role(array['admin'])) with check (has_role(array['admin']));

-- masters: any active user reads; admin/manager write
do $$ declare t text; begin
  foreach t in array array['companies','ledger_accounts','parties'] loop
    execute format('drop policy if exists %I_read on %I', t, t);
    execute format('create policy %I_read on %I for select using (has_role(array[''admin'',''manager'',''agent'',''viewer'']))', t, t);
    execute format('drop policy if exists %I_ins on %I', t, t);
    execute format('create policy %I_ins on %I for insert with check (has_role(array[''admin'',''manager'']))', t, t);
    execute format('drop policy if exists %I_upd on %I', t, t);
    execute format('create policy %I_upd on %I for update using (has_role(array[''admin'',''manager''])) with check (has_role(array[''admin'',''manager'']))', t, t);
  end loop;
end $$;
-- (no delete policy on masters: records are made inactive, never deleted)

drop policy if exists pl_read on period_locks;
create policy pl_read on period_locks for select using (has_role(array['admin','manager','agent','viewer']));
drop policy if exists pl_write on period_locks;
create policy pl_write on period_locks for all using (has_role(array['admin'])) with check (has_role(array['admin']));

-- postings: readable, but NEVER written directly - only through repost_source()
drop policy if exists po_read on postings;
create policy po_read on postings for select using (has_role(array['admin','manager','agent','viewer']));

-- ---------- 7. Permissions for the API roles -------------------------
grant usage on schema public to authenticated;
grant select, insert, update on companies, ledger_accounts, parties to authenticated;
grant select, insert, update, delete on period_locks to authenticated;
grant select, update on app_users to authenticated;
grant select on postings to authenticated;
grant execute on function repost_source(text,text,date,jsonb) to authenticated;
grant execute on function ledger_balance(uuid,date) to authenticated;
grant execute on function current_role_name() to authenticated;
grant execute on function has_role(text[]) to authenticated;
grant usage, select on all sequences in schema public to authenticated;
