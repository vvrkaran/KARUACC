-- =====================================================================
-- Migration 028: the owner's Workspaces screen (step 2 of Workspaces)
-- Safe to run more than once.
--   * The OWNER (the person who runs the service; table platform_owners, set only in the database)
--     sees every workspace: name, state, how many companies / users / entries.
--   * The owner adds a workspace (it starts with a basic list of account groups, a Cash account set
--     as the Cash head and a "Bank Accounts" Bank book group), renames it, switches it off / on and
--     HANDS IT OVER to the customer.
--   * Until it is handed over, the owner may OPEN the workspace to set it up (companies, accounts,
--     opening balances, old DOS import) and works there as its administrator. Every visit is recorded
--     in workspace_access_log, which the workspace's own administrator can read.
--   * After hand-over the owner can no longer open it (Support access, given by the customer, comes later).
-- =====================================================================

create table if not exists platform_owners (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table platform_owners enable row level security;   -- no policies: read only through the functions below
-- the owner is the first administrator of the first workspace (the person who set the system up)
insert into platform_owners (user_id)
select u.user_id from app_users u
 where u.role = 'admin' and u.active and u.workspace_id = default_ws()
   and not exists (select 1 from platform_owners)
 order by u.created_at limit 1;

alter table workspaces add column if not exists handed_over_at timestamptz;
alter table workspaces add column if not exists created_by uuid references auth.users(id);
create unique index if not exists workspaces_name_uq on workspaces (lower(name));

-- the workspace the owner is working in for now (null = their own)
alter table app_users add column if not exists acting_ws uuid references workspaces(id);

create table if not exists workspace_access_log (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id      uuid references auth.users(id) on delete set null,
  email        text,
  kind         text not null default 'setup' check (kind in ('setup','support')),
  started_at   timestamptz not null default now(),
  ended_at     timestamptz
);
create index if not exists workspace_access_log_ws_idx on workspace_access_log (workspace_id, started_at desc);
alter table workspace_access_log enable row level security;

create or replace function is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_owners o join app_users u on u.user_id = o.user_id
                  where o.user_id = auth.uid() and u.active)
$$;
grant execute on function is_owner() to authenticated;

-- the signed-in user's workspace: their own, or the one the owner opened to set up (not yet handed over)
create or replace function current_ws() returns uuid
language sql stable security definer set search_path = public as $$
  select case when u.acting_ws is not null and u.acting_ws <> u.workspace_id and u.active
                   and exists (select 1 from platform_owners o where o.user_id = u.user_id)
                   and exists (select 1 from workspaces w where w.id = u.acting_ws and w.handed_over_at is null)
              then u.acting_ws else u.workspace_id end
    from app_users u where u.user_id = auth.uid()
$$;

-- a role counts only while the user and the workspace are active; the owner setting up a workspace is its administrator
create or replace function current_role_name() returns text
language sql stable security definer set search_path = public as $$
  select case when w.id <> u.workspace_id then 'admin' else u.role end
    from app_users u join workspaces w on w.id = current_ws()
   where u.user_id = auth.uid() and u.active and (w.active or w.id <> u.workspace_id)
$$;

drop policy if exists wal_read on workspace_access_log;
create policy wal_read on workspace_access_log for select
  using (workspace_id = (select current_ws()) and has_role(array['admin']));
grant select on workspace_access_log to authenticated;

-- what the app shows at the top: the workspace you are in, and whether you are the owner setting it up
create or replace function my_workspace() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', w.id, 'name', w.name, 'active', w.active, 'home', u.workspace_id,
                            'acting', w.id <> u.workspace_id, 'owner', is_owner())
    from app_users u join workspaces w on w.id = current_ws() where u.user_id = auth.uid()
$$;
grant execute on function my_workspace() to authenticated;

create or replace function assert_owner() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Only the owner of the service can do this' using errcode = '42501'; end if;
end $$;

-- ---------- the owner's list ----------
create or replace function owner_workspaces()
returns table (id uuid, name text, active boolean, handed_over_at timestamptz, created_at timestamptz, is_home boolean,
               companies integer, users integer, entries bigint, last_entry date)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare home uuid;
begin
  perform assert_owner();
  select workspace_id into home from app_users where user_id = auth.uid();
  return query
  select w.id, w.name, w.active, w.handed_over_at, w.created_at, w.id = home,
         (select count(*)::int from companies c where c.workspace_id = w.id),
         (select count(*)::int from app_users u where u.workspace_id = w.id),
         (select count(*) from postings p join companies c on c.id = p.company_id where c.workspace_id = w.id),
         (select max(p.post_date) from postings p join companies c on c.id = p.company_id where c.workspace_id = w.id)
    from workspaces w
   order by (w.id = home) desc, lower(w.name);
end $$;
grant execute on function owner_workspaces() to authenticated;

-- ---------- a new workspace, with a starting list ----------
create or replace function owner_create_workspace(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare w uuid; ga uuid; gb uuid; cash uuid;
begin
  perform assert_owner();
  p_name := trim(coalesce(p_name, ''));
  if length(p_name) < 2 then raise exception 'Type a name for the workspace (at least 2 letters)'; end if;
  if exists (select 1 from workspaces where lower(name) = lower(p_name)) then raise exception 'A workspace called "%" already exists', p_name; end if;
  insert into workspaces (name, created_by) values (p_name, auth.uid()) returning id into w;
  -- account groups, each on its chart line
  insert into account_groups (workspace_id, name, normal_side, chart_line_id)
  select w, v.name, v.side, (select id from chart_lines where code = v.chart)
    from (values ('Assets','DR','1'), ('Bank Accounts','DR','1'), ('Fixed Assets','DR','2'), ('Liabilities','CR','3'),
                 ('Loans Taken','CR','4'), ('Capital','CR','5'), ('Income','CR','7'), ('Expenses','DR','8')) as v(name, side, chart);
  select id into ga from account_groups where workspace_id = w and name = 'Assets';
  select id into gb from account_groups where workspace_id = w and name = 'Bank Accounts';
  insert into bank_book_groups (workspace_id, group_id) values (w, gb);
  insert into ledger_accounts (workspace_id, code, name, nature, group_id) values (w, 'CASH', 'Cash', 'Asset', ga) returning id into cash;
  insert into account_heads (workspace_id, head_key, ledger_id) values (w, 'cash', cash);
  return w;
end $$;
grant execute on function owner_create_workspace(text) to authenticated;

create or replace function owner_rename_workspace(p_ws uuid, p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform assert_owner();
  p_name := trim(coalesce(p_name, ''));
  if length(p_name) < 2 then raise exception 'Type a name for the workspace (at least 2 letters)'; end if;
  if exists (select 1 from workspaces where lower(name) = lower(p_name) and id <> p_ws) then raise exception 'A workspace called "%" already exists', p_name; end if;
  update workspaces set name = p_name where id = p_ws;
  if not found then raise exception 'Workspace not found'; end if;
end $$;
grant execute on function owner_rename_workspace(uuid, text) to authenticated;

create or replace function owner_set_workspace_active(p_ws uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform assert_owner();
  if p_ws = (select workspace_id from app_users where user_id = auth.uid()) and not p_active then
    raise exception 'Your own workspace cannot be switched off';
  end if;
  update workspaces set active = p_active where id = p_ws;
  if not found then raise exception 'Workspace not found'; end if;
end $$;
grant execute on function owner_set_workspace_active(uuid, boolean) to authenticated;

-- ---------- opening a workspace to set it up, and leaving it ----------
create or replace function owner_leave() returns void
language plpgsql security definer set search_path = public as $$
begin
  update workspace_access_log set ended_at = now()
   where user_id = auth.uid() and ended_at is null;
  update app_users set acting_ws = null where user_id = auth.uid() and acting_ws is not null;
end $$;
grant execute on function owner_leave() to authenticated;

create or replace function owner_enter(p_ws uuid) returns void
language plpgsql security definer set search_path = public as $$
declare w workspaces; home uuid;
begin
  perform assert_owner();
  select workspace_id into home from app_users where user_id = auth.uid();
  perform owner_leave();
  if p_ws = home then return; end if;
  select * into w from workspaces where id = p_ws;
  if w.id is null then raise exception 'Workspace not found'; end if;
  if w.handed_over_at is not null then
    raise exception 'Workspace "%" has been handed over to the customer. You can open it only when they give you Support access.', w.name using errcode = '42501';
  end if;
  update app_users set acting_ws = p_ws where user_id = auth.uid();
  insert into workspace_access_log (workspace_id, user_id, email, kind)
    values (p_ws, auth.uid(), (select email from app_users where user_id = auth.uid()), 'setup');
end $$;
grant execute on function owner_enter(uuid) to authenticated;

-- hand-over is final: from now on only the customer (and the people they add) work in it
create or replace function owner_hand_over(p_ws uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform assert_owner();
  if p_ws = (select workspace_id from app_users where user_id = auth.uid()) then raise exception 'Your own workspace cannot be handed over'; end if;
  if not exists (select 1 from app_users where workspace_id = p_ws and role = 'admin' and active) then
    raise exception 'This workspace has no active administrator login yet. Make the customer''s login first, then hand it over.';
  end if;
  update workspaces set handed_over_at = now() where id = p_ws and handed_over_at is null;
  if not found then raise exception 'Workspace not found, or already handed over'; end if;
  update workspace_access_log set ended_at = now() where workspace_id = p_ws and ended_at is null;
  update app_users set acting_ws = null where acting_ws = p_ws;
end $$;
grant execute on function owner_hand_over(uuid) to authenticated;

-- a brand-new system: the very first person to sign in is also the owner
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare first_user boolean; w uuid;
begin
  select not exists (select 1 from app_users) into first_user;
  begin
    w := nullif(to_jsonb(new) -> 'raw_app_meta_data' ->> 'workspace_id', '')::uuid;
  exception when others then w := null;
  end;
  if w is not null and not exists (select 1 from workspaces where id = w) then w := null; end if;
  if w is null then
    if not exists (select 1 from workspaces) then insert into workspaces (name) values ('My workspace'); end if;
    w := default_ws();
  end if;
  insert into app_users(user_id, email, name, role, active, workspace_id)
  values (new.id, new.email, split_part(new.email,'@',1),
          case when first_user then 'admin' else 'viewer' end, first_user, w);
  if first_user and not exists (select 1 from platform_owners) then
    insert into platform_owners (user_id) values (new.id);
  end if;
  return new;
end $$;

-- fix for 027: a NEW company must be readable at once (Add company returns the saved row). can_access_company()
-- looks the company up, which cannot see a row that is still being inserted; the workspace part is already
-- checked by the restrictive policy companies_ws, so the read rule needs only the role and the user's access.
create or replace function has_company_grant(p_company uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_companies uc where uc.user_id = auth.uid() and uc.company_id = p_company)
$$;
grant execute on function has_company_grant(uuid) to authenticated;
drop policy if exists companies_read on companies;
create policy companies_read on companies for select using (
  has_role(array['admin','manager','agent','viewer'])
  and (current_role_name() = 'admin' or has_company_grant(id)));
