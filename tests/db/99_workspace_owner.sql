\set ON_ERROR_STOP off
-- made-up data only: the owner's Workspaces screen (migration 028). Run straight after 05_sample_data.sql (fresh sample data).
alter table auth.users add column if not exists raw_app_meta_data jsonb;
set role authenticated;

\echo == the first administrator is the owner, the agent is not (expect t | f)
set app.uid = '11111111-1111-1111-1111-111111111111';
select is_owner();
set app.uid = '22222222-2222-2222-2222-222222222222';
select is_owner();
\echo == someone who is not the owner cannot list or add workspaces (expect ERROR owner x2)
select count(*) from owner_workspaces();
select owner_create_workspace('Sneaky');

set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == a new workspace with its starting list (expect groups 8 | Cash head | Bank Accounts ticked)
create temp table nw as select owner_create_workspace('  Test Customer ') id;
grant select on nw to authenticated;
reset role;
select count(*) groups from account_groups where workspace_id = (select id from nw);
select l.name cash_head from account_heads h join ledger_accounts l on l.id = h.ledger_id where h.workspace_id = (select id from nw) and h.head_key = 'cash';
select g.name bank_group from bank_book_groups b join account_groups g on g.id = b.group_id where b.workspace_id = (select id from nw);
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == the same name again is refused (expect ERROR already exists)
select owner_create_workspace('test customer');
\echo == the list: own workspace first, then Test Customer (expect 2 rows, home t then f)
select name, is_home, active, handed_over_at is null setting_up, companies, users from owner_workspaces();

\echo == open it to set it up: you are its administrator, with nothing of your own workspace in sight (expect t admin 0 1 1)
select owner_enter((select id from nw));
select (my_workspace()->>'acting')::boolean acting, current_role_name() role,
       (select count(*) from companies) companies, (select count(*) from ledger_accounts) accounts, (select count(*) from workspaces) workspaces_seen;
\echo == set-up work: a company and a Cash book entry (expect t | 1)
insert into companies (code, name, company_type, business, begin_date, end_date) values ('CUST', 'Customer Co', 'INDIVIDUAL', 'ACCOUNTS', '2026-04-01', '2027-03-31') returning code;   -- Add company reads the new row back (expect CUST)
insert into ledger_accounts (code, name, nature, group_id) values ('EXP', 'Expenses', 'Expense', (select id from account_groups where name = 'Expenses'));
select workspace_id = (select id from nw) in_customer from companies where code = 'CUST';
select (save_voucher((select id from companies where code = 'CUST'), '2026-11-03', (select id from ledger_accounts where code = 'CASH'), 'CASH',
  jsonb_build_array(jsonb_build_object('direction','OUT','ledger_id',(select id from ledger_accounts where code = 'EXP'),'amount',10,'narration','Tea')), 0))->>'version' v;
\echo == the visit is recorded (expect 1 open visit)
select count(*) open_visits from workspace_access_log where ended_at is null;
\echo == back to your own workspace (expect f | 4 companies, CUST not among them)
select owner_leave();
select (my_workspace()->>'acting')::boolean acting, (select count(*) from companies) companies, exists (select 1 from companies where code = 'CUST') sees_cust;

\echo == the customer admin (a login made for the workspace) sees the visit log (expect 1 | 0 open)
reset role;
insert into auth.users (id, email, raw_app_meta_data) values ('44444444-4444-4444-4444-444444444444', 'cust@x.com', jsonb_build_object('workspace_id', (select id from nw))) on conflict do nothing;
update app_users set role = 'admin', active = true where user_id = '44444444-4444-4444-4444-444444444444';
set role authenticated; set app.uid = '44444444-4444-4444-4444-444444444444';
select count(*) visits, count(*) filter (where ended_at is null) open from workspace_access_log;
\echo == the customer is not the owner and cannot open other workspaces (expect f | ERROR owner)
select is_owner();
select owner_enter(default_ws());

set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == a workspace without an administrator login cannot be handed over (expect ERROR no active administrator)
select owner_hand_over(owner_create_workspace('Empty One'));
\echo == hand over: now the owner cannot open it any more (expect ERROR handed over)
select owner_hand_over((select id from nw));
select owner_enter((select id from nw));
\echo == still in your own workspace (expect f)
select (my_workspace()->>'acting')::boolean acting;
\echo == even a left-over acting value does not open it (expect own workspace: t)
reset role;
update app_users set acting_ws = (select id from nw) where user_id = '11111111-1111-1111-1111-111111111111';
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
select current_ws() = default_ws() own;
select owner_leave();

\echo == switch the customer off and on; your own workspace cannot be switched off (expect f, then ERROR own)
select owner_set_workspace_active((select id from nw), false);
select active from owner_workspaces() where name = 'Test Customer';
select owner_set_workspace_active(default_ws(), false);
select owner_set_workspace_active((select id from nw), true);
\echo == rename (expect Customer One)
select owner_rename_workspace((select id from nw), 'Customer One');
select name from owner_workspaces() where not is_home;
reset role;

-- ---------- hidden menu items (migration 029) ----------
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == hide menu items for the customer; workspaces is never hidden; duplicates dropped (expect {bankimport,loans})
select owner_set_hidden_pages((select id from nw), array['loans','bankimport','loans','workspaces','']);
select hidden_pages from owner_workspaces() where name = 'Customer One';
\echo == the customer sees the list in my_workspace (expect ["bankimport", "loans"])
set app.uid = '44444444-4444-4444-4444-444444444444';
select my_workspace()->'hidden' hidden;
\echo == the customer cannot change it (expect ERROR owner)
select owner_set_hidden_pages((select id from nw), '{}');
\echo == the owner resets it (expect {})
set app.uid = '11111111-1111-1111-1111-111111111111';
select owner_set_hidden_pages((select id from nw), null);
select hidden_pages from owner_workspaces() where name = 'Customer One';
reset role;
