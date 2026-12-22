-- 090: SPEED (owner: "Recent entries -> Open loan -> taking a long time"): the access rules on companies' data called
-- can_access_company(company_id) / has_role(...) FOR EVERY ROW, and each call works out the workspace and role again
-- (current_ws(), current_role_name(); a little more since migration 088). Reading 1,600 customers took 1.7 s per 1,000 rows.
-- Now the person's companies are worked out ONCE per request: `my_company_ids()` (the same rule as can_access_company:
-- a role in the current workspace, and admin = all its companies, else the companies given to them) and every policy
-- reads `company_id = any ((select my_company_ids())::uuid[])`; has_role(...) in a policy becomes `(select has_role(...))`, which
-- Postgres also works out once. Who may see / change what is EXACTLY THE SAME. Safe to re-run (only policies still
-- holding the old calls are changed).
create or replace function my_company_ids() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(c.id), '{}')
    from companies c
   where c.workspace_id = current_ws()
     and has_role(array['admin','manager','agent','viewer'])
     and (current_role_name() = 'admin'
          or exists (select 1 from user_companies uc where uc.user_id = auth.uid() and uc.company_id = c.id))
$$;
revoke all on function my_company_ids() from public, anon;
grant execute on function my_company_ids() to authenticated;

do $$
declare p record; q text; w text; changed boolean;
  -- can_access_company(<column>) -> (<column> = any ((select my_company_ids())::uuid[]))
  -- has_role(ARRAY[...]) -> (select has_role(ARRAY[...])) (a policy already changed is left as it is)
begin
  for p in
    select n.nspname, c.relname, pol.polname, pg_get_expr(pol.polqual, pol.polrelid) as qual, pg_get_expr(pol.polwithcheck, pol.polrelid) as chk
      from pg_policy pol join pg_class c on c.oid = pol.polrelid join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and (coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') ~ '(^|[^.a-z_])(can_access_company|has_role)\('
            or coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') ~ '(^|[^.a-z_])(can_access_company|has_role)\(')
  loop
    q := p.qual; w := p.chk;
    if q is not null then
      q := regexp_replace(q, 'can_access_company\(([a-z_.]+)\)', '(\1 = any ((select my_company_ids())::uuid[]))', 'g');
      if q !~* 'select has_role' then q := regexp_replace(q, 'has_role\((ARRAY\[[^]]*\])\)', '(select has_role(\1))', 'g'); end if;
    end if;
    if w is not null then
      w := regexp_replace(w, 'can_access_company\(([a-z_.]+)\)', '(\1 = any ((select my_company_ids())::uuid[]))', 'g');
      if w !~* 'select has_role' then w := regexp_replace(w, 'has_role\((ARRAY\[[^]]*\])\)', '(select has_role(\1))', 'g'); end if;
    end if;
    changed := q is distinct from p.qual or w is distinct from p.chk;
    if changed then
      execute format('alter policy %I on %I.%I', p.polname, p.nspname, p.relname)
        || case when q is not null then ' using (' || q || ')' else '' end
        || case when w is not null then ' with check (' || w || ')' else '' end;
    end if;
  end loop;
end $$;
