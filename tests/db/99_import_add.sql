\set ON_ERROR_STOP off
-- Import (old DOS) "Add companies, keep existing" (migration 083). Made-up data only. Run after 05_sample_data.sql.
begin;
set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
create or replace function pg_temp.co(c text) returns uuid language sql as $$ select id from companies where code = c $$;
create or replace function pg_temp.p(w text) returns jsonb language sql as $$
  select jsonb_build_object('confirm', w, 'year', '{"start":"2026-04-01","end":"2027-03-31"}'::jsonb,
    'heads', '{"cash":"1","interest":"3"}'::jsonb,
    'groups', '[{"code":"1","name":"assets","side":"DR","chart":"1"},{"code":"2","name":"Folder Expenses Group","side":"DR","chart":"8"},{"code":"3","name":"Income","side":"CR","chart":"7"}]'::jsonb,
    'accounts', '[{"code":"1","name":"FOLDER CASH","group":"1","kind":"Normal"},{"code":"2","name":"Folder Rent","group":"2","kind":"Normal"},
                  {"code":"3","name":"Folder Interest","group":"3","kind":"Normal"},{"code":"CASH","name":"Folder Capital Odd Code","group":"1","kind":"Normal"},
                  {"code":"4","name":"loan a/c","group":"1","kind":"Normal"}]'::jsonb,
    'companies', '[{"site":"91","name":"Folder Common","code":"FC1","type":"COMMON","opening":[{"code":"1","amount":500},{"code":"CASH","amount":-500}]},
                   {"site":"92","name":"Folder Branch","code":"FC1B1","type":"BRANCH","parent_site":"91","opening":[]}]'::jsonb)
$$;
create temp table before as select (select count(*) from companies) cos, (select count(*) from postings) posts,
  (select count(*) from ledger_accounts) accs, (select count(*) from account_groups) grps, (select string_agg(head_key || '=' || ledger_id, ',' order by head_key) from account_heads) heads;

\echo == wrong confirm word is refused (expect ERROR Type ADD)
savepoint e; select import_add_start(pg_temp.p('CLEAR ALL'));
rollback to e;
\echo == add: 2 groups matched by name (assets, Income), 1 new; 3 accounts matched (Cash and Interest heads, loan a/c), 2 new (expect 1 | 2 | 2 | 3 | 2)
create temp table st as select import_add_start(pg_temp.p('ADD')) s;
select s->>'groups', s->>'groups_matched', s->>'accounts', s->>'accounts_matched', s->>'opening_lines' from st;
\echo == nothing existing removed; 2 companies more; heads unchanged; folder Cash = the existing Cash head (expect t | t | t | t | t)
select (select count(*) from companies) = cos + 2, (select count(*) from postings where company_id not in (pg_temp.co('FC1'), pg_temp.co('FC1B1'))) = posts,
       (select string_agg(head_key || '=' || ledger_id, ',' order by head_key) from account_heads) = heads,
       (select s->'ledgers'->>'1' from st) = (select ledger_id::text from account_heads where head_key = 'cash'),
       (select s->'ledgers'->>'3' from st) = (select ledger_id::text from account_heads where head_key = 'interest')
  from before;
\echo == the new account whose old code was taken gets a free number; the free code is kept (expect t | 2)
select code <> 'CASH' and code ~ '^[0-9]+$' from ledger_accounts where name = 'Folder Capital Odd Code';
select code from ledger_accounts where name = 'Folder Rent';
\echo == companies: Common + its branch, old codes, open year (expect FC1 COMMON 91 | FC1B1 BRANCH 92 t | OPEN)
select code, company_type, old_code from companies where code = 'FC1';
select code, company_type, old_code, parent_id = pg_temp.co('FC1') from companies where code = 'FC1B1';
select status from financial_years where company_id = pg_temp.co('FC1');
\echo == the opening balances by account id (expect 2 rows: 500 and -500)
select (b->>'amount')::numeric from jsonb_array_elements(import_accounts_balances_by_id(array[pg_temp.co('FC1')])) b order by 1;
\echo == adding the same folder again is refused (expect ERROR already in the app)
savepoint e; select import_add_start(pg_temp.p('ADD'));
rollback to e;
\echo == loans, adding: line code 000001 belongs to another line, so the new line has no code; "old route" is matched by name (expect 1, then (none))
reset role; insert into lines (workspace_id, code, name) values ((select workspace_id from companies where code = 'MAIN'), '000001', 'Old Route');
set local role authenticated;
select import_loans_start(jsonb_build_object('confirm', 'IMPORT LOANS', 'mode', 'add', 'companies', jsonb_build_array(pg_temp.co('FC1')),
  'lines', '[{"code":"000001","name":"Folder Route"},{"code":"000002","name":"old route"}]'::jsonb,
  'parties', jsonb_build_array(jsonb_build_object('old_code', '000100', 'company_id', pg_temp.co('FC1'), 'name', 'Folder Borrower', 'line', '000001'))))->>'lines_new';
select coalesce(code, '(none)') from lines where name = 'Folder Route';
\echo == a payout by ledger_id (expect Folder Rent)
create temp table ids as select import_loans_batch(jsonb_build_array(jsonb_build_object('old_no', '7001', 'company_id', pg_temp.co('FC1'),
  'party_id', (select id from parties where company_id = pg_temp.co('FC1') and old_code = '000100'), 'loan_date', '2026-05-04', 'frequency', 'MONTHLY',
  'loan_amount', 1000, 'interest', 0, 'dues', '[["2026-06-04",1000]]'::jsonb,
  'payouts', jsonb_build_array(jsonb_build_object('ledger_code', '2', 'ledger_id', (select s->'ledgers'->>'2' from st), 'amount', 1000))))) j;
select l.name from loan_payouts p join ledger_accounts l on l.id = p.ledger_id where p.loan_id = (select (j->>'7001')::uuid from ids);
\echo == verify for these companies only (expect 7001 | 1)
select old_no from import_loans_verify_in(array[pg_temp.co('FC1')]);
select count(*) from import_loans_verify_in(array[pg_temp.co('FC1')]);
\echo == adding loans again to a company that has loans is refused (expect ERROR already have loans)
savepoint e; select import_loans_start(jsonb_build_object('confirm', 'IMPORT LOANS', 'mode', 'add', 'companies', jsonb_build_array(pg_temp.co('FC1'))));
rollback to e;
rollback;
