-- NPA days PER USER (owner: "We need NPA set by user preference. Some want 120 and another needs 150").
-- Each login may choose its own "NPA after N days late" (app_users.npa_days; empty = the workspace's App setting
-- npa_days, default 90). npa_days(company) now reads the signed-in user's own choice first, so every NPA figure
-- (Loan reports, the Collections "NPA" mark, Forecast / collection list: live loans only) follows that person.
-- NPA is a label for follow-up and reports only: nothing is posted or stored by it, so two people may differ.

alter table app_users add column if not exists npa_days integer;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'app_users_npa_days_chk') then
    alter table app_users add constraint app_users_npa_days_chk check (npa_days is null or npa_days between 1 and 3650);
  end if;
end $$;

-- the NPA days in force for the signed-in user in a company: own choice, else the workspace's, else 90
create or replace function npa_days(p_company uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select u.npa_days from app_users u where u.user_id = auth.uid() and u.active),
    (select case when w.app_settings->>'npa_days' ~ '^[0-9]{1,4}$' and (w.app_settings->>'npa_days')::integer > 0
                 then (w.app_settings->>'npa_days')::integer end
       from companies c join workspaces w on w.id = c.workspace_id where c.id = p_company),
    90)
$$;

-- choose your own NPA days (null = follow the workspace); returns what is now saved for you
create or replace function set_my_npa_days(p_days integer) returns integer
language plpgsql security definer set search_path = public as $$
begin
  if p_days is not null and (p_days < 1 or p_days > 3650) then
    raise exception 'NPA days must be between 1 and 3650';
  end if;
  update app_users set npa_days = p_days where user_id = auth.uid() and active;
  if not found then raise exception 'Not an active user'; end if;
  return p_days;
end $$;
revoke all on function set_my_npa_days(integer) from public, anon;
grant execute on function set_my_npa_days(integer) to authenticated;
