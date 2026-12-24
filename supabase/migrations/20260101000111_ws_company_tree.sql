-- ONE COMPANY LIST OVER ALL MY WORKSPACES (owner: "Workspace indent Company name indent Branches; seamless workspace
-- switching, like the user is selecting one company"): the Select company screen lists, for a login that works in
-- several workspaces (shown as "Package"), each workspace with the companies the person may open THERE (the role there:
-- an administrator all active companies of that workspace, anyone else the companies given to them), so a company of
-- another workspace can be picked directly; the app then switches the workspace (switch_workspace) and opens it.
-- Read only: names, codes, types and the branch link; nothing of the books. The same rule as my_company_ids(), per workspace.
create or replace function my_ws_companies()
returns table(ws_id uuid, ws_name text, role text, home boolean, current boolean,
              id uuid, code text, name text, company_type text, parent_id uuid, order_no integer)
language sql stable security definer set search_path = public as $$
  with w as (
    select (x->>'id')::uuid wid, x->>'name' wname, x->>'role' wrole, coalesce((x->>'home')::boolean, false) whome,
           coalesce((x->>'current')::boolean, false) wcur
      from jsonb_array_elements(my_workspaces()) x)
  select w.wid, w.wname, w.wrole, w.whome, w.wcur, c.id, c.code, c.name, c.company_type, c.parent_id, c.order_no
    from w join companies c on c.workspace_id = w.wid and c.active
   where w.wrole = 'admin'
      or exists (select 1 from user_companies uc where uc.user_id = auth.uid() and uc.company_id = c.id)
   order by w.whome desc, w.wname, c.order_no, c.name
$$;
revoke all on function my_ws_companies() from public, anon;
grant execute on function my_ws_companies() to authenticated;
