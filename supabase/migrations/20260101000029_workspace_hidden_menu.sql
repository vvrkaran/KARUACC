-- Hidden menu items per workspace. Only the owner of the service sets or resets them
-- (Settings > Workspaces > Hide menu items). Everyone in that workspace stops seeing those items.
-- Safe to re-run.

alter table workspaces add column if not exists hidden_pages text[] not null default '{}';

-- my_workspace() now also gives the hidden menu items of the current workspace
create or replace function my_workspace() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', w.id, 'name', w.name, 'active', w.active, 'home', u.workspace_id,
                            'acting', w.id <> u.workspace_id, 'owner', is_owner(),
                            'hidden', to_jsonb(w.hidden_pages))
    from app_users u join workspaces w on w.id = current_ws() where u.user_id = auth.uid()
$$;
grant execute on function my_workspace() to authenticated;

-- the owner's list gains hidden_pages (the return type changes, so drop first)
drop function if exists owner_workspaces();
create function owner_workspaces()
returns table (id uuid, name text, active boolean, handed_over_at timestamptz, created_at timestamptz, is_home boolean,
               companies integer, users integer, entries bigint, last_entry date, hidden_pages text[])
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare home uuid;
begin
  perform assert_owner();
  select workspace_id into home from app_users where user_id = auth.uid();
  return query
  select w.id, w.name, w.active, w.handed_over_at, w.created_at, w.id = home,
         (select count(*)::int from companies c where c.workspace_id = w.id),
         (select count(*)::int from app_users u where u.workspace_id = w.id),
         (select count(*) from postings p join companies c on c.id = p.company_id where c.workspace_id = w.id),
         (select max(p.post_date) from postings p join companies c on c.id = p.company_id where c.workspace_id = w.id),
         w.hidden_pages
    from workspaces w
   order by (w.id = home) desc, lower(w.name);
end $$;
grant execute on function owner_workspaces() to authenticated;

-- set (or reset with an empty list) the hidden menu items of a workspace; owner only
create or replace function owner_set_hidden_pages(p_ws uuid, p_pages text[]) returns void
language plpgsql security definer set search_path = public as $$
declare clean text[];
begin
  perform assert_owner();
  if not exists (select 1 from workspaces where id = p_ws) then
    raise exception 'Workspace not found';
  end if;
  -- the Workspaces screen itself can never be hidden
  select coalesce(array_agg(distinct x order by x), '{}') into clean
    from unnest(coalesce(p_pages, '{}')) x
   where x is not null and x <> '' and x <> 'workspaces';
  update workspaces set hidden_pages = clean where id = p_ws;
end $$;
grant execute on function owner_set_hidden_pages(uuid, text[]) to authenticated;
