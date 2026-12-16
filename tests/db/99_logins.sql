\set ON_ERROR_STOP off
-- made-up data only: logins by user name / mobile (migration 030). Run straight after 05_sample_data.sql.
-- The Edge Function's two steps are done here by hand: insert into auth.users, then login_setup as the secret key.
alter table auth.users add column if not exists raw_app_meta_data jsonb;
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
create temp table cw as select owner_create_workspace('Login Customer') id;
grant select on cw to authenticated;

\echo == the owner prepares a login for the customer; the mobile is cleaned (expect ravi | 9876543210)
select p->>'login_name' login, p->>'mobile' mobile from (select login_prepare((select id from cw), ' Ravi ', '+91 98765-43210', 'admin') p) x;
\echo == bad input is refused (expect 4 errors: role, nothing given, user name, mobile)
select login_prepare((select id from cw), 'ravi', null, 'boss');
select login_prepare((select id from cw), '', '', 'admin');
select login_prepare((select id from cw), 'r a', null, 'admin');
select login_prepare((select id from cw), null, '12345', 'admin');

reset role;
insert into auth.users(id, email, raw_app_meta_data) values
  ('55555555-5555-5555-5555-555555555555', 'xaaaa@login.invalid', jsonb_build_object('workspace_id', (select id from cw)));
select login_setup('55555555-5555-5555-5555-555555555555', (select id from cw), 'admin', 'Ravi K', 'ravi', '9876543210',
                   '11111111-1111-1111-1111-111111111111');
\echo == the new login: in the customer workspace, active admin, must change password (expect t admin t t)
select workspace_id = (select id from cw) in_ws, role, active, must_change_pw from app_users where user_id = '55555555-5555-5555-5555-555555555555';
\echo == recorded for the customer (expect login | Login made: ravi (admin))
select kind, note from workspace_access_log where workspace_id = (select id from cw) and kind = 'login';

set role anon;
\echo == sign-in lookup by name, mobile (+91), email; unknown gives a made-up address (expect xaaaa x2, email, t)
select login_lookup('RAVI');
select login_lookup('+91 98765 43210');
select login_lookup('Admin@X.com');
select login_lookup('nobody') like 'x%@login.invalid' and login_lookup('nobody') <> 'xaaaa@login.invalid' made_up;

set role authenticated;
\echo == the same user name or mobile again is refused (expect ERROR taken, ERROR already has a login)
select login_prepare((select id from cw), 'Ravi', null, 'viewer');
select login_prepare((select id from cw), null, '09876543210', 'viewer');

\echo == the customer admin may make logins only in their own workspace (expect sita, then ERROR x2)
set app.uid = '55555555-5555-5555-5555-555555555555';
select login_prepare((select id from cw), 'sita', null, 'agent')->>'login_name';
select login_prepare(default_ws(), 'sita', null, 'agent');
select login_prepare_reset('22222222-2222-2222-2222-222222222222');
\echo == an agent (switched off, then on) may not make logins (expect ERROR x2)
set app.uid = '22222222-2222-2222-2222-222222222222';
select login_prepare(default_ws(), 'sita2', null, 'agent');
reset role; update app_users set active = true where user_id = '22222222-2222-2222-2222-222222222222'; set role authenticated;
select login_prepare(default_ws(), 'sita2', null, 'agent');
\echo == the owner may reset the customer password (expect t)
set app.uid = '11111111-1111-1111-1111-111111111111';
select login_prepare_reset('55555555-5555-5555-5555-555555555555') = (select id from cw);

\echo == nobody signed in may call the secret-key steps or change login names directly (expect ERROR x3)
select login_setup('55555555-5555-5555-5555-555555555555', (select id from cw), 'admin', 'x', 'x', null, null);
select login_reset_done('55555555-5555-5555-5555-555555555555', null);
update app_users set login_name = 'hijack' where user_id = '55555555-5555-5555-5555-555555555555';
\echo == but role / active still work for the admin (expect UPDATE 1)
update app_users set role = 'agent' where user_id = '22222222-2222-2222-2222-222222222222';

\echo == the customer chooses own password (expect f)
set app.uid = '55555555-5555-5555-5555-555555555555';
select password_changed();
select must_change_pw from app_users where user_id = '55555555-5555-5555-5555-555555555555';
\echo == a reset makes them change it again and is recorded (expect t | password)
reset role;
select login_reset_done('55555555-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111');
select must_change_pw from app_users where user_id = '55555555-5555-5555-5555-555555555555';
select kind from workspace_access_log where workspace_id = (select id from cw) and kind = 'password';
\echo == the owner sees the customer logins (expect Ravi K | ravi | 9876543210 | admin)
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
select name, login_name, mobile, role from owner_logins((select id from cw));
\echo == now the workspace can be handed over (expect no error)
select owner_hand_over((select id from cw));
\echo == others may not list logins (expect ERROR owner)
set app.uid = '55555555-5555-5555-5555-555555555555';
select * from owner_logins((select id from cw));
reset role;
