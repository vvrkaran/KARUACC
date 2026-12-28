-- 📄 LOAN BUTTON LOOK (owner, 28/12/2026: "give me choices of this icon in settings (developer settings)"): the owner's
-- layout (platform_settings.ui_layout, one for all workspaces) also keeps `licon` (which icon) and `lword` (with the word
-- "Loan" or the icon only). Otherwise the same as migration 148.
-- LIVE DATA: replaces the owner's save function; the saved layout is not changed until the owner saves again (and then
-- keeps everything it kept before, plus these two keys).

create or replace function owner_set_ui_layout(p_layout jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  menu jsonb := '{}'::jsonb; ord jsonb := '[]'::jsonb; dash jsonb := '[]'::jsonb; rail jsonb := '{}'::jsonb; pick jsonb := '{}'::jsonb; clean jsonb; k text; v jsonb; n int := 0;
  lst jsonb; licon text; lword text;
  idre constant text := '^[a-z_]{1,40}$';
  -- 148: '|' / '|:Heading' = a new column (with its heading); 'v:' items (Bank Voucher) kept too
  itre constant text := '^(-|-:[^<>\"\\]{0,30}|\|(:[^<>\"\\]{0,30})?|[prlav]:[a-z_]{1,40})$';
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
      if k in ('master', 'trans', 'racc', 'rloan', 'rext', 'set', 'extra') and jsonb_typeof(v) = 'array' then
        select coalesce(jsonb_agg(to_jsonb(x) order by i), '[]'::jsonb) into lst from (
          select x, i from jsonb_array_elements(v) with ordinality t(e, i), lateral (select e #>> '{}' as x) y
           where jsonb_typeof(e) = 'string' and x ~ itre order by i limit 80) s;
        rail := rail || jsonb_build_object(k, lst);
      end if;
    end loop;
  end if;
  -- the search boxes' columns: { kind: [column id, ...] }, kinds and ids checked by shape (the app knows the columns)
  if jsonb_typeof(p_layout->'pick') = 'object' then
    for k, v in select * from jsonb_each(p_layout->'pick') loop
      if k in ('cust', 'loan', 'acct', 'coll') and jsonb_typeof(v) = 'array' then
        select coalesce(jsonb_agg(to_jsonb(x) order by i), '[]'::jsonb) into lst from (
          select x, min(i) i from jsonb_array_elements(v) with ordinality t(e, i), lateral (select e #>> '{}' as x) y
           where jsonb_typeof(e) = 'string' and x ~ '^[a-z_]{1,20}$' group by x order by min(i) limit 20) s;
        if jsonb_array_length(lst) > 0 then pick := pick || jsonb_build_object(k, lst); end if;
      end if;
    end loop;
  end if;
  -- 175: the 📄 Loan button's look (Developer settings): licon = the icon, lword = with the word "Loan" or the icon only
  if (p_layout->>'licon') in ('doc', 'clip', 'folder', 'find', 'eye', 'info', 'open', 'ledger', 'receipt', 'card') then licon := p_layout->>'licon'; end if;
  if (p_layout->>'lword') in ('y', 'n') then lword := p_layout->>'lword'; end if;
  clean := '{}'::jsonb;
  if menu <> '{}'::jsonb then clean := clean || jsonb_build_object('menu', menu); end if;
  if ord <> '[]'::jsonb then clean := clean || jsonb_build_object('order', ord); end if;
  if p_layout ? 'dash' then clean := clean || jsonb_build_object('dash', dash); end if;
  if rail <> '{}'::jsonb then clean := clean || jsonb_build_object('rail', rail); end if;
  if pick <> '{}'::jsonb then clean := clean || jsonb_build_object('pick', pick); end if;
  if licon is not null then clean := clean || jsonb_build_object('licon', licon); end if;
  if lword is not null then clean := clean || jsonb_build_object('lword', lword); end if;
  insert into platform_settings (id, ui_layout, updated_at, updated_by) values (true, clean, now(), auth.uid())
    on conflict (id) do update set ui_layout = excluded.ui_layout, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return ui_layout();
end $$;

revoke all on function owner_set_ui_layout(jsonb) from public, anon;
grant execute on function owner_set_ui_layout(jsonb) to authenticated;
