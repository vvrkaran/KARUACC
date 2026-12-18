\set ON_ERROR_STOP off
-- Loans import from the old DOS files (migration 049). Made-up data only. Run after 05_sample_data.sql (99_collections.sql not needed).
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
create or replace function pg_temp.co(c text) returns uuid language sql as $$ select id from companies where code = c $$;
create or replace function pg_temp.start() returns jsonb language sql as $$
  select import_loans_start(jsonb_build_object('confirm', 'IMPORT LOANS', 'companies', jsonb_build_array(pg_temp.co('MAIN')),
    'lines', '[{"code":"000001","name":"Imp Route","desc":"made-up"}]'::jsonb,
    'parties', jsonb_build_array(jsonb_build_object('old_code', '000100', 'company_id', pg_temp.co('MAIN'), 'name', 'Test Borrower', 'old_id', 'T500', 'line', '000001'))))
$$;
\echo == wrong confirm word is refused (expect ERROR IMPORT LOANS)
select import_loans_start('{"confirm":"yes","companies":[]}');
\echo == a branch cannot take loans (expect ERROR does not give loans)
select import_loans_start(jsonb_build_object('confirm', 'IMPORT LOANS', 'companies', jsonb_build_array(pg_temp.co('BR1'))));
\echo == lines and customers (expect 1 | 1 | 0, code CU0001)
create temp table st as select pg_temp.start() s;
select s->>'lines_new', s->>'parties_new', s->>'parties_updated' from st;
select code, old_code, old_id, line from parties where old_code = '000100';
\echo == a loan with dues that do not add up is refused (expect ERROR dues add up)
select import_loans_batch(jsonb_build_array(jsonb_build_object('old_no', 'X1', 'company_id', pg_temp.co('MAIN'), 'party_id', (select s->'parties'->>'000100' from st),
  'loan_date', '2026-05-04', 'frequency', 'DAYS', 'every_days', 7, 'loan_amount', 3000, 'interest', 300, 'dues', '[["2026-05-11",1000]]'::jsonb)));
\echo == the loan with two branch shares (expect 1 head, 2 share loans 1800 + 1200, nothing posted)
create temp table ids as select import_loans_batch(jsonb_build_array(jsonb_build_object('old_no', '250101', 'company_id', pg_temp.co('MAIN'),
  'party_id', (select s->'parties'->>'000100' from st), 'loan_date', '2026-05-04', 'frequency', 'DAYS', 'every_days', 7, 'loan_amount', 3000, 'interest', 300,
  'mediator_name', 'Test Agent', 'mediator_amount', 100,
  'dues', '[["2026-05-11",1000],["2026-05-18",1000],["2026-05-25",1000]]'::jsonb, 'payouts', '[{"ledger_code":null,"amount":2700}]'::jsonb,
  'shares', jsonb_build_array(jsonb_build_object('company_id', pg_temp.co('BR1'), 'old_no', '250102', 'loan_amount', 1800, 'interest', 180),
                              jsonb_build_object('company_id', pg_temp.co('BR2'), 'old_no', '250103', 'loan_amount', 1200, 'interest', 120))))) j;
select count(*) filter (where parent_id is null), string_agg(loan_amount::text || '/' || share_pct, ' ' order by loan_amount desc) filter (where parent_id is not null)
  from loans where imported;
select count(*) from postings where source_type = 'loan';
\echo == its collections: 2 saved, 3 loans given a status, nothing posted (expect 2 | 3 | 0, then ACTIVE 2000 of 3000)
select import_loans_collections(pg_temp.co('MAIN'), jsonb_build_array(
  jsonb_build_object('loan_id', (select j->>'250101' from ids), 'date', '2026-05-11', 'amount', 1000, 'ledger_id', (select id from ledger_accounts where code = 'CASH' and workspace_id = (select workspace_id from companies where code = 'MAIN'))),
  jsonb_build_object('loan_id', (select j->>'250101' from ids), 'date', '2026-05-18', 'amount', 1000, 'ledger_id', (select id from ledger_accounts where code = 'ICICI'))));
select import_loans_finish();
select count(*) from postings where source_type = 'collection';
select old_no, loan_amount, n_dues, dues_total, collected, receipts, status, shares, shares_total from import_loans_verify();
\echo == the imported loan cannot be changed through save_loan (expect ERROR came from the old DOS program)
select save_loan(pg_temp.co('MAIN'), (select (j->>'250101')::uuid from ids), loan_json((select (j->>'250101')::uuid from ids)) || '{"narration":"edit"}'::jsonb, 1);
\echo == an imported collection day cannot be changed (expect ERROR came from the old DOS program)
select save_collections(pg_temp.co('MAIN'), '2026-05-11', '[]', 1);
\echo == a NEW day on the imported loan works and posts (expect a version, then CLOSED)
select save_collections(pg_temp.co('MAIN'), '2026-05-25', jsonb_build_array(jsonb_build_object('loan_id', (select j->>'250101' from ids), 'party_id', (select s->'parties'->>'000100' from st),
  'amount', 1000, 'ledger_id', (select id from ledger_accounts where code = 'CASH' and workspace_id = (select workspace_id from companies where code = 'MAIN')))), 0)->>'version';
select status from loans where id = (select (j->>'250101')::uuid from ids);
\echo == the loan reports see it (expect balance 0, 3 receipts)
select balance, receipts from rpt_loan_status(pg_temp.co('MAIN'), '2026-12-31') where loan_id = (select (j->>'250101')::uuid from ids);
\echo == importing again is refused while a collection typed in the app is on an imported loan (expect ERROR has collections typed in the app)
select pg_temp.start();
select save_collections(pg_temp.co('MAIN'), '2026-05-25', '[]', 1)->>'version';
\echo == then running the import again removes the old one and keeps the customer (expect 0 | 1, then 0 imported loans, 0 collections)
select s->>'parties_new', s->>'parties_updated' from (select pg_temp.start() s) x;
select count(*) from loans where imported;
select count(*) from collections where coll_date in ('2026-05-11', '2026-05-18');
\echo == only the administrator (expect ERROR administrator x2)
set app.uid = '22222222-2222-2222-2222-222222222222';
select pg_temp.start();
select * from import_loans_verify();
reset role;
