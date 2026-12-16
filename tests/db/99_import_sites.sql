\set ON_ERROR_STOP off
-- made-up data only (migration 033). Run straight after 05_sample_data.sql.
-- 1. a Common company's loan is posted in full in the Common company AND in each branch by its share
-- 2. the import creates the Common company, its branches and a company on its own from the old sites (SITEMAS)
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == Common loan 10000 (interest 1000, documents 100) shared 50 / 50 (expect MAIN LOAN 10000 | BR1 LOAN 5000 | BR2 LOAN 5000)
create temp table f1 as select (save_loan((select id from companies where code = 'MAIN'), null, jsonb_build_object(
  'party_id', (select id from parties where code = 'P001' and company_id = (select id from companies where code = 'MAIN')),
  'loan_date', '2026-07-10', 'frequency', 'DAYS', 'every_days', 7, 'n_dues', 2, 'first_due', '2026-07-17', 'loan_amount', 10000, 'interest', 1000, 'documents', 100,
  'dues', jsonb_build_array(jsonb_build_object('due_date', '2026-07-17', 'amount', 5000), jsonb_build_object('due_date', '2026-07-24', 'amount', 5000)),
  'payouts', jsonb_build_array(jsonb_build_object('ledger_id', (select id from ledger_accounts where code = 'CASH'), 'amount', 8900)),
  'shares', jsonb_build_array(
    jsonb_build_object('company_id', (select id from companies where code = 'BR1'), 'pct', 50, 'loan_amount', 5000, 'interest', 500, 'documents', 50),
    jsonb_build_object('company_id', (select id from companies where code = 'BR2'), 'pct', 50, 'loan_amount', 5000, 'interest', 500, 'documents', 50))), null)->>'id') id;
select c.code co, l.code acc, sum(p.amount) from postings p join ledger_accounts l on l.id = p.ledger_id join companies c on c.id = p.company_id
 where p.source_type = 'loan' and p.source_id = (select id from f1) and l.code in ('LOAN', 'INT') group by 1, 2 order by 1, 2;
\echo == the part in each company balances (expect 3 rows, all 0.00)
select c.code co, sum(p.amount) from postings p join companies c on c.id = p.company_id
 where p.source_type = 'loan' and p.source_id = (select id from f1) group by 1 order by 1;
\echo == the branches together hold the same as the Common company (expect t)
select (select sum(amount) from postings p join ledger_accounts l on l.id = p.ledger_id where p.source_id = (select id from f1) and l.code = 'LOAN' and p.company_id = (select id from companies where code = 'MAIN'))
     = (select sum(amount) from postings p join ledger_accounts l on l.id = p.ledger_id where p.source_id = (select id from f1) and l.code = 'LOAN' and p.company_id <> (select id from companies where code = 'MAIN')) same;

\echo == import: old site 1 = Common, 3 and 5 its branches, 8 on its own (accounts only)
create temp table i1 as select import_accounts_start($J${
  "confirm":"CLEAR ALL", "year":{"start":"2026-04-01","end":"2027-03-31"}, "heads":{"cash":"1"},
  "groups":[{"code":"30","name":"BANK AND CASH","side":"DR","chart":"1"}],
  "accounts":[{"code":"1","name":"CASH A/C","group":"30","kind":"Normal"}],
  "companies":[{"site":"1","name":"Old Common","code":"C1","type":"COMMON","opening":[{"code":"1","amount":100}]},
               {"site":"3","name":"Old Branch A","code":"C1B1","type":"BRANCH","parent_site":"1","opening":[{"code":"1","amount":60}]},
               {"site":"5","name":"Old Branch B","code":"C1B2","type":"BRANCH","parent_site":"1","opening":[{"code":"1","amount":40}]},
               {"site":"8","name":"Old Own","code":"I1","type":"INDIVIDUAL","business":"ACCOUNTS"}]}$J$::jsonb) r;
grant select on i1 to authenticated;
\echo == (expect C1 COMMON LOANS site 1 t | C1B1 BRANCH of C1 site 3 | C1B2 BRANCH of C1 site 5 | I1 INDIVIDUAL ACCOUNTS site 8 f; every one has the year)
select c.code, c.company_type, c.business, p.code parent, c.old_code, c.show_mediator,
       exists (select 1 from financial_years y where y.company_id = c.id and y.start_date = '2026-04-01') has_year
  from companies c left join companies p on p.id = c.parent_id where c.code in ('C1', 'C1B1', 'C1B2', 'I1') order by c.code;
\echo == opening balances went to each company (expect C1 100 | C1B1 60 | C1B2 40)
select c.code, sum(p.amount) from postings p join companies c on c.id = p.company_id where p.source_type = 'opening' and c.code like 'C1%' group by 1 order by 1;
\echo == a branch of a site that is not imported is refused (expect ERROR ... branch of site 9 ...)
select import_accounts_start($J${"confirm":"CLEAR ALL","year":{"start":"2026-04-01","end":"2027-03-31"},"groups":[],"accounts":[],
  "companies":[{"site":"4","name":"Lost","code":"C9B1","type":"BRANCH","parent_site":"9"}]}$J$::jsonb);
\echo == an existing branch chosen under another Common company is refused (expect ERROR ... not a branch company of the chosen common company)
select import_accounts_start(jsonb_build_object('confirm','CLEAR ALL','year',jsonb_build_object('start','2026-04-01','end','2027-03-31'),'groups','[]'::jsonb,'accounts','[]'::jsonb,
  'companies', jsonb_build_array(jsonb_build_object('site','1','id',(select id from companies where code = 'MAIN'),'type','COMMON'),
                                 jsonb_build_object('site','3','id',(select id from companies where code = 'C1B1'),'type','BRANCH','parent_site','1'))));
reset role;
