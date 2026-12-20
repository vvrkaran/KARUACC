-- NPA days are ONE number per WORKSPACE (per client) again (owner: "This NPA is a workspace level setting; earlier I
-- meant client, misunderstood as users"). Undoes the per-user choice of migration 067: npa_days(company) reads only the
-- workspace's App setting npa_days (default 90; set on the Settings screen, card Loans, or Loan reports > NPA, by the
-- administrator, or by the owner for any workspace). The per-user column and its function are removed.
create or replace function npa_days(p_company uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select case when w.app_settings->>'npa_days' ~ '^[0-9]{1,4}$' and (w.app_settings->>'npa_days')::integer > 0
                               then (w.app_settings->>'npa_days')::integer end
                     from companies c join workspaces w on w.id = c.workspace_id where c.id = p_company), 90)
$$;
drop function if exists set_my_npa_days(integer);
alter table app_users drop constraint if exists app_users_npa_days_chk;
alter table app_users drop column if exists npa_days;
