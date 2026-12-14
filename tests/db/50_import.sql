-- Import from the old DOS accounts files (migration 018). Run after 05_sample_data.sql (and 30_loans.sql to see the clearing).
-- Made-up data only. The real import runs from Settings > Import (old DOS) in the app.
\set ON_ERROR_STOP 0
set role authenticated;

-- 1. a non-admin is refused
set app.uid='22222222-2222-2222-2222-222222222222';
select import_accounts_start('{}'::jsonb);                 -- expect ERROR: Only the administrator can import
set app.uid='11111111-1111-1111-1111-111111111111';
-- 2. without the confirmation nothing happens
select import_accounts_start('{"year":{"start":"2026-04-01","end":"2027-03-31"}}'::jsonb);   -- expect ERROR: Type CLEAR ALL ...

-- 3. clear and import: 2 groups, 3 accounts, one new company with opening balances
create temp table imp as select import_accounts_start($J${
  "confirm":"CLEAR ALL", "year":{"start":"2026-04-01","end":"2027-03-31"}, "heads":{"cash":"1"},
  "groups":[{"code":"30","name":"BANK AND CASH","side":"DR","chart":"1"},{"code":"6","name":"EXPENSES","side":"DR","chart":"8"}],
  "accounts":[{"code":"1","name":"CASH A/C","group":"30","kind":"Normal"},{"code":"9","name":"TEST BANK","group":"30","kind":"Bank"},
              {"code":"31","name":"TEA","group":"6","kind":"Normal"}],
  "companies":[{"site":"22","name":"Import Test","code":"IMPT","opening":[{"code":"1","amount":500},{"code":"9","amount":1000.50}]}]}$J$::jsonb) r;
grant select on imp to authenticated;
select r->'groups' groups, r->'accounts' accounts, r->'opening_lines' opening from imp;      -- expect 2 | 3 | 2
select count(*) loans_left from loans;                                                       -- expect 0
select count(*) old_accounts_left from ledger_accounts where code not in ('1','9','31');      -- expect 0

-- 4. vouchers: cash paid for tea, money taken from the bank into cash
select import_accounts_vouchers((select (r->'companies'->>'22')::uuid from imp), jsonb_build_array(
  jsonb_build_object('date','2026-08-05','header',(select r->'ledgers'->>'1' from imp),'mode','CASH','book','CASH A/C','lines',
    jsonb_build_array(jsonb_build_object('direction','OUT','ledger_id',(select r->'ledgers'->>'31' from imp),'amount',5,'narration','Tea'),
                      jsonb_build_object('direction','IN','ledger_id',(select r->'ledgers'->>'9' from imp),'amount',200,'narration','from bank'))))) saved;   -- expect 1
select x->>'code' code, x->>'amount' amount from jsonb_array_elements(import_accounts_balances()) x order by 1;
--   expect 1 = 695 (500 - 5 + 200), 31 = 5, 9 = 800.5 (1000.50 - 200)

-- 5. a new company with a code that already exists is refused (and nothing is cleared)
select import_accounts_start($J${"confirm":"CLEAR ALL","year":{"start":"2026-04-01","end":"2027-03-31"},"groups":[],"accounts":[],
  "companies":[{"site":"22","name":"Again","code":"IMPT"}]}$J$::jsonb);      -- expect ERROR: A company with the code IMPT already exists ...
select count(*) still_there from vouchers;                                    -- expect 1
reset role;
