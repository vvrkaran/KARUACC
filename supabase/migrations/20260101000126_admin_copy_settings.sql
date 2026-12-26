-- COPY SETTINGS FOR AN ADMINISTRATOR (owner: "Keep a button to copy settings from workspaces for admin"): the Settings
-- screen's "Copy settings from…" (owner only until now) also shows for an ADMINISTRATOR; the list = the OTHER workspaces
-- where this login is an administrator too (its home workspace with role admin, or an active admin membership), each
-- with its stored App settings. Read only: the copied choices go into the draft and are saved by Apply (set_app_settings,
-- admin of the current workspace), as before.
create or replace function my_admin_ws_settings()
returns table (id uuid, name text, settings jsonb)
language sql stable security definer set search_path = public as $$
  select w.id, w.name, coalesce(w.app_settings, '{}'::jsonb)
    from jsonb_array_elements(my_workspaces()) x join workspaces w on w.id = (x->>'id')::uuid
   where x->>'role' = 'admin' and w.active and w.id is distinct from current_ws()
   order by w.name
$$;
revoke all on function my_admin_ws_settings() from public, anon;
grant execute on function my_admin_ws_settings() to authenticated;
