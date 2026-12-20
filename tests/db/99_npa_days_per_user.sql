-- NPA days per user (migration 067): run after 10_reports.sql (needs a loan company with loans).
-- Expected: "ws|90", "mine30|30", "mine400|400", the 0 refused ("between 1 and 3650"), "back|90",
-- "other user|90" (one person's choice never changes another's), and a direct update refused.
\set ON_ERROR_STOP off
begin;
set local role authenticated; set local app.uid='11111111-1111-1111-1111-111111111111';
select c.id as co from companies c where business='LOANS' and company_type<>'BRANCH' limit 1 \gset
select 'ws', npa_days(:'co');
select set_my_npa_days(30);
select 'mine30', npa_days(:'co'), (select count(*) from rpt_loan_npa(:'co', current_date) where npa and npa_days <> 30) as wrong_days;
select set_my_npa_days(400);
select 'mine400', npa_days(:'co');
savepoint a; select set_my_npa_days(0); rollback to a;
select set_my_npa_days(null);
select 'back', npa_days(:'co');
select set_my_npa_days(150);
set local app.uid='22222222-2222-2222-2222-222222222222';
select 'other user', npa_days(:'co');
savepoint b; update app_users set npa_days = 5 where user_id = '22222222-2222-2222-2222-222222222222'; rollback to b;
rollback;
