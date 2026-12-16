-- App settings (the Settings screen behind the gear button: Dr / Cr words, books, dashboard, ledger and statements)
-- are kept per WORKSPACE, so every user and device of a workspace sees the same. Text size, colours and full screen
-- (the Aa box) stay per device. Only the workspace administrator changes them.
alter table workspaces add column if not exists app_settings jsonb not null default '{}'::jsonb;

create or replace function my_workspace() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', w.id, 'name', w.name, 'active', w.active, 'home', u.workspace_id,
                            'acting', w.id <> u.workspace_id, 'owner', is_owner(),
                            'hidden', to_jsonb(w.hidden_pages), 'mediator_post', w.mediator_post,
                            'settings', coalesce(w.app_settings, '{}'::jsonb))
    from app_users u join workspaces w on w.id = current_ws() where u.user_id = auth.uid()
$$;
grant execute on function my_workspace() to authenticated;

-- merge the given settings into the workspace's (only known keys, short text values); returns all of them
create or replace function set_app_settings(p_settings jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  allowed text[] := array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg'];
  clean jsonb := '{}'::jsonb; k text; v jsonb; res jsonb;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can change the app settings' using errcode = '42501'; end if;
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then raise exception 'Settings must be an object'; end if;
  for k, v in select * from jsonb_each(p_settings) loop
    if k = any(allowed) and jsonb_typeof(v) = 'string' and length(v #>> '{}') <= 200 then clean := clean || jsonb_build_object(k, v); end if;
  end loop;
  update workspaces set app_settings = coalesce(app_settings, '{}'::jsonb) || clean where id = current_ws()
    returning app_settings into res;
  return coalesce(res, '{}'::jsonb);
end $$;
revoke execute on function set_app_settings(jsonb) from public;
grant execute on function set_app_settings(jsonb) to authenticated;
