-- MENU & DASHBOARD LAYOUT (owner only, the SAME for every workspace; not a workspace setting).
-- The owner chooses, on Settings > Menu & Dashboard:
--   menu  : { "<page id>": "work" | "masters" | "settings" | "dev" }   which menu group a screen is under
--           ("dev" = Under Dev: only the owner sees those screens, in every workspace)
--   order : [ "<page id>", ... ]                                        the order of the screens in the menu
--   dash  : [ "cal" | "<page id>", ... ]                                the Dashboard tabs, in order (the first opens)
-- Missing keys = the app's standard layout. The per-workspace "Hide menu items" (migration 029) still applies on top.
create table if not exists platform_settings (
  id boolean primary key default true check (id),             -- one row only
  ui_layout jsonb not null default '{}'::jsonb,
  updated_at timestamptz,
  updated_by uuid
);
alter table platform_settings enable row level security;      -- no policies: read / written only through the functions below
revoke all on platform_settings from anon, authenticated;

-- everyone signed in reads it (the app needs it to draw the menu); saved_at tells the owner when it last changed
create or replace function ui_layout() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select ui_layout || jsonb_build_object('saved_at', updated_at) from platform_settings where id), '{}'::jsonb)
$$;
revoke all on function ui_layout() from public, anon;
grant execute on function ui_layout() to authenticated;

-- the owner saves it (the whole layout each time; '{}' = back to the standard layout). Unknown keys, bad page ids and
-- bad group names are dropped; returns what was stored.
create or replace function owner_set_ui_layout(p_layout jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  menu jsonb := '{}'::jsonb; ord jsonb := '[]'::jsonb; dash jsonb := '[]'::jsonb; clean jsonb; k text; v jsonb; n int := 0;
  idre constant text := '^[a-z_]{1,40}$';
begin
  if not is_owner() then raise exception 'Only the owner can change the menu and Dashboard layout' using errcode = '42501'; end if;
  if p_layout is null or jsonb_typeof(p_layout) <> 'object' then raise exception 'The layout must be an object'; end if;
  if jsonb_typeof(p_layout->'menu') = 'object' then
    for k, v in select * from jsonb_each(p_layout->'menu') loop
      n := n + 1; exit when n > 100;
      if k ~ idre and jsonb_typeof(v) = 'string' and (v #>> '{}') in ('work', 'masters', 'settings', 'dev') then
        menu := menu || jsonb_build_object(k, v); end if;
    end loop;
  end if;
  if jsonb_typeof(p_layout->'order') = 'array' then
    select coalesce(jsonb_agg(x order by i), '[]'::jsonb) into ord from (
      select x, min(i) i from jsonb_array_elements_text(p_layout->'order') with ordinality t(x, i)
       where x ~ idre group by x order by min(i) limit 100) s;
  end if;
  if jsonb_typeof(p_layout->'dash') = 'array' then
    select coalesce(jsonb_agg(x order by i), '[]'::jsonb) into dash from (
      select x, min(i) i from jsonb_array_elements_text(p_layout->'dash') with ordinality t(x, i)
       where x ~ idre group by x order by min(i) limit 10) s;
  end if;
  clean := '{}'::jsonb;
  if menu <> '{}'::jsonb then clean := clean || jsonb_build_object('menu', menu); end if;
  if ord <> '[]'::jsonb then clean := clean || jsonb_build_object('order', ord); end if;
  if p_layout ? 'dash' then clean := clean || jsonb_build_object('dash', dash); end if;
  insert into platform_settings (id, ui_layout, updated_at, updated_by) values (true, clean, now(), auth.uid())
    on conflict (id) do update set ui_layout = excluded.ui_layout, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return ui_layout();
end $$;
revoke all on function owner_set_ui_layout(jsonb) from public, anon;
grant execute on function owner_set_ui_layout(jsonb) to authenticated;
