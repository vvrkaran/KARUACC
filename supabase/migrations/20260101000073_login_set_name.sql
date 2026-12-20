-- CHANGE A PERSON'S NAME (owner: "Actual descriptive name is wrong. I want to change the name text only (not the user name)").
-- app_users.name is what the screens show (Users, Activity log, Access record ...). The workspace administrator could change
-- it only in their own workspace and had no box for it; the owner could not at all in another workspace.
-- login_set_name(user, name): the owner (any workspace) or the workspace administrator (their own people); 1 to 60
-- characters; sign-in (user name / mobile / password) does not change. Recorded in workspace_access_log ('login',
-- "Name changed: old → new") and, through the app_users trigger, the Activity log.
create or replace function login_set_name(p_user uuid, p_name text) returns text
language plpgsql security definer set search_path = public as $$
declare w uuid; o text; n text := nullif(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'), '');
begin
  select workspace_id, name into w, o from app_users where user_id = p_user;
  if w is null then raise exception 'Login not found'; end if;
  if not login_may_manage(w) then
    raise exception 'Only the workspace administrator can change a person''s name' using errcode = '42501';
  end if;
  if n is null then raise exception 'Type the name'; end if;
  if length(n) > 60 then raise exception 'The name can have at most 60 characters'; end if;
  if n is not distinct from o then return n; end if;
  update app_users set name = n where user_id = p_user;
  insert into workspace_access_log (workspace_id, user_id, email, kind, note, ended_at)
  values (w, auth.uid(), (select email from app_users where user_id = auth.uid()), 'login',
          'Name changed: ' || coalesce(o, '-') || ' → ' || n, now());
  return n;
end $$;
revoke all on function login_set_name(uuid, text) from public, anon;
grant execute on function login_set_name(uuid, text) to authenticated;
