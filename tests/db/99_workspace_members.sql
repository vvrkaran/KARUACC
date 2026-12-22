\set ON_ERROR_STOP off
-- made-up data only: one login in several workspaces (migration 088). Run straight after 05_sample_data.sql.
alter table auth.users add column if not exists raw_app_meta_data jsonb;
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
create temp table w2 as select owner_create_workspace('Second Books') id;
grant select on w2 to authenticated;
reset role;
-- a company in the second workspace (made-up)
insert into companies (code, name, company_type, business, workspace_id, begin_date, end_date) select 'S2', 'Second Co', 'INDIVIDUAL', 'ACCOUNTS', id, '2026-04-01', '2027-03-31' from w2;
update app_users set role = 'agent', active = true where user_id = '22222222-2222-2222-2222-222222222222';
set role authenticated; set app.uid = '22222222-2222-2222-2222-222222222222';
\echo == before: the agent has one workspace; switching to another is refused (expect 1, ERROR not in that workspace)
select jsonb_array_length(my_workspaces()) as workspaces;
select switch_workspace((select id from w2));
\echo == only the owner adds a login to another workspace (expect ERROR owner)
select owner_add_member('22222222-2222-2222-2222-222222222222', (select id from w2), 'manager');
set app.uid = '11111111-1111-1111-1111-111111111111';
select owner_add_member('22222222-2222-2222-2222-222222222222', (select id from w2), 'manager');
\echo == its own workspace cannot be added; a wrong role is refused (expect ERROR own workspace, ERROR Choose a role)
select owner_add_member('22222222-2222-2222-2222-222222222222', default_ws(), 'viewer');
select owner_add_member('22222222-2222-2222-2222-222222222222', (select id from w2), 'boss');
select workspace, role from owner_login_workspaces(default_ws());
set app.uid = '22222222-2222-2222-2222-222222222222';
\echo == the agent now has two; switch: the second workspace, as manager, only its companies (expect 2 | Second Books manager t | 1 S2)
select jsonb_array_length(my_workspaces()) as workspaces;
select switch_workspace((select id from w2)) ->> 'name' as now_in;
select (my_workspace() ->> 'name') as ws, current_role_name() as role, (my_workspace() ->> 'member')::boolean as member, (my_workspace() ->> 'acting')::boolean as acting;
reset role; insert into user_companies (user_id, company_id) select '22222222-2222-2222-2222-222222222222', c.id from companies c where c.code = 'S2'; set role authenticated; set app.uid = '22222222-2222-2222-2222-222222222222';
select count(*) as companies, string_agg(code, ',') from companies;
\echo == nothing of the home workspace is in sight (expect 0 0)
select count(*) as home_accounts from ledger_accounts where workspace_id = default_ws();
select count(*) as home_companies from companies where workspace_id = default_ws();
\echo == back home: agent again, the home companies (expect agent, sees_home as the sample data gives the agent)
select switch_workspace(null) ->> 'name' as now_in;
select current_role_name() as role, count(*) > 0 as sees_home from companies;
\echo == the administrator of the second workspace sees the member and changes the role (owner opens it as admin) (expect manager, then viewer)
set app.uid = '11111111-1111-1111-1111-111111111111';
select owner_enter((select id from w2));
select name, role, active from ws_members();
select set_user_companies('22222222-2222-2222-2222-222222222222', array[(select id from companies where code = 'S2')]) as access;
select set_ws_member('22222222-2222-2222-2222-222222222222', 'viewer', true);
select role from ws_members();
\echo == the owner takes it out: the access in that workspace goes, a switch there is refused (expect 0, ERROR not in that workspace)
select owner_leave();
select owner_remove_member('22222222-2222-2222-2222-222222222222', (select id from w2));
reset role;
select count(*) as access_left from user_companies uc join companies c on c.id = uc.company_id where uc.user_id = '22222222-2222-2222-2222-222222222222' and c.workspace_id = (select id from w2);
set role authenticated; set app.uid = '22222222-2222-2222-2222-222222222222';
select switch_workspace((select id from w2));
\echo == recorded in the Activity log (expect added, switched, changed, taken out)
reset role;
select kind, area, title from activity_log where workspace_id = (select id from w2) and area in ('Users', 'Workspace') order by id;
