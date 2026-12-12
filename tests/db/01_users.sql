insert into auth.users(id,email) values ('11111111-1111-1111-1111-111111111111','admin@x.com'),('22222222-2222-2222-2222-222222222222','agent@x.com');
select user_id, role, active from app_users order by created_at;
\i supabase/seed_sample.sql
set role authenticated;
set app.uid='11111111-1111-1111-1111-111111111111';
select count(*) companies from companies;
-- balanced repost
select repost_source('voucher','V1','2026-12-11', (select jsonb_build_array(
 jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH' and company_id=(select id from companies where code='A')),'amount',10000),
 jsonb_build_object('ledger_id',(select id from ledger_accounts where code='INT' and company_id=(select id from companies where code='A')),'amount',-10000))));
select ledger_balance((select id from ledger_accounts where code='CASH' and company_id=(select id from companies where code='A')),'2026-12-31') cash_bal;
-- repost with new amount replaces old
select repost_source('voucher','V1','2026-12-11', (select jsonb_build_array(
 jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH' and company_id=(select id from companies where code='A')),'amount',7000),
 jsonb_build_object('ledger_id',(select id from ledger_accounts where code='INT' and company_id=(select id from companies where code='A')),'amount',-7000))));
select count(*) n, sum(amount) s from postings;
