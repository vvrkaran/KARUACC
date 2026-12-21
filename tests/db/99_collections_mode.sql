\set ON_ERROR_STOP off
-- made-up data only: the MODE of each collection line (migration 081). Everything is rolled back.
begin;
set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
create temp table cm as select (save_loan((select id from companies where code = 'SF'), null, jsonb_build_object(
    'party_id', (select id from parties where code = 'P001' and company_id = (select id from companies where code = 'SF')),
    'loan_date', date '2026-09-01', 'frequency', 'DAYS', 'every_days', 7, 'n_dues', 2, 'first_due', date '2026-09-08', 'loan_amount', 2000, 'interest', 0, 'documents', 0,
    'dues', jsonb_build_array(jsonb_build_object('due_date', date '2026-09-08', 'amount', 1000), jsonb_build_object('due_date', date '2026-09-15', 'amount', 1000)),
    'payouts', jsonb_build_array(jsonb_build_object('ledger_id', (select id from ledger_accounts where code = 'CASH'), 'amount', 2000)),
    'shares', '[]'::jsonb), null)->>'id')::uuid id;
create or replace function pg_temp.ml(p_amt numeric, p_mode text) returns jsonb language sql as $$
  select jsonb_build_object('loan_id', (select id from cm), 'amount', p_amt, 'ledger_id', (select id from ledger_accounts where code = 'CASH'), 'pay_mode', p_mode)
$$;
\echo == a line without a mode is CASH, one with GPAY keeps it, the posting is all Cash (expect CASH,GPAY | CASH 700)
select string_agg(x->>'pay_mode', ',' order by x->>'pay_mode') from jsonb_array_elements(save_collections((select id from companies where code = 'SF'), '2026-09-08',
  jsonb_build_array(pg_temp.ml(500, 'gpay'), pg_temp.ml(200, null)), 0)->'lines') x;
select l.code, sum(p.amount) from postings p join ledger_accounts l on l.id = p.ledger_id
 where p.source_type = 'collection' and p.post_date = '2026-09-08' and l.code = 'CASH' group by l.code;
\echo == a changed mode is logged (expect change | ["GPay", "Cheque"])
select save_collections((select id from companies where code = 'SF'), '2026-09-08', jsonb_build_array(pg_temp.ml(500, 'CHEQUE'), pg_temp.ml(200, 'CASH')), 1) is not null;
reset role;
select kind, detail->'mode' from activity_log where area = 'Collection lines' and detail->>'date' = '2026-09-08' order by id desc limit 1;
\echo == an unknown mode is refused (expect ERROR the mode must be Cash, RTGS, Cheque or GPay)
set local role authenticated;
savepoint a; select save_collections((select id from companies where code = 'SF'), '2026-09-08', jsonb_build_array(pg_temp.ml(500, 'UPI')), 2); rollback to a;
\echo == the two settings are known keys (expect t t)
select 'collpay' = any(app_setting_keys()), 'colltot' = any(app_setting_keys());
rollback;
