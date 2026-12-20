\set ON_ERROR_STOP off
-- made-up data only: changing how a person signs in (migration 072). Run straight after 05_sample_data.sql.
-- Two workspaces, each with a login; the owner (1111...) and the customer's administrator change user names.
begin;
alter table auth.users add column if not exists raw_app_meta_data jsonb;
set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
create temp table cw on commit drop as select owner_create_workspace('Rename Customer') id;
grant select on cw to authenticated;
reset role;
insert into auth.users(id, email) values ('55555555-5555-5555-5555-555555555555', 'xr1@login.invalid'),
                                         ('66666666-6666-6666-6666-666666666666', 'xr2@login.invalid');
select login_setup('55555555-5555-5555-5555-555555555555', (select id from cw), 'admin', 'Ravi K', 'ravi', '9876543210', '11111111-1111-1111-1111-111111111111');
select login_setup('66666666-6666-6666-6666-666666666666', default_ws(), 'agent', 'Sita', 'sita', null, '11111111-1111-1111-1111-111111111111');

set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
\echo == the owner gives Sita (first workspace) the name ravi: refused, naming who and where (expect ERROR ... by Ravi K in workspace "Rename Customer")
savepoint a; select login_change('66666666-6666-6666-6666-666666666666', 'ravi', null); rollback to a;
\echo == the owner renames Ravi (other workspace) first, then gives Sita ravi (expect ravi2 | 9876543210, then ravi)
select login_change('55555555-5555-5555-5555-555555555555', ' Ravi2 ', '+91 98765 43210');
select login_change('66666666-6666-6666-6666-666666666666', 'RAVI', null)->>'login_name' as sita_now;
\echo == sign-in follows (expect xr2 for ravi, xr1 for ravi2 and the mobile)
reset role; set local role anon;
select login_lookup('ravi'), login_lookup('ravi2'), login_lookup('9876543210');
reset role;
\echo == recorded (expect two login rows "Sign-in changed: ...")
select note from workspace_access_log where kind = 'login' and note like 'Sign-in changed%' order by note;

set local role authenticated; set local app.uid = '55555555-5555-5555-5555-555555555555';
\echo == the customer's administrator: a taken name says only "may be in another workspace"; another workspace's login is refused
savepoint b; select login_change('55555555-5555-5555-5555-555555555555', 'ravi', null); rollback to b;
savepoint c; select login_change('66666666-6666-6666-6666-666666666666', 'sita', null); rollback to c;
\echo == bad input (expect ERROR user name rule, ERROR give a user name or a mobile)
savepoint d; select login_change('55555555-5555-5555-5555-555555555555', '9ab', null); rollback to d;
savepoint e; select login_change('55555555-5555-5555-5555-555555555555', '', ''); rollback to e;
\echo == own name changed, mobile removed (expect ravik | null)
select login_change('55555555-5555-5555-5555-555555555555', 'ravik', '');
\echo == a direct update of login_name is still not allowed (expect ERROR permission denied)
savepoint f; update app_users set login_name = 'zzz' where user_id = '55555555-5555-5555-5555-555555555555'; rollback to f;
\echo == CHANGE NAME (migration 073): the customer admin cannot rename Sita in another workspace (expect ERROR Only the workspace administrator)
savepoint g; select login_set_name('66666666-6666-6666-6666-666666666666', 'Sita R'); rollback to g;
set local app.uid = '11111111-1111-1111-1111-111111111111';
\echo == the owner renames Ravi (other workspace); spaces tidied; sign-in unchanged (expect Ravi Kumar | ravik)
select login_set_name('55555555-5555-5555-5555-555555555555', '  Ravi    Kumar ');
reset role;
select name, login_name from app_users where user_id = '55555555-5555-5555-5555-555555555555';
select note from workspace_access_log where note like 'Name changed%';
set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
\echo == empty name refused (expect ERROR Type the name)
savepoint h; select login_set_name('55555555-5555-5555-5555-555555555555', '  '); rollback to h;
rollback;
