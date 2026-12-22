-- 095: MENU RAIL ARRANGEMENT (owner: "I need sub divisions like a line in each pop up menu and give me option to arrange on
-- my own"): the Menu & Dashboard layout (one for every workspace, owner only) also keeps
--   rail : { "<group>": [ "<item key>" | "-", ... ] }   the items of each pop-up list of the laptop menu rail, in order,
--          "-" = a dividing line; group = master / trans / racc / rloan / set / extra; item key p:<page> / r:<report> /
--          l:<loan report tab> / a:<action>
-- Everything else as in migration 045. Safe to re-run.
create or replace function owner_set_ui_layout(p_layout jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  menu jsonb := '{}'::jsonb; ord jsonb := '[]'::jsonb; dash jsonb := '[]'::jsonb; rail jsonb := '{}'::jsonb; clean jsonb; k text; v jsonb; n int := 0;
  lst jsonb;
  idre constant text := '^[a-z_]{1,40}$';
  itre constant text := '^(-|[prla]:[a-z_]{1,40})$';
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
  if jsonb_typeof(p_layout->'rail') = 'object' then
    for k, v in select * from jsonb_each(p_layout->'rail') loop
      if k in ('master', 'trans', 'racc', 'rloan', 'set', 'extra') and jsonb_typeof(v) = 'array' then
        select coalesce(jsonb_agg(to_jsonb(x) order by i), '[]'::jsonb) into lst from (
          select x, i from jsonb_array_elements(v) with ordinality t(e, i), lateral (select e #>> '{}' as x) y
           where jsonb_typeof(e) = 'string' and x ~ itre order by i limit 80) s;
        rail := rail || jsonb_build_object(k, lst);
      end if;
    end loop;
  end if;
  clean := '{}'::jsonb;
  if menu <> '{}'::jsonb then clean := clean || jsonb_build_object('menu', menu); end if;
  if ord <> '[]'::jsonb then clean := clean || jsonb_build_object('order', ord); end if;
  if p_layout ? 'dash' then clean := clean || jsonb_build_object('dash', dash); end if;
  if rail <> '{}'::jsonb then clean := clean || jsonb_build_object('rail', rail); end if;
  insert into platform_settings (id, ui_layout, updated_at, updated_by) values (true, clean, now(), auth.uid())
    on conflict (id) do update set ui_layout = excluded.ui_layout, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return ui_layout();
end $$;
revoke all on function owner_set_ui_layout(jsonb) from public, anon;
grant execute on function owner_set_ui_layout(jsonb) to authenticated;
