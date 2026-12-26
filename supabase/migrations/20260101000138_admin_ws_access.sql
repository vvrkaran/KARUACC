-- WORKSPACE ADMIN GIVES ACCESS TO HIS OTHER WORKSPACES (owner: "workspace admin: 1. create user (already: Settings > Users
-- > + New login) and 2. can grant him access to the workspaces he is admin of"). Until now only the service owner added a
-- login to another workspace (owner_add_member, migration 088).
-- Rules (all checked here, never in the app only):
--   * the caller must be an ACTIVE administrator of the workspace the access is given to (admin_of_ws), and
--   * the login must belong to (have as its own workspace) a workspace the caller also administers: an admin shares
--     his OWN people only, never logins of workspaces he does not run;
--   * a login is never added to its own workspace; nobody changes their own access here;
--   * every change is written to that workspace's Activity log (act_put), like the owner's.

-- is the signed-in person an active administrator of workspace p_ws? (its own workspace with role admin, or a member
-- there as admin; the service owner always)
create or replace function admin_of_ws(p_ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_owner()
      or exists (select 1 from app_users u join workspaces w on w.id = u.workspace_id
                  where u.user_id = auth.uid() and u.active and u.workspace_id = p_ws and u.role = 'admin' and w.active)
      or exists (select 1 from workspace_members m join app_users u on u.user_id = m.user_id join workspaces w on w.id = m.workspace_id
                  where m.user_id = auth.uid() and m.workspace_id = p_ws and m.active and m.role = 'admin' and u.active and w.active)
$$;
revoke all on function admin_of_ws(uuid) from public, anon;
grant execute on function admin_of_ws(uuid) to authenticated;

-- the logins whose own workspace is p_ws (for "+ Add from my other workspaces"); the caller administers p_ws
create or replace function admin_ws_logins(p_ws uuid)
returns table (user_id uuid, name text, login_name text, mobile text, role text, active boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not admin_of_ws(p_ws) then raise exception 'Only an administrator of that workspace can do this' using errcode = '42501'; end if;
  return query select u.user_id, u.name, u.login_name, u.mobile, u.role, u.active
    from app_users u where u.workspace_id = p_ws order by coalesce(nullif(u.name, ''), u.login_name);
end $$;
revoke all on function admin_ws_logins(uuid) from public, anon;
grant execute on function admin_ws_logins(uuid) to authenticated;

-- one login: every OTHER workspace the caller administers, and the login's role there (null = no access); the caller
-- administers the login's own workspace
create or replace function admin_user_ws(p_user uuid)
returns table (workspace_id uuid, workspace text, role text, active boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare home uuid;
begin
  select workspace_id into home from app_users where user_id = p_user;
  if home is null then raise exception 'Login not found'; end if;
  if not admin_of_ws(home) then raise exception 'Only an administrator of this login''s workspace can do this' using errcode = '42501'; end if;
  return query select w.id, w.name, m.role, m.active
    from workspaces w left join workspace_members m on m.workspace_id = w.id and m.user_id = p_user
   where w.id <> home and w.active and admin_of_ws(w.id)   -- the service owner: every workspace
   order by w.name;
end $$;
revoke all on function admin_user_ws(uuid) from public, anon;
grant execute on function admin_user_ws(uuid) to authenticated;

-- give (p_role) or take away (p_role null) a login's access to workspace p_ws
create or replace function admin_set_access(p_user uuid, p_ws uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare u app_users; nm text;
begin
  select * into u from app_users where user_id = p_user;
  if u.user_id is null then raise exception 'Login not found'; end if;
  if p_user = auth.uid() then raise exception 'You cannot change your own access'; end if;
  if not admin_of_ws(p_ws) then raise exception 'Only an administrator of that workspace can do this' using errcode = '42501'; end if;
  if not admin_of_ws(u.workspace_id) then raise exception 'You can give access only to logins of a workspace you administer' using errcode = '42501'; end if;
  if p_ws = u.workspace_id then raise exception 'That is already this login''s own workspace'; end if;
  if not exists (select 1 from workspaces where id = p_ws and active) then raise exception 'Workspace not found'; end if;
  nm := coalesce(nullif(u.name, ''), u.login_name, u.mobile, 'Login');
  if p_role is null then
    delete from workspace_members where user_id = p_user and workspace_id = p_ws;
    if not found then return; end if;
    delete from user_companies uc using companies c where uc.user_id = p_user and c.id = uc.company_id and c.workspace_id = p_ws;
    update app_users set cur_ws = null where user_id = p_user and cur_ws = p_ws;
    perform act_put(p_ws, null, 'delete', 'Users', p_user::text, nm || ' taken out of this workspace', null);
    return;
  end if;
  if p_role not in ('admin', 'manager', 'agent', 'viewer') then raise exception 'Choose a role'; end if;
  insert into workspace_members (user_id, workspace_id, role, active, added_by)
  values (p_user, p_ws, p_role, true, auth.uid())
  on conflict (user_id, workspace_id) do update set role = excluded.role, active = true;
  if p_role = 'admin' then delete from user_companies uc using companies c where uc.user_id = p_user and c.id = uc.company_id and c.workspace_id = p_ws; end if;
  perform act_put(p_ws, null, 'add', 'Users', p_user::text, nm || ' can work in this workspace as ' || p_role || ' (sign-in from another workspace)', null);
end $$;
revoke all on function admin_set_access(uuid, uuid, text) from public, anon;
grant execute on function admin_set_access(uuid, uuid, text) to authenticated;
