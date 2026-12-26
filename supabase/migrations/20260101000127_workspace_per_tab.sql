-- THE WORKSPACE BELONGS TO THE BROWSER TAB (owner: "You do not have access to this company" on the Dashboard,
-- "Frequently it is coming.. even working on entries"). The chosen workspace was kept per LOGIN (app_users.cur_ws /
-- acting_ws), so the same login open in two tabs or on two devices in different workspaces moved every other tab too:
-- its next request ran in the other workspace and was refused. Now each tab sends the workspace it works in with every
-- request (header x-finyx-ws, app.js fetchAllRows); current_ws() uses it when this login may work there:
--   the home workspace, an active membership of an active workspace, or the owner's setting-up visit (ws_acting_ok).
-- Without the header, or with one the login may not use, the old rule decides (cur_ws, the last workspace chosen), so a
-- new tab still opens where the person last worked. current_role_name() follows current_ws(), so roles are unchanged.
create or replace function current_ws() returns uuid
language sql stable security definer set search_path = public as $$
  with h as (select case when x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then x::uuid end as ws
               from (select nullif(current_setting('request.headers', true), '')::json ->> 'x-finyx-ws' as x) r)
  select case when h.ws is not null and h.ws = u.acting_ws and ws_acting_ok(u) then u.acting_ws
              when h.ws is not null and h.ws = u.workspace_id and u.active then u.workspace_id
              when h.ws is not null and u.active
                   and exists (select 1 from workspace_members m join workspaces w on w.id = m.workspace_id
                                where m.user_id = u.user_id and m.workspace_id = h.ws and m.active and w.active)
              then h.ws
              when ws_acting_ok(u) then u.acting_ws
              when u.cur_ws is not null and u.cur_ws <> u.workspace_id and u.active
                   and exists (select 1 from workspace_members m join workspaces w on w.id = m.workspace_id
                                where m.user_id = u.user_id and m.workspace_id = u.cur_ws and m.active and w.active)
              then u.cur_ws
              else u.workspace_id end
    from app_users u left join h on true where u.user_id = auth.uid()
$$;
grant execute on function current_ws() to authenticated;
