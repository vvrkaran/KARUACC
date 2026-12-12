-- Loans (migrations 015 and 016). Run after 05_sample_data.sql.
-- Sample: MAIN is a Common company with branches BR1 and BR2; SF is an Individual company.
set role authenticated;
set app.uid='11111111-1111-1111-1111-111111111111';
\set ON_ERROR_STOP 0

-- helper: a loan body with N equal dues
create or replace function pg_temp.body(p_party text, p_co text, p_date date, p_amt numeric, p_int numeric, p_doc numeric, p_n int, p_pay jsonb, p_shares jsonb default '[]')
returns jsonb language sql as $$
  select jsonb_build_object('party_id', (select id from parties where code = p_party and company_id = (select id from companies where code = p_co)),
    'loan_date', p_date, 'frequency', 'DAYS', 'every_days', 1, 'n_dues', p_n, 'first_due', p_date + 1, 'loan_amount', p_amt, 'interest', p_int, 'documents', p_doc,
    'dues', (select jsonb_agg(jsonb_build_object('due_date', p_date + g, 'amount', case when g = p_n then p_amt - (p_n - 1) * floor(p_amt / p_n) else floor(p_amt / p_n) end) order by g) from generate_series(1, p_n) g),
    'payouts', p_pay, 'shares', p_shares)
$$;

-- 1. Individual company: 10,000 loan, 1,500 interest, 100 documents -> 8,400 paid: 8,000 cash + 400 bank
select (save_loan((select id from companies where code='SF'), null,
  pg_temp.body('P001','SF','2026-06-01',10000,1500,100,100,
    jsonb_build_array(jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH'),'amount',8000),
                      jsonb_build_object('ledger_id',(select id from ledger_accounts where code='ICICI'),'amount',400,'ref','Chq 123456'))), null))->>'loan_no' is not null as sf_saved;
select l.code, sum(p.amount) from postings p join ledger_accounts l on l.id = p.ledger_id
 where p.source_type='loan' and p.company_id=(select id from companies where code='SF') group by l.code order by l.code;
--   expect CASH -8000 (net), DOC -100, ICICI -400, INT -1500, LOAN 10000
select l.code, p.amount, p.narration from postings p join ledger_accounts l on l.id = p.ledger_id
 where p.source_type='loan' and p.company_id=(select id from companies where code='SF') order by p.id;
--   expect: LOAN 10000; CASH -8000; ICICI -400 'Chq 123456 - Loan ..'; CASH -1600; CASH 1500 / INT -1500 'Interest - ..'; CASH 100 / DOC -100 'Documents - ..'

-- 2. same party, same date -> refused
select save_loan((select id from companies where code='SF'), null,
  pg_temp.body('P001','SF','2026-06-01',5000,0,0,10, jsonb_build_array(jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH'),'amount',5000))), null);
--   expect ERROR: ... already has a loan dated 01/06/2026

-- 3. payout does not match the amount to pay -> refused
select save_loan((select id from companies where code='SF'), null,
  pg_temp.body('P002','SF','2026-06-02',5000,500,0,10, jsonb_build_array(jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH'),'amount',5000))), null);
--   expect ERROR: The payment lines add up to 5000, but the amount to pay is 4500 ...

-- 4. Common company without shares -> refused
select save_loan((select id from companies where code='MAIN'), null,
  pg_temp.body('P001','MAIN','2026-06-03',10000,1000,0,10, jsonb_build_array(jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH'),'amount',9000))), null);
--   expect ERROR: Enter the branch percentages

-- 5. Common company, 60 / 40 split, payout 6,001 cash + 3,000 bank (odd rupee shows the rounding)
select (save_loan((select id from companies where code='MAIN'), null,
  pg_temp.body('P001','MAIN','2026-06-03',10001,1000,0,10,
    jsonb_build_array(jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH'),'amount',6001),
                      jsonb_build_object('ledger_id',(select id from ledger_accounts where code='ICICI'),'amount',3000)),
    jsonb_build_array(jsonb_build_object('company_id',(select id from companies where code='BR1'),'pct',60,'loan_amount',6001,'interest',600,'documents',0),
                      jsonb_build_object('company_id',(select id from companies where code='BR2'),'pct',40,'loan_amount',4000,'interest',400,'documents',0))), null))->'shares' as main_shares;
select c.code co, l.code, sum(p.amount) from postings p join ledger_accounts l on l.id = p.ledger_id join companies c on c.id = p.company_id
 where p.source_type='loan' and c.code in ('MAIN','BR1','BR2') group by c.code, l.code order by 1, 2;
--   expect nothing for MAIN; BR1: CASH -3601, ICICI -1800, INT -600, LOAN 6001; BR2: CASH -2400, ICICI -1200, INT -400, LOAN 4000
select c.code, sum(p.amount) balance from postings p join companies c on c.id = p.company_id where p.source_type='loan' group by c.code order by 1;
--   expect every company 0
select count(*) child_loans, count(distinct loan_no) numbers from loans where parent_id is not null;
--   expect 2, 2

-- 6. branch amounts that do not add up -> refused
select save_loan((select id from companies where code='MAIN'), null,
  pg_temp.body('P002','MAIN','2026-06-03',10000,1000,0,10, jsonb_build_array(jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH'),'amount',9000)),
    jsonb_build_array(jsonb_build_object('company_id',(select id from companies where code='BR1'),'pct',60,'loan_amount',6000,'interest',600,'documents',0),
                      jsonb_build_object('company_id',(select id from companies where code='BR2'),'pct',40,'loan_amount',3999,'interest',400,'documents',0))), null);
--   expect ERROR: Branch loan amounts add up to 9999, not 10000

-- 7. edit: change the SF loan to 12,000, keeps the number, version goes up, history kept, postings replaced
select (save_loan((select id from companies where code='SF'), (select id from loans where company_id=(select id from companies where code='SF')),
  pg_temp.body('P001','SF','2026-06-01',12000,1500,100,100,
    jsonb_build_array(jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH'),'amount',10400))), 1))->>'version' as new_version;
select count(*) history_rows from loan_history;
select sum(amount) filter (where amount > 0) sf_debits from postings where source_type='loan' and company_id=(select id from companies where code='SF');
--   expect version 2, 1 history row, debits 13600 (loan 12000 + interest and documents 1600 received back in cash)

-- 8. stale version -> refused
select save_loan((select id from companies where code='SF'), (select id from loans where company_id=(select id from companies where code='SF')),
  pg_temp.body('P001','SF','2026-06-01',12000,1500,100,100, jsonb_build_array(jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH'),'amount',10400))), 1);
--   expect ERROR: This loan was changed by someone else

-- 9. delete: postings and child loans go, history stays
select delete_loan((select id from loans where company_id=(select id from companies where code='MAIN') and parent_id is null), 1);
select count(*) loans_left, (select count(*) from postings where source_type='loan' and company_id in (select id from companies where code in ('BR1','BR2'))) branch_postings,
       (select count(*) from loan_history) history_rows from loans;
--   expect 1 loan left, 0 branch postings, 2 history rows

-- 10. more than 100 dues -> refused
select save_loan((select id from companies where code='SF'), null,
  pg_temp.body('P002','SF','2026-07-01',10100,0,0,101, jsonb_build_array(jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH'),'amount',10100))), null);
--   expect ERROR: More than 100 dues is not allowed (this loan has 101)

-- 11. every month, and every 10 days, are accepted; a bad repeat is refused
select (save_loan((select id from companies where code='SF'), null,
  jsonb_set(jsonb_set(pg_temp.body('P002','SF','2026-07-02',3000,0,0,3, jsonb_build_array(jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH'),'amount',3000))),
    '{frequency}', '"MONTHLY"'), '{every_days}', 'null'), null))->>'frequency' as monthly;
select (save_loan((select id from companies where code='SF'), null,
  jsonb_set(pg_temp.body('P003','SF','2026-07-02',3000,0,0,3, jsonb_build_array(jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH'),'amount',3000))),
    '{every_days}', '10'), null))->>'every_days' as every_10;
select save_loan((select id from companies where code='SF'), null,
  jsonb_set(pg_temp.body('P003','SF','2026-07-03',3000,0,0,3, jsonb_build_array(jsonb_build_object('ledger_id',(select id from ledger_accounts where code='CASH'),'amount',3000))),
    '{every_days}', '0'), null);
--   expect MONTHLY, 10, then ERROR: Enter the number of days between dues
