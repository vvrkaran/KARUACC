\set ON_ERROR_STOP off
-- Activity log (migration 070). Run straight after 99_collections.sql on a fresh database (made-up data only).
\echo == what the triggers wrote (expect Customers / Line Master / Loans / Collections rows by admin, a change shows old -> new)
select kind, area, title, detail from activity_log where area in ('Customers', 'Line Master', 'Loans', 'Collections') order by id;
begin;
set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
\echo == screen opened twice within 10 minutes = one row; a sign-in; an unknown kind is refused
select log_activity('signin', 'Sign-in', 'Signed in · Chrome on Windows');
select log_activity('open', 'Screen', 'Loan reports', (select id from companies where code = 'MAIN'));
select log_activity('open', 'Screen', 'Loan reports', (select id from companies where code = 'MAIN'));
select count(*) as opened_rows from rpt_activity(current_date, current_date) where kind = 'open';
savepoint a; select log_activity('hack', 'x', 'y'); rollback to a;
\echo == the administrator sees everything (expect rows from MAIN and workspace-wide rows)
select count(*) > 10 as admin_sees_all, count(distinct company) > 0 as with_companies from rpt_activity(current_date - 1, current_date);
\echo == no direct table access (expect ERROR permission denied)
savepoint b; select count(*) from activity_log; rollback to b;
rollback;
\echo == a MANAGER with only Branch One sees only Branch One rows and workspace-wide rows (expect only_br1_or_none t)
begin;
update app_users set role = 'manager', active = true where user_id = '22222222-2222-2222-2222-222222222222';
delete from user_companies where user_id = '22222222-2222-2222-2222-222222222222';
insert into user_companies (user_id, company_id) select '22222222-2222-2222-2222-222222222222', id from companies where code = 'BR1';
set local role authenticated; set local app.uid = '22222222-2222-2222-2222-222222222222';
select count(*) as manager_rows, bool_and(company is null or company = (select name from companies where code = 'BR1')) as only_br1_or_none
  from rpt_activity(current_date - 1, current_date);
rollback;
\echo == an AGENT cannot read it (expect ERROR Only the administrator or a manager)
begin;
update app_users set role = 'agent', active = true where user_id = '22222222-2222-2222-2222-222222222222';
set local role authenticated; set local app.uid = '22222222-2222-2222-2222-222222222222';
select count(*) from rpt_activity(current_date - 1, current_date);
rollback;
