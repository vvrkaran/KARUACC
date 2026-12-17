-- 1) New App setting 'dashstmts' (show / hide): the Dashboard's Statements tab (Balance Sheet, Working Capital,
--    Profit & Loss) can be hidden for a workspace; the Dashboard then shows only the Calendar.
-- 2) The owner (Settings > Workspaces > App settings) may read and change the App settings of ANY workspace,
--    also after it is handed over (like Hide menu items and Logins).
-- The list of known keys lives in ONE place, app_setting_keys().

create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts']
$$;

-- only known keys, string values of at most 200 characters
create or replace function clean_app_settings(p_settings jsonb) returns jsonb
language plpgsql immutable as $$
declare clean jsonb := '{}'::jsonb; k text; v jsonb;
begin
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then raise exception 'Settings must be an object'; end if;
  for k, v in select * from jsonb_each(p_settings) loop
    if k = any(app_setting_keys()) and jsonb_typeof(v) = 'string' and length(v #>> '{}') <= 200 then clean := clean || jsonb_build_object(k, v); end if;
  end loop;
  return clean;
end $$;

create or replace function set_app_settings(p_settings jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare res jsonb; clean jsonb;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can change the app settings' using errcode = '42501'; end if;
  clean := clean_app_settings(p_settings);
  update workspaces set app_settings = coalesce(app_settings, '{}'::jsonb) || clean where id = current_ws()
    returning app_settings into res;
  return coalesce(res, '{}'::jsonb);
end $$;
revoke execute on function set_app_settings(jsonb) from public;
grant execute on function set_app_settings(jsonb) to authenticated;

-- the owner: read / change any workspace's settings
create or replace function owner_app_settings(p_ws uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  perform assert_owner();
  select coalesce(app_settings, '{}'::jsonb) into res from workspaces where id = p_ws;
  if not found then raise exception 'Workspace not found'; end if;
  return res;
end $$;
revoke execute on function owner_app_settings(uuid) from public;
grant execute on function owner_app_settings(uuid) to authenticated;

create or replace function owner_set_app_settings(p_ws uuid, p_settings jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare res jsonb; clean jsonb;
begin
  perform assert_owner();
  clean := clean_app_settings(p_settings);
  update workspaces set app_settings = coalesce(app_settings, '{}'::jsonb) || clean where id = p_ws
    returning app_settings into res;
  if not found then raise exception 'Workspace not found'; end if;
  return res;
end $$;
revoke execute on function owner_set_app_settings(uuid, jsonb) from public;
grant execute on function owner_set_app_settings(uuid, jsonb) to authenticated;
