\set ON_ERROR_STOP off
-- made-up data only: a new branch added without dates takes them from its Common company (migration 031)
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == add a branch with no dates, read it back like the app (expect BRX | BRANCH | same dates as MAIN | t)
insert into companies (code, name, company_type, parent_id, order_no)
values ('BRX', 'Branch X', 'BRANCH', (select id from companies where code = 'MAIN'), 1)
returning code, company_type, begin_date, end_date,
  (begin_date, end_date) = (select begin_date, end_date from companies where code = 'MAIN') same_as_main;
\echo == it has its financial year(s), like its Common company (expect t)
select count(*) >= 1 has_years from financial_years where company_id = (select id from companies where code = 'BRX');
\echo == a non-branch still needs its dates (expect ERROR null value)
insert into companies (code, name, company_type) values ('NOD', 'No dates', 'INDIVIDUAL');
reset role;
