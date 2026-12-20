-- CHANGE A LOGIN'S USER NAME / MOBILE (owner: "I want to change the user name which is existing in another workspace").
-- A user name (and a mobile number) signs in WITHOUT a workspace, so it is unique across ALL workspaces. Until now it could
-- only be chosen when the login was made. login_change(user, user name, mobile): the owner (any workspace) or the workspace
-- administrator (their own people) changes how a person signs in; the password stays. The auth sign-in itself does not
-- change (a login made in the app signs in through its hidden x...@login.invalid address, found by login_lookup), so a
-- database update is enough. When a name / mobile is already used, the OWNER is told by whom and in which workspace (so
-- they can change that one first); a workspace administrator only hears that it is taken (other workspaces stay private).
-- Recorded in workspace_access_log ('login', shown on Users > Access record) and, through the app_users trigger, the
-- Activity log.

-- who already uses a user name / mobile (other than p_except): for the owner "Name (workspace)", else null
create or replace function login_taken_by(p_login text, p_mobile text, p_except uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when coalesce(is_owner(), false)
              then coalesce(nullif(u.name, ''), u.login_name, u.mobile, 'a login') || ' in workspace "' || coalesce(w.name, '?') || '"' end
    from app_users u left join workspaces w on w.id = u.workspace_id
   where u.user_id is distinct from p_except
     and ((p_login is not null and lower(u.login_name) = p_login) or (p_mobile is not null and u.mobile = p_mobile))
   limit 1
$$;
revoke all on function login_taken_by(text, text, uuid) from public, anon, authenticated;

-- the checks shared by a new login and a change: returns {login_name, mobile} cleaned
create or replace function login_check_names(p_login text, p_mobile text, p_except uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l text := nullif(lower(trim(coalesce(p_login, ''))), ''); m text := null; who text;
begin
  if nullif(trim(coalesce(p_mobile, '')), '') is not null then
    m := norm_mobile(p_mobile);
    if m is null then raise exception 'The mobile number must have 10 digits'; end if;
  end if;
  if l is null and m is null then raise exception 'Give a user name or a mobile number (or both)'; end if;
  if l is not null and l !~ '^[a-z][a-z0-9._-]{2,29}$' then
    raise exception 'User name: 3 to 30 letters or digits (. _ - allowed), starting with a letter, no spaces';
  end if;
  if l is not null and exists (select 1 from app_users where lower(login_name) = l and user_id is distinct from p_except) then
    who := login_taken_by(l, null, p_except);
    raise exception 'The user name "%" is already taken%. Choose another%.', l,
      coalesce(' by ' || who, ' (it may be in another workspace)'),
      case when who is not null then ', or change that login''s user name first (Settings > Workspaces > Logins)' else '' end;
  end if;
  if m is not null and exists (select 1 from app_users where mobile = m and user_id is distinct from p_except) then
    who := login_taken_by(null, m, p_except);
    raise exception 'The mobile number % already has a login%.', m, coalesce(' (' || who || ')', '');
  end if;
  return jsonb_build_object('login_name', l, 'mobile', m);
end $$;
revoke all on function login_check_names(text, text, uuid) from public, anon, authenticated;

-- a new login: the same checks as before, now with the clearer "taken" message
create or replace function login_prepare(p_ws uuid, p_login text, p_mobile text, p_role text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c jsonb;
begin
  if p_ws is null then p_ws := current_ws(); end if;
  if not exists (select 1 from workspaces where id = p_ws) then raise exception 'Workspace not found'; end if;
  if not login_may_manage(p_ws) then
    raise exception 'Only the workspace administrator can make logins' using errcode = '42501';
  end if;
  if coalesce(p_role, '') not in ('admin','manager','agent','viewer') then raise exception 'Choose a role'; end if;
  c := login_check_names(p_login, p_mobile, null);
  return jsonb_build_object('workspace_id', p_ws, 'login_name', c->>'login_name', 'mobile', c->>'mobile');
end $$;
grant execute on function login_prepare(uuid, text, text, text) to authenticated;

-- change how a person signs in (user name and / or mobile); the password stays
create or replace function login_change(p_user uuid, p_login text, p_mobile text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w uuid; ol text; om text; c jsonb; nl text; nm text;
begin
  select workspace_id, login_name, mobile into w, ol, om from app_users where user_id = p_user;
  if w is null then raise exception 'Login not found'; end if;
  if not login_may_manage(w) then
    raise exception 'Only the workspace administrator can change how a person signs in' using errcode = '42501';
  end if;
  c := login_check_names(p_login, p_mobile, p_user);
  nl := c->>'login_name'; nm := c->>'mobile';
  if nl is not distinct from lower(ol) and nm is not distinct from om then return c; end if;
  update app_users set login_name = nl, mobile = nm where user_id = p_user;
  insert into workspace_access_log (workspace_id, user_id, email, kind, note, ended_at)
  values (w, auth.uid(), (select email from app_users where user_id = auth.uid()), 'login',
          'Sign-in changed: ' || coalesce(ol, om, '-') || ' → ' || concat_ws(' · ', nl, nm), now());
  return c;
end $$;
revoke all on function login_change(uuid, text, text) from public, anon;
grant execute on function login_change(uuid, text, text) to authenticated;
