\set ON_ERROR_STOP off
-- made-up data only: Workspaces (migration 027). Run straight after 05_sample_data.sql (fresh sample data).
-- The sample data is in the first workspace. A second workspace "Test Customer" gets its own admin,
-- groups, accounts, heads and a company with the SAME code and names, and the two may never mix.

-- set-up as the database owner
alter table auth.users add column if not exists raw_app_meta_data jsonb;
insert into workspaces (name) select 'Test Customer' where not exists (select 1 from workspaces where name = 'Test Customer');
create temp table w as select default_ws() w1, (select id from workspaces where name = 'Test Customer') w2;
grant select on w to authenticated;
-- a login made for the customer carries its workspace in app_metadata
insert into auth.users (id, email, raw_app_meta_data) values
  ('44444444-4444-4444-4444-444444444444', 'cust@x.com', jsonb_build_object('workspace_id', (select w2 from w))),
  ('55555555-5555-5555-5555-555555555555', 'stranger@x.com', '{}'::jsonb)
on conflict do nothing;
\echo == the customer login is in Test Customer, the stranger waits in the first workspace (expect t t | f t)
select (workspace_id = (select w2 from w)) in_w2, not active waits from app_users where user_id = '44444444-4444-4444-4444-444444444444';
select (workspace_id = (select w2 from w)) in_w2, not active waits from app_users where user_id = '55555555-5555-5555-5555-555555555555';
update app_users set role = 'admin', active = true where user_id = '44444444-4444-4444-4444-444444444444';

-- the customer's own masters: same names and codes as the first workspace are allowed
insert into account_groups (workspace_id, name, statement, normal_side, chart_line_id) values
  ((select w2 from w), 'Assets', 'BS', 'DR', (select id from chart_lines where code = '1')),
  ((select w2 from w), 'Expenses', 'PL', 'DR', (select id from chart_lines where code = '8'));
insert into ledger_accounts (workspace_id, code, name, nature, group_id) values
  ((select w2 from w), 'CASH', 'Cash', 'Asset', (select id from account_groups where workspace_id = (select w2 from w) and name = 'Assets')),
  ((select w2 from w), 'EXP', 'Office expenses', 'Expense', (select id from account_groups where workspace_id = (select w2 from w) and name = 'Expenses'));
insert into account_heads (workspace_id, head_key, ledger_id) values
  ((select w2 from w), 'cash', (select id from ledger_accounts where workspace_id = (select w2 from w) and code = 'CASH'));
insert into companies (workspace_id, code, name, company_type, begin_date, end_date) values
  ((select w2 from w), 'MAIN', 'Customer Main', 'INDIVIDUAL', '2026-04-01', '2027-03-31');
\echo == two companies called MAIN and two accounts called Cash, one in each workspace (expect 2 | 2)
select count(*) mains from companies where code = 'MAIN';
select count(*) cash_accounts from ledger_accounts where lower(name) = 'cash';
\echo == the same name twice INSIDE one workspace is still refused (expect ERROR duplicate)
insert into ledger_accounts (workspace_id, code, name, nature) values ((select w2 from w), 'C2', 'CASH', 'Asset');

create temp table ids as select
  (select id from companies where code = 'MAIN' and workspace_id = (select w1 from w)) main1,
  (select id from companies where code = 'MAIN' and workspace_id = (select w2 from w)) main2,
  (select id from ledger_accounts where code = 'CASH' and workspace_id = (select w1 from w)) cash1,
  (select id from ledger_accounts where code = 'EXP' and workspace_id = (select w1 from w)) exp1,
  (select id from ledger_accounts where code = 'CASH' and workspace_id = (select w2 from w)) cash2,
  (select id from ledger_accounts where code = 'EXP' and workspace_id = (select w2 from w)) exp2,
  (select id from account_groups where name = 'Assets' and workspace_id = (select w1 from w)) gassets1,
  (select id from account_groups where name = 'Assets' and workspace_id = (select w2 from w)) gassets2;
grant select on ids to authenticated;

\echo == a branch under another workspace company is refused (expect ERROR another workspace)
insert into companies (workspace_id, code, name, company_type, parent_id, begin_date, end_date) values
  ((select w2 from w), 'BRX', 'Cross branch', 'BRANCH', (select main1 from ids), '2026-04-01', '2027-03-31');
\echo == an account in another workspace group is refused (expect ERROR another workspace)
insert into ledger_accounts (workspace_id, code, name, nature, group_id) values ((select w2 from w), 'X1', 'Cross account', 'Asset', (select gassets1 from ids));

-- ========== as the customer's admin ==========
set role authenticated; set app.uid = '44444444-4444-4444-4444-444444444444';
\echo == the customer sees only their own workspace, companies, accounts, groups, heads and users (expect Test Customer | Customer Main | 2 | 2 | 1 | 1)
select name from workspaces;
select string_agg(name, ', ') from companies;
select count(*) accounts from ledger_accounts;
select count(*) groups from account_groups;
select count(*) heads from account_heads;
select count(*) users from app_users;
\echo == a Cash book entry in the customer company works (expect 1)
select (save_voucher((select main2 from ids), '2026-11-03', (select cash2 from ids), 'CASH', jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp2 from ids),'amount',100,'narration','Tea')), 0))->>'version' v;
\echo == posting to the first workspace account is refused (expect ERROR another workspace)
select save_voucher((select main2 from ids), '2026-11-04', (select cash2 from ids), 'CASH', jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp1 from ids),'amount',100,'narration','Cross')), 0);
\echo == and the first workspace company is out of reach (expect ERROR no access x3)
select save_voucher((select main1 from ids), '2026-11-04', (select cash1 from ids), 'CASH', jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp1 from ids),'amount',100,'narration','Cross')), 0);
select count(*) from rpt_balances((select main1 from ids), '2026-04-01', '2027-03-31');
select count(*) from rpt_ledger((select main1 from ids), (select cash1 from ids), '2026-04-01', '2027-03-31');
\echo == another workspace account in the customer own ledger report (expect ERROR Account not found)
select count(*) from rpt_ledger((select main2 from ids), (select cash1 from ids), '2026-04-01', '2027-03-31');
\echo == rows of the first workspace cannot be changed or added (expect UPDATE 0, then ERROR row-level security)
update ledger_accounts set name = 'Hacked' where id = (select cash1 from ids);
insert into ledger_accounts (workspace_id, code, name, nature) values ((select w1 from w), 'H', 'Hacked', 'Asset');
\echo == a new account without a workspace goes into the customer own (expect t)
insert into ledger_accounts (code, name, nature, group_id) values ('BANK', 'Customer Bank', 'Asset', (select gassets2 from ids));
select workspace_id = (select w2 from w) from ledger_accounts where name = 'Customer Bank';
\echo == the head is read from the customer own list (expect t)
select head_ledger('cash') = (select cash2 from ids);
\echo == bank rules: the same words in both workspaces are fine, each sees only its own (expect 1)
select bank_save_rule('LIC PREMIUM', 'OUT', (select exp2 from ids)) is not null;
select count(*) rules from bank_rules;
\echo == a bank rule pointing at another workspace account is refused (expect ERROR another workspace)
select bank_save_rule('TEA', 'OUT', (select exp1 from ids));
\echo == Bank book groups of the customer do not touch the first workspace (expect groups 1)
select set_bank_book_groups(array[(select gassets2 from ids)])->'groups' groups;
\echo == ticking another workspace group is refused (expect ERROR group was not found)
select set_bank_book_groups(array[(select gassets1 from ids)]);
\echo == the customer admin cannot give a company to a user of another workspace (expect ERROR User not found)
select set_user_companies('22222222-2222-2222-2222-222222222222', array[(select main2 from ids)]);

-- ========== as the first workspace's admin ==========
set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == the first workspace does not see the customer (expect My workspace | 1 MAIN | 0 customer accounts | f)
select name from workspaces;
select count(*) from companies where code = 'MAIN';
select count(*) from ledger_accounts where name = 'Customer Bank';
select exists (select 1 from app_users where user_id = '44444444-4444-4444-4444-444444444444') sees_customer_user;
\echo == the first workspace Bank Accounts group is still ticked and its rules untouched (expect Bank Accounts | 0)
select g.name from bank_book_groups b join account_groups g on g.id = b.group_id;
select count(*) rules from bank_rules;
\echo == an entry in the first workspace, so the import test below has postings to protect (expect 1)
select (save_voucher((select main1 from ids), '2026-11-05', (select cash1 from ids), 'CASH', jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp1 from ids),'amount',50,'narration','Stamps')), 0))->>'version' v;
\echo == the first workspace admin cannot read the customer company (expect ERROR no access)
select count(*) from rpt_balances((select main2 from ids), '2026-04-01', '2027-03-31');

-- ========== the old DOS import clears ONLY the customer's workspace ==========
reset role;
create temp table before1 as select (select count(*) from postings p join companies c on c.id = p.company_id where c.workspace_id = (select w1 from w)) postings,
  (select count(*) from ledger_accounts where workspace_id = (select w1 from w)) accounts;
set role authenticated; set app.uid = '44444444-4444-4444-4444-444444444444';
\echo == customer import (expect 1 | 1)
select (r->>'groups') groups, (r->>'accounts') accounts from (select import_accounts_start($J${
  "confirm":"CLEAR ALL", "year":{"start":"2026-04-01","end":"2027-03-31"}, "heads":{"cash":"1"},
  "groups":[{"code":"30","name":"BANK AND CASH","side":"DR","chart":"1"}],
  "accounts":[{"code":"1","name":"CASH A/C","group":"30","kind":"Normal"}],
  "companies":[{"site":"22","name":"Imported","code":"MAIN2","opening":[{"code":"1","amount":0}]}]}$J$::jsonb) r) q;
reset role;
\echo == the first workspace still has all its postings (more than 0) and accounts (expect t t t)
select (select postings from before1) > 0, (select count(*) from postings p join companies c on c.id = p.company_id where c.workspace_id = (select w1 from w)) = postings,
       (select count(*) from ledger_accounts where workspace_id = (select w1 from w)) = accounts from before1;

-- ========== a workspace that is switched off locks its users out ==========
update workspaces set active = false where id = (select w2 from w);
set role authenticated; set app.uid = '44444444-4444-4444-4444-444444444444';
\echo == switched off (expect 0 companies, role empty)
select count(*) from companies;
select coalesce(current_role_name(), '(none)') role;
reset role;
update workspaces set active = true where id = (select w2 from w);
