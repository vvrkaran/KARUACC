-- =====================================================================
-- 030: logins by USER NAME or MOBILE NUMBER + password (no email needed).
--   * The owner (any workspace) or a workspace's administrator (their own workspace) makes the logins and
--     resets forgotten passwords. The work that needs the secret key (creating a login, setting a password)
--     runs in the Supabase Edge Function "manage-login"; the checks are here.
--   * Behind each login is an internal address x<32 random letters>@login.invalid that nobody sees and no mail goes to.
--   * A new login, and a reset password, must be changed at the first sign-in.
--   * Making a login and resetting a password are written in workspace_access_log, which the
--     workspace's administrator can read.
-- Safe to re-run.
-- =====================================================================

alter table app_users add column if not exists login_name text;
alter table app_users add column if not exists mobile text;
alter table app_users add column if not exists must_change_pw boolean not null default false;
create unique index if not exists app_users_login_uq on app_users (lower(login_name)) where login_name is not null;
create unique index if not exists app_users_mobile_uq on app_users (mobile) where mobile is not null;

-- people may change only name, role and active through the table (login name, mobile, email, workspace,
-- the password flag go through the functions below)
revoke update on app_users from authenticated;
grant update (name, role, active) on app_users to authenticated;

-- the access log also records logins made and passwords reset
alter table workspace_access_log add column if not exists note text;
alter table workspace_access_log drop constraint if exists workspace_access_log_kind_check;
alter table workspace_access_log add constraint workspace_access_log_kind_check
  check (kind in ('setup','support','login','password'));

-- 10-digit Indian mobile from what was typed (+91 98xxx, 098xxx, 98xxx xxxxx ...); null if it is not one
create or replace function norm_mobile(p text) returns text language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if length(d) = 12 and left(d, 2) = '91' then d := right(d, 10); end if;
  if length(d) = 11 and left(d, 1) = '0' then d := right(d, 10); end if;
  if d ~ '^[6-9][0-9]{9}$' then return d; end if;
  return null;
end $$;

-- sign-in: user name, mobile or email -> the address Supabase signs in with.
-- An unknown name gives a made-up address, so the sign-in fails the same way as a wrong password.
create or replace function login_lookup(p_login text) returns text
language plpgsql stable security definer set search_path = public as $$
declare t text := lower(trim(coalesce(p_login, ''))); m text; e text;
begin
  if t = '' then return null; end if;
  if position('@' in t) > 0 then return t; end if;
  m := norm_mobile(t);
  if m is not null then
    select a.email into e from app_users u join auth.users a on a.id = u.user_id where u.mobile = m;
  else
    select a.email into e from app_users u join auth.users a on a.id = u.user_id where lower(u.login_name) = t;
  end if;
  -- the made-up address looks like a real one (x + 32 letters); the salt keeps it from being worked out
  return coalesce(e, 'x' || md5(t || coalesce((select min(user_id::text) from platform_owners), '')) || '@login.invalid');
end $$;
grant execute on function login_lookup(text) to anon, authenticated;

-- may the person signed in manage logins of this workspace? (owner: any; admin: their own workspace)
create or replace function login_may_manage(p_ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(is_owner(), false) or coalesce(p_ws = current_ws() and current_role_name() = 'admin', false)
$$;

-- before a login is made (called by the Edge Function with the caller's own sign-in): the checks
create or replace function login_prepare(p_ws uuid, p_login text, p_mobile text, p_role text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l text := nullif(lower(trim(coalesce(p_login, ''))), ''); m text := null;
begin
  if p_ws is null then p_ws := current_ws(); end if;
  if not exists (select 1 from workspaces where id = p_ws) then raise exception 'Workspace not found'; end if;
  if not login_may_manage(p_ws) then
    raise exception 'Only the workspace administrator can make logins' using errcode = '42501';
  end if;
  if coalesce(p_role, '') not in ('admin','manager','agent','viewer') then raise exception 'Choose a role'; end if;
  if nullif(trim(coalesce(p_mobile, '')), '') is not null then
    m := norm_mobile(p_mobile);
    if m is null then raise exception 'The mobile number must have 10 digits'; end if;
  end if;
  if l is null and m is null then raise exception 'Give a user name or a mobile number (or both)'; end if;
  if l is not null and l !~ '^[a-z][a-z0-9._-]{2,29}$' then
    raise exception 'User name: 3 to 30 letters or digits (. _ - allowed), starting with a letter, no spaces';
  end if;
  if l is not null and exists (select 1 from app_users where lower(login_name) = l) then
    raise exception 'The user name "%" is already taken. Choose another.', l;
  end if;
  if m is not null and exists (select 1 from app_users where mobile = m) then
    raise exception 'The mobile number % already has a login.', m;
  end if;
  return jsonb_build_object('workspace_id', p_ws, 'login_name', l, 'mobile', m);
end $$;
grant execute on function login_prepare(uuid, text, text, text) to authenticated;

-- before a password is reset (Edge Function, caller's own sign-in): may the caller do it?
create or replace function login_prepare_reset(p_user uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare w uuid;
begin
  select workspace_id into w from app_users where user_id = p_user;
  if w is null then raise exception 'Login not found'; end if;
  if not login_may_manage(w) then
    raise exception 'Only the workspace administrator can reset passwords' using errcode = '42501';
  end if;
  return w;
end $$;
grant execute on function login_prepare_reset(uuid) to authenticated;

-- after the Edge Function made the sign-in: fill in the person (secret key only)
create or replace function login_setup(p_user uuid, p_ws uuid, p_role text, p_name text, p_login text, p_mobile text, p_by uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update app_users set workspace_id = p_ws, role = p_role, active = true, must_change_pw = true,
         name = coalesce(nullif(trim(p_name), ''), p_login, p_mobile), login_name = p_login, mobile = p_mobile, acting_ws = null
   where user_id = p_user;
  if not found then raise exception 'The new login was not recorded'; end if;
  insert into workspace_access_log (workspace_id, user_id, email, kind, note, ended_at)
  select p_ws, p_by, (select email from app_users where user_id = p_by), 'login',
         'Login made: ' || coalesce(p_login, p_mobile) || ' (' || p_role || ')', now();
end $$;
revoke execute on function login_setup(uuid, uuid, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function login_setup(uuid, uuid, text, text, text, text, uuid) to service_role;

-- after the Edge Function set a new password (secret key only)
create or replace function login_reset_done(p_user uuid, p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update app_users set must_change_pw = true where user_id = p_user;
  insert into workspace_access_log (workspace_id, user_id, email, kind, note, ended_at)
  select u.workspace_id, p_by, (select email from app_users where user_id = p_by), 'password',
         'Password reset: ' || coalesce(u.login_name, u.mobile, u.email), now()
    from app_users u where u.user_id = p_user;
end $$;
revoke execute on function login_reset_done(uuid, uuid) from public, anon, authenticated;
grant execute on function login_reset_done(uuid, uuid) to service_role;

-- the person changed their own password at the first sign-in
create or replace function password_changed() returns void
language sql security definer set search_path = public as $$
  update app_users set must_change_pw = false where user_id = auth.uid()
$$;
grant execute on function password_changed() to authenticated;

-- the owner: the logins of one workspace (also after hand-over, to reset a forgotten password)
create or replace function owner_logins(p_ws uuid)
returns table (user_id uuid, name text, login_name text, mobile text, email text, role text, active boolean, must_change_pw boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform assert_owner();
  return query select u.user_id, u.name, u.login_name, u.mobile, u.email, u.role, u.active, u.must_change_pw
    from app_users u where u.workspace_id = p_ws order by u.created_at;
end $$;
grant execute on function owner_logins(uuid) to authenticated;

-- a customer login is made by the owner / admin, never by signing up: a sign-up stays inactive in the
-- first workspace (as before) unless it carries a workspace in app_metadata (set only with the secret key)
