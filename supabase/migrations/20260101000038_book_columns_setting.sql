-- Cash / Bank book columns (Settings > Cash / Bank book > Columns, key 'bookcols'): "dos" = like the old DOS book
-- (Type Pymts / Rcpts, the Payments column first, then Receipts; the default) or "dc" = Dr (receipts) first, then Cr.
-- Only adds the key to the settings the administrator may save.
create or replace function set_app_settings(p_settings jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  allowed text[] := array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols'];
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
