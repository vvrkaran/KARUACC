-- COMPANY TICKS IN THE ⇄ WORKSPACES LIST (owner, 30/12/2026: "I have created agent user. But how to grant access to company
-- in other workspaces ?" -> "Build Workspace ticks"): an administrator of another workspace gives a login of his own
-- workspace that workspace's companies without switching to it. TWO NEW FUNCTIONS ONLY: no table, column, row or setting is
-- changed; company access is changed only when the administrator saves the ticks (as Settings > Users > Companies there).

-- the companies of workspace p_ws, each with "ticked" = the login may work in it
create or replace function admin_ws_user_companies(p_user uuid, p_ws uuid)
returns table (id uuid, name text, code text, company_type text, parent_id uuid, order_no integer, ticked boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare home uuid;
begin
  select workspace_id into home from app_users where user_id = p_user;
  if home is null then raise exception 'Login not found'; end if;
  if not admin_of_ws(home) or not admin_of_ws(p_ws) then raise exception 'Only an administrator of both workspaces can do this' using errcode = '42501'; end if;
  return query select c.id, c.name::text, c.code::text, c.company_type::text, c.parent_id, c.order_no::integer,
                      exists (select 1 from user_companies uc where uc.user_id = p_user and uc.company_id = c.id)
    from companies c where c.workspace_id = p_ws and c.active
   order by c.order_no, c.name;
end $$;
revoke all on function admin_ws_user_companies(uuid, uuid) from public, anon;
grant execute on function admin_ws_user_companies(uuid, uuid) to authenticated;

-- save the ticks: the login works in exactly these companies of workspace p_ws (the login must be in it, not as admin)
create or replace function admin_set_ws_user_companies(p_user uuid, p_ws uuid, p_companies uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare home uuid; nm text; n integer;
begin
  select workspace_id, coalesce(nullif(name, ''), login_name, mobile, 'Login') into home, nm from app_users where user_id = p_user;
  if home is null then raise exception 'Login not found'; end if;
  if not admin_of_ws(home) or not admin_of_ws(p_ws) then raise exception 'Only an administrator of both workspaces can do this' using errcode = '42501'; end if;
  if not ws_has_user(p_ws, p_user) then raise exception 'Give the login a role in that workspace first'; end if;
  if exists (select 1 from workspace_members where user_id = p_user and workspace_id = p_ws and role = 'admin') then
    raise exception 'An admin works in every company of the workspace'; end if;
  delete from user_companies uc using companies c where uc.user_id = p_user and c.id = uc.company_id and c.workspace_id = p_ws;
  insert into user_companies (user_id, company_id)
    select p_user, c.id from companies c where c.id = any(coalesce(p_companies, '{}'::uuid[])) and c.workspace_id = p_ws;
  get diagnostics n = row_count;
  perform act_put(p_ws, null, 'change', 'Users', p_user::text, nm || ': ' || n || case when n = 1 then ' company' else ' companies' end || ' in this workspace (set from another workspace)',
                  jsonb_build_object('companies', n));
  return n;
end $$;
revoke all on function admin_set_ws_user_companies(uuid, uuid, uuid[]) from public, anon;
grant execute on function admin_set_ws_user_companies(uuid, uuid, uuid[]) to authenticated;
notify pgrst, 'reload schema';
