-- ACTIVITY LOG: DOWNLOAD AND CLEAR OLD RECORDS (owner: "to save space, we can download & purge the log").
-- Only the ADMINISTRATOR clears, only records OLDER THAN 12 MONTHS (a recent trail can never be wiped), the whole
-- workspace at once; the app makes them download those records first and type CLEAR. The clearing itself is logged
-- ("Records before dd/mm/yyyy cleared"), so everyone with the Activity log sees that it happened.

-- the latest date that may be cleared up to (records BEFORE it go): 12 months back from today
create or replace function activity_purge_limit() returns date language sql stable as $$
  select (current_date - interval '12 months')::date $$;

-- the records before a date, oldest first, for the download before clearing (administrator only; the app reads them in pages)
create or replace function rpt_activity_before(p_before date)
returns table(id bigint, at timestamptz, user_id uuid, person text, kind text, area text, title text, detail jsonb, company_id uuid, company text)
language plpgsql stable security definer set search_path = public as $$
declare ws uuid := current_ws();
begin
  if current_role_name() is distinct from 'admin' then raise exception 'Only the administrator can clear the activity log'; end if;
  if p_before is null then raise exception 'Enter the date'; end if;
  return query
  select a.id, a.at, a.user_id, coalesce(nullif(u.name, ''), u.login_name, u.email, 'Removed user'), a.kind, a.area, a.title, a.detail, a.company_id, c.name
    from activity_log a left join app_users u on u.user_id = a.user_id left join companies c on c.id = a.company_id
   where a.workspace_id = ws and a.at < p_before
   order by a.at, a.id;
end $$;
revoke all on function rpt_activity_before(date) from public, anon;
grant execute on function rpt_activity_before(date) to authenticated;

-- clear the records before a date (at most activity_purge_limit()); returns how many went
create or replace function purge_activity(p_before date, p_confirm text)
returns integer
language plpgsql security definer set search_path = public as $$
declare ws uuid := current_ws(); n integer;
begin
  if current_role_name() is distinct from 'admin' then raise exception 'Only the administrator can clear the activity log'; end if;
  if coalesce(upper(trim(p_confirm)), '') <> 'CLEAR' then raise exception 'Type CLEAR to confirm'; end if;
  if p_before is null then raise exception 'Enter the date'; end if;
  if p_before > activity_purge_limit() then
    raise exception 'Only records older than 12 months can be cleared (choose % or earlier)', act_d(activity_purge_limit());
  end if;
  delete from activity_log where workspace_id = ws and at < p_before;
  get diagnostics n = row_count;
  if n > 0 then
    insert into activity_log (workspace_id, user_id, kind, area, title, detail)
    values (ws, auth.uid(), 'purge', 'Activity log', 'Records before ' || act_d(p_before) || ' cleared', jsonb_build_object('records', n));
  end if;
  return n;
end $$;
revoke all on function purge_activity(date, text) from public, anon;
grant execute on function purge_activity(date, text) to authenticated;
grant execute on function activity_purge_limit() to authenticated;
