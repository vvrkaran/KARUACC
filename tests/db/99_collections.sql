\set ON_ERROR_STOP off
-- made-up data only: Line master and Collections (migration 034). Run straight after 05_sample_data.sql.
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';

-- ---------- Line master ----------
\echo == a line is added (code in capitals) and a customer is put on it; parties.line keeps the name (expect L1 | Line A | Line A)
insert into lines (code, name, description) values ('l1', ' Line A ', 'Tuesday route');
update parties set line_id = (select id from lines where code = 'L1') where code = 'P001' and company_id = (select id from companies where code = 'SF');
select l.code, l.name, p.line from parties p join lines l on l.id = p.line_id where p.code = 'P001' and p.company_id = (select id from companies where code = 'SF');
\echo == renaming the line renames it on the customer (expect Line North)
update lines set name = 'Line North' where code = 'L1';
select line from parties where code = 'P001' and company_id = (select id from companies where code = 'SF');
\echo == the same name twice is refused (expect ERROR duplicate)
insert into lines (name) values ('line north');
\echo == an agent cannot add lines (expect ERROR row-level security)
set app.uid = '22222222-2222-2222-2222-222222222222';
insert into lines (name) values ('Agent line');
set app.uid = '11111111-1111-1111-1111-111111111111';

-- ---------- a loan to collect ----------
create or replace function pg_temp.body(p_co text, p_date date, p_shares jsonb) returns jsonb language sql as $$
  select jsonb_build_object('party_id', (select id from parties where code = 'P001' and company_id = (select id from companies where code = p_co)),
    'loan_date', p_date, 'frequency', 'DAYS', 'every_days', 7, 'n_dues', 3, 'first_due', p_date + 7, 'loan_amount', 3000, 'interest', 300, 'documents', 0,
    'dues', jsonb_build_array(jsonb_build_object('due_date', p_date + 7, 'amount', 1000), jsonb_build_object('due_date', p_date + 14, 'amount', 1000),
                              jsonb_build_object('due_date', p_date + 21, 'amount', 1000)),
    'payouts', jsonb_build_array(jsonb_build_object('ledger_id', (select id from ledger_accounts where code = 'CASH'), 'amount', 2700)),
    'shares', p_shares)
$$;
create temp table cl as select (save_loan((select id from companies where code = 'SF'), null, pg_temp.body('SF', '2026-08-01', '[]'), null)->>'id')::uuid id;
create or replace function pg_temp.line(p_amt numeric, p_acc text) returns jsonb language sql as $$
  select jsonb_build_object('loan_id', (select id from cl), 'amount', p_amt, 'ledger_id', (select id from ledger_accounts where code = p_acc), 'narration', 'test')
$$;

\echo == the day starts empty, the loan is offered with nothing paid (expect 0 | 0 | 1 | 0)
select c->>'version', jsonb_array_length(c->'lines'), jsonb_array_length(c->'loans'), c->'loans'->0->>'paid'
  from (select collection_context((select id from companies where code = 'SF'), '2026-08-08') c) x;
\echo == two receipts, cash and bank: posted as day totals (expect CASH 1000 | COLL -1500 | ICICI 500)
select save_collections((select id from companies where code = 'SF'), '2026-08-08', jsonb_build_array(pg_temp.line(1000, 'CASH'), pg_temp.line(500, 'ICICI')), 0)->>'version';
select l.code, sum(p.amount), min(p.narration) from postings p join ledger_accounts l on l.id = p.ledger_id
 where p.source_type = 'collection' group by l.code order by 1;
\echo == another day sees 1500 paid (expect 1500)
select collection_context((select id from companies where code = 'SF'), '2026-08-15')->'loans'->0->>'paid';
\echo == an old version is refused (expect ERROR changed by someone else)
select save_collections((select id from companies where code = 'SF'), '2026-08-08', jsonb_build_array(pg_temp.line(1000, 'CASH')), 0);
\echo == more than the loan balance is ALLOWED since migration 076 (expect a saved day; the loan CLOSED)
select save_collections((select id from companies where code = 'SF'), '2026-08-15', jsonb_build_array(pg_temp.line(2600, 'CASH')), 0) is not null;
select status from loans where id = (select loan_id from collections where coll_date = '2026-08-15' and company_id = (select id from companies where code = 'SF'));
\echo == ... and removed again (expect the loan ACTIVE)
select save_collections((select id from companies where code = 'SF'), '2026-08-15', '[]'::jsonb, 1) is not null;
select string_agg(distinct status, ',') from loans where company_id = (select id from companies where code = 'SF') and parent_id is null and exists (select 1 from collections c where c.loan_id = loans.id);
\echo == part rupees, a non-bank account, a date before the loan are refused (expect ERROR x3)
select save_collections((select id from companies where code = 'SF'), '2026-08-15', jsonb_build_array(pg_temp.line(10.5, 'CASH')), 0);
select save_collections((select id from companies where code = 'SF'), '2026-08-15', jsonb_build_array(pg_temp.line(100, 'EXP')), 0);
select save_collections((select id from companies where code = 'SF'), '2026-07-15', jsonb_build_array(pg_temp.line(100, 'CASH')), 0);
\echo == the rest closes the loan (expect CLOSED), and it is no longer offered on a later day (expect 0)
select save_collections((select id from companies where code = 'SF'), '2026-08-15', jsonb_build_array(pg_temp.line(1500, 'CASH')), 0)->>'version';
select status from loans where id = (select id from cl);
select jsonb_array_length(collection_context((select id from companies where code = 'SF'), '2026-08-22')->'loans');
\echo == the loan with collections: no delete, no amount below what was collected (expect ERROR x2)
select delete_loan((select id from cl), (select version from loans where id = (select id from cl)));
\echo == a loan with only a POST-DATED collection cannot be deleted, the message says so (expect ERROR ... (post-dated)); after the day is cleared it can (expect 0)
create temp table pd as select (save_loan((select id from companies where code = 'SF'), null, pg_temp.body('SF', '2026-09-01', '[]'), null)->>'id')::uuid id;
select save_collections((select id from companies where code = 'SF'), current_date + 30,
  jsonb_build_array(jsonb_build_object('loan_id', (select id from pd), 'amount', 100, 'ledger_id', (select id from ledger_accounts where code = 'CASH'))), 0) is not null;
select delete_loan((select id from pd), (select version from loans where id = (select id from pd)));
select save_collections((select id from companies where code = 'SF'), current_date + 30, '[]'::jsonb,
  (select version from collection_days where company_id = (select id from companies where code = 'SF') and coll_date = current_date + 30)) is not null;
select delete_loan((select id from pd), (select version from loans where id = (select id from pd)));
select count(*) from loans where id = (select id from pd);
reset role;
update loans set loan_amount = 2000 where id = (select id from cl);
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == removing the second day makes it active again and removes its postings (expect ACTIVE | 1500)
select save_collections((select id from companies where code = 'SF'), '2026-08-15', '[]', 1);
select status, (select -sum(amount) from postings p join ledger_accounts l on l.id = p.ledger_id where p.source_type = 'collection' and l.code = 'COLL') from loans where id = (select id from cl);
\echo == someone without a role cannot save (expect ERROR not allowed)
set app.uid = '44444444-4444-4444-4444-444444444444';
select save_collections((select id from companies where code = 'SF'), '2026-08-22', jsonb_build_array(pg_temp.line(100, 'CASH')), 0);
set app.uid = '11111111-1111-1111-1111-111111111111';

-- ---------- Common company: full in MAIN, by share in the branches ----------
\echo == 1001 collected on a 60 / 40 loan (expect BR1 CASH 601 COLL -601 | BR2 CASH 400 COLL -400 | MAIN CASH 1001 COLL -1001)
create temp table cm as select (save_loan((select id from companies where code = 'MAIN'), null, pg_temp.body('MAIN', '2026-08-01', jsonb_build_array(
  jsonb_build_object('company_id', (select id from companies where code = 'BR1'), 'pct', 60, 'loan_amount', 1800, 'interest', 180, 'documents', 0),
  jsonb_build_object('company_id', (select id from companies where code = 'BR2'), 'pct', 40, 'loan_amount', 1200, 'interest', 120, 'documents', 0))), null)->>'id')::uuid id;
select save_collections((select id from companies where code = 'MAIN'), '2026-08-08',
  jsonb_build_array(jsonb_build_object('loan_id', (select id from cm), 'amount', 1001, 'ledger_id', (select id from ledger_accounts where code = 'CASH'))), 0)->>'version';
select c.code co, l.code acc, sum(p.amount) from postings p join ledger_accounts l on l.id = p.ledger_id join companies c on c.id = p.company_id
 where p.source_type = 'collection' and p.source_id like (select id from companies where code = 'MAIN')::text || '|%' group by 1, 2 order by 1, 2;
\echo == a branch has no collections (expect ERROR branch)
select save_collections((select id from companies where code = 'BR1'), '2026-08-08', '[]', 0);
reset role;
