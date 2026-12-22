-- 088: ONE LOGIN IN SEVERAL WORKSPACES (owner: "one client with 3 workspaces (3 unique A/C masters)"; chose "Build
-- workspace switch"). A login keeps its HOME workspace (app_users.workspace_id, role, active, password, sign-in) and may
-- also be a MEMBER of other workspaces (table workspace_members, a role per workspace, given by the owner). The person
-- switches between them (switch_workspace); app_users.cur_ws remembers the one chosen, so the next sign-in opens it.
-- current_ws() / current_role_name() follow the choice, so every RLS policy and function keeps working unchanged: each
-- workspace keeps its OWN companies, A/C Master, settings; nothing is shared or mixed. Safe to re-run.

create table if not exists workspace_members (
  user_id      uuid not null references app_users(user_id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  role         text not null default 'viewer' check (role in ('admin', 'manager', 'agent', 'viewer')),
  active       boolean not null default true,
  added_by     uuid references auth.users(id) on delete set null,
  added_at     timestamptz not null default now(),
  primary key (user_id, workspace_id)
);
create index if not exists workspace_members_ws_idx on workspace_members (workspace_id);
alter table workspace_members enable row level security;   -- no policies: read and changed only through the functions below
revoke all on workspace_members from public, anon, authenticated;

alter table app_users add column if not exists cur_ws uuid references workspaces(id) on delete set null;

-- the owner setting up a customer's workspace (migration 028), as one test
create or replace function ws_acting_ok(u app_users) returns boolean
language sql stable security definer set search_path = public as $$
  select u.acting_ws is not null and u.acting_ws <> u.workspace_id and u.active
     and exists (select 1 from platform_owners o where o.user_id = u.user_id)
     and exists (select 1 from workspaces w where w.id = u.acting_ws and w.handed_over_at is null)
$$;
revoke all on function ws_acting_ok(app_users) from public, anon, authenticated;

create or replace function current_ws() returns uuid
language sql stable security definer set search_path = public as $$
  select case when ws_acting_ok(u) then u.acting_ws
              when u.cur_ws is not null and u.cur_ws <> u.workspace_id and u.active
                   and exists (select 1 from workspace_members m join workspaces w on w.id = m.workspace_id
                                where m.user_id = u.user_id and m.workspace_id = u.cur_ws and m.active and w.active)
              then u.cur_ws
              else u.workspace_id end
    from app_users u where u.user_id = auth.uid()
$$;
grant execute on function current_ws() to authenticated;

-- home: the login's own role (the workspace must be on); the owner setting up: admin; a member: the member role
create or replace function current_role_name() returns text
language sql stable security definer set search_path = public as $$
  select case when w.id = u.workspace_id then case when w.active then u.role end
              when ws_acting_ok(u) and w.id = u.acting_ws then 'admin'
              else (select m.role from workspace_members m where m.user_id = u.user_id and m.workspace_id = w.id and m.active and w.active) end
    from app_users u join workspaces w on w.id = current_ws()
   where u.user_id = auth.uid() and u.active
$$;
grant execute on function current_role_name() to authenticated;

-- the workspaces this person can work in: the home one first, then the member ones (switched-off ones left out)
create or replace function my_workspaces() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x.home desc, x.name), '[]'::jsonb) from (
    select w.id, w.name, u.role, true as home, w.id = current_ws() as current
      from app_users u join workspaces w on w.id = u.workspace_id where u.user_id = auth.uid() and u.active
    union all
    select w.id, w.name, m.role, false, w.id = current_ws()
      from workspace_members m join workspaces w on w.id = m.workspace_id join app_users u on u.user_id = m.user_id
     where m.user_id = auth.uid() and m.active and w.active and u.active and m.workspace_id <> u.workspace_id) x
$$;
grant execute on function my_workspaces() to authenticated;

-- my_workspace (migration 035) + role (the role in THIS workspace) + member + the list for the switch;
-- acting = only the owner setting up a customer's workspace (a member's workspace is not "setting up")
create or replace function my_workspace() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', w.id, 'name', w.name, 'active', w.active, 'home', u.workspace_id,
                            'acting', ws_acting_ok(u) and w.id = u.acting_ws, 'owner', is_owner(),
                            'member', w.id <> u.workspace_id and not (ws_acting_ok(u) and w.id = u.acting_ws),
                            'role', current_role_name(), 'list', my_workspaces(),
                            'hidden', to_jsonb(w.hidden_pages), 'mediator_post', w.mediator_post,
                            'settings', coalesce(w.app_settings, '{}'::jsonb))
    from app_users u join workspaces w on w.id = current_ws() where u.user_id = auth.uid()
$$;
grant execute on function my_workspace() to authenticated;

-- switch to another of my workspaces (null or the home one = home); recorded in the Activity log of that workspace
create or replace function switch_workspace(p_ws uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u app_users; home boolean;
begin
  select * into u from app_users where user_id = auth.uid();
  if u.user_id is null or not u.active then raise exception 'Your login is not active' using errcode = '42501'; end if;
  home := p_ws is null or p_ws = u.workspace_id;
  if not home and not exists (select 1 from workspace_members m join workspaces w on w.id = m.workspace_id
                               where m.user_id = u.user_id and m.workspace_id = p_ws and m.active and w.active) then
    raise exception 'You are not in that workspace (or it is switched off)' using errcode = '42501';
  end if;
  update app_users set cur_ws = case when home then null else p_ws end, acting_ws = null where user_id = u.user_id;
  update workspace_access_log set ended_at = now() where user_id = u.user_id and ended_at is null;   -- an owner's setting-up visit ends
  perform act_put(coalesce(p_ws, u.workspace_id), null, 'open', 'Workspace', null, 'Switched to this workspace', null);
  return my_workspace();
end $$;
revoke all on function switch_workspace(uuid) from public, anon;
grant execute on function switch_workspace(uuid) to authenticated;

-- OWNER: add a login to another workspace (or change its role there), take it out again, see who is where
create or replace function owner_add_member(p_user uuid, p_ws uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare u app_users;
begin
  perform assert_owner();
  select * into u from app_users where user_id = p_user;
  if u.user_id is null then raise exception 'Login not found'; end if;
  if not exists (select 1 from workspaces where id = p_ws) then raise exception 'Workspace not found'; end if;
  if p_ws = u.workspace_id then raise exception 'That is already this login''s own workspace'; end if;
  if p_role is null or p_role not in ('admin', 'manager', 'agent', 'viewer') then raise exception 'Choose a role'; end if;
  insert into workspace_members (user_id, workspace_id, role, active, added_by)
  values (p_user, p_ws, p_role, true, auth.uid())
  on conflict (user_id, workspace_id) do update set role = excluded.role, active = true;
  perform act_put(p_ws, null, 'add', 'Users', p_user::text,
                  coalesce(nullif(u.name, ''), u.login_name, u.mobile, 'Login') || ' added to this workspace as ' || p_role || ' (sign-in from another workspace)', null);
end $$;
revoke all on function owner_add_member(uuid, uuid, text) from public, anon;
grant execute on function owner_add_member(uuid, uuid, text) to authenticated;

create or replace function owner_remove_member(p_user uuid, p_ws uuid) returns void
language plpgsql security definer set search_path = public as $$
declare u app_users;
begin
  perform assert_owner();
  select * into u from app_users where user_id = p_user;
  delete from workspace_members where user_id = p_user and workspace_id = p_ws;
  if not found then return; end if;
  delete from user_companies uc using companies c where uc.user_id = p_user and c.id = uc.company_id and c.workspace_id = p_ws;
  update app_users set cur_ws = null where user_id = p_user and cur_ws = p_ws;
  perform act_put(p_ws, null, 'delete', 'Users', p_user::text,
                  coalesce(nullif(u.name, ''), u.login_name, u.mobile, 'Login') || ' taken out of this workspace', null);
end $$;
revoke all on function owner_remove_member(uuid, uuid) from public, anon;
grant execute on function owner_remove_member(uuid, uuid) to authenticated;

-- the other workspaces of each login of one workspace (Logins list: "Also in ...")
create or replace function owner_login_workspaces(p_ws uuid)
returns table (user_id uuid, workspace_id uuid, workspace text, role text, active boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform assert_owner();
  return query select m.user_id, m.workspace_id, w.name, m.role, m.active
    from workspace_members m join workspaces w on w.id = m.workspace_id join app_users u on u.user_id = m.user_id
   where u.workspace_id = p_ws order by w.name;
end $$;
grant execute on function owner_login_workspaces(uuid) to authenticated;

-- the logins from OTHER workspaces that are members of one workspace
create or replace function owner_ws_members(p_ws uuid)
returns table (user_id uuid, name text, login_name text, mobile text, role text, active boolean, home text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform assert_owner();
  return query select u.user_id, u.name, u.login_name, u.mobile, m.role, m.active and u.active, w.name
    from workspace_members m join app_users u on u.user_id = m.user_id join workspaces w on w.id = u.workspace_id
   where m.workspace_id = p_ws order by coalesce(nullif(u.name, ''), u.login_name);
end $$;
grant execute on function owner_ws_members(uuid) to authenticated;

-- ADMINISTRATOR of the workspace being worked in: its members from other workspaces (Users screen), their role / on-off
create or replace function ws_members()
returns table (user_id uuid, name text, login_name text, mobile text, role text, active boolean, login_active boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can do this' using errcode = '42501'; end if;
  return query select u.user_id, u.name, u.login_name, u.mobile, m.role, m.active, u.active
    from workspace_members m join app_users u on u.user_id = m.user_id
   where m.workspace_id = current_ws() and u.workspace_id <> current_ws() order by coalesce(nullif(u.name, ''), u.login_name);
end $$;
grant execute on function ws_members() to authenticated;

create or replace function set_ws_member(p_user uuid, p_role text, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare old workspace_members; nm text;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can do this' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'You cannot change your own role or switch yourself off'; end if;
  if p_role not in ('admin', 'manager', 'agent', 'viewer') then raise exception 'Choose a role'; end if;
  select * into old from workspace_members where user_id = p_user and workspace_id = current_ws();
  if old.user_id is null then raise exception 'User not found'; end if;
  update workspace_members set role = p_role, active = coalesce(p_active, active) where user_id = p_user and workspace_id = current_ws();
  if p_role = 'admin' then delete from user_companies uc using companies c where uc.user_id = p_user and c.id = uc.company_id and c.workspace_id = current_ws(); end if;
  select coalesce(nullif(name, ''), login_name, mobile, 'Login') into nm from app_users where user_id = p_user;
  perform act_put(current_ws(), null, 'change', 'Users', p_user::text, nm || ' (from another workspace)',
                  jsonb_strip_nulls(jsonb_build_object('role', case when old.role <> p_role then jsonb_build_array(old.role, p_role) end,
                                                       'active', case when p_active is not null and old.active <> p_active then jsonb_build_array(old.active, p_active) end)));
end $$;
revoke all on function set_ws_member(uuid, text, boolean) from public, anon;
grant execute on function set_ws_member(uuid, text, boolean) to authenticated;

-- is this login a person of the workspace (its own, or a member)?
create or replace function ws_has_user(p_ws uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_users where user_id = p_user and workspace_id = p_ws)
      or exists (select 1 from workspace_members where user_id = p_user and workspace_id = p_ws)
$$;
revoke all on function ws_has_user(uuid, uuid) from public, anon, authenticated;

-- company access (migration 027) for members too
create or replace function set_company_users(p_company uuid, p_users uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can do this' using errcode = '42501'; end if;
  if not exists (select 1 from companies where id = p_company and workspace_id = current_ws()) then raise exception 'Company not found'; end if;
  delete from user_companies where company_id = p_company;
  insert into user_companies (user_id, company_id)
    select u.user_id, p_company from app_users u
     where u.user_id = any(coalesce(p_users,'{}'::uuid[])) and ws_has_user(current_ws(), u.user_id)
       and coalesce((select m.role from workspace_members m where m.user_id = u.user_id and m.workspace_id = current_ws() and u.workspace_id <> current_ws()), u.role) <> 'admin';
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function set_user_companies(p_user uuid, p_companies uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can do this' using errcode = '42501'; end if;
  if not ws_has_user(current_ws(), p_user) then raise exception 'User not found'; end if;
  delete from user_companies uc using companies c where uc.user_id = p_user and c.id = uc.company_id and c.workspace_id = current_ws();
  insert into user_companies (user_id, company_id)
    select p_user, c.id from companies c where c.id = any(coalesce(p_companies,'{}'::uuid[])) and c.workspace_id = current_ws();
  get diagnostics n = row_count;
  return n;
end $$;

-- the workspace guard (migration 027): a company access row may be for a member of the company's workspace
create or replace function ws_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare ok boolean := true;
begin
  if tg_op = 'UPDATE' and tg_table_name in ('companies','account_groups','ledger_accounts','account_heads','bank_rules','bank_formats','narration_pins','bank_book_groups') then
    if new.workspace_id is distinct from old.workspace_id then
      raise exception 'A record cannot be moved to another workspace' using errcode = '42501';
    end if;
  end if;
  case tg_table_name
    when 'ledger_accounts' then
      ok := new.group_id is null or ws_of_group(new.group_id) = new.workspace_id;
    when 'bank_book_groups' then
      ok := ws_of_group(new.group_id) = new.workspace_id;
    when 'account_heads', 'bank_rules', 'bank_formats', 'narration_pins' then
      ok := ws_of_ledger(new.ledger_id) = new.workspace_id;
    when 'companies' then
      ok := (new.parent_id is null or ws_of_company(new.parent_id) = new.workspace_id)
        and (new.transfer_company_id is null or ws_of_company(new.transfer_company_id) = new.workspace_id);
    when 'user_companies' then
      ok := ws_has_user(ws_of_company(new.company_id), new.user_id);
    when 'postings', 'bank_import_lines' then
      ok := ws_of_ledger(new.ledger_id) = ws_of_company(new.company_id);
    when 'vouchers' then
      ok := ws_of_ledger(new.header_ledger_id) = ws_of_company(new.company_id);
    when 'standing_entries' then
      ok := ws_of_ledger(new.ledger_id) = ws_of_company(new.company_id)
        and (new.bank_id is null or ws_of_ledger(new.bank_id) = ws_of_company(new.company_id));
    else ok := true;
  end case;
  if ok is false then   -- unknown (a missing row): the foreign key / not null rule reports it
    raise exception 'That belongs to another workspace' using errcode = '42501';
  end if;
  return new;
end $$;
