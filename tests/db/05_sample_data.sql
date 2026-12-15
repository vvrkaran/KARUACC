-- Optional SAMPLE data for testing only.
-- Run after 1_FINAL_database_script.sql, and after you have signed up once.
-- Do NOT run on a database that already has your own data.

-- Companies: one Common company with two Branches, and one Individual company
insert into companies (code, name, company_type, begin_date, end_date, order_no) values
  ('MAIN','Main Company 26-27','COMMON','2026-04-01','2027-03-31',1),
  ('SF','Second Finance 26-27','INDIVIDUAL','2026-04-01','2027-03-31',2)
on conflict (workspace_id, code) do nothing;
insert into companies (code, name, company_type, parent_id, begin_date, end_date, order_no)
select x.code, x.name, 'BRANCH', (select id from companies where code='MAIN'), '2026-04-01','2027-03-31', x.o
from (values ('BR1','Branch One',1),('BR2','Branch Two',2)) as x(code,name,o)
on conflict (workspace_id, code) do nothing;

-- Ledger master: ONE list for all companies
insert into ledger_accounts (code, name, nature, kind) values
  ('CASH','Cash','Asset','Normal'),
  ('ICICI','ICICI Bank','Asset','Bank'),
  ('PETTY','Petty cash','Asset','Normal'),
  ('LOAN','Loan A/c','Asset','Normal'),
  ('COLL','Collection A/c','Asset','Normal'),
  ('INT','Interest income','Income','Normal'),
  ('DOC','Documents income','Income','Normal'),
  ('EXP','Office expenses','Expense','Normal')
on conflict (workspace_id, lower(name)) do nothing;

-- Bank books follow account groups (migration 026): ICICI sits in a "Bank Accounts" group that is ticked as a bank book group
insert into account_groups (name, statement, normal_side, chart_line_id)
  select 'Bank Accounts','BS','DR',(select id from chart_lines where code='1') where not exists (select 1 from account_groups where name='Bank Accounts');
update ledger_accounts set group_id = (select id from account_groups where name='Bank Accounts') where code = 'ICICI';
insert into bank_book_groups (group_id) select id from account_groups where name='Bank Accounts' on conflict do nothing;
select bank_kind_sync();

-- Parties belong to one company (branches have none)
insert into parties (company_id, code, name, phone, area, line)
select (select id from companies where code = x.co), x.code, x.name, x.phone, x.area, x.line
from (values
  ('MAIN','P001','Ravi Kumar','9000000001','Mylapore','Line 4'),
  ('MAIN','P002','Meena Devi','9000000002','T Nagar','Line 2'),
  ('MAIN','P003','Suresh Babu','9000000003','Adyar','Line 1'),
  ('SF','P001','Lakshmi Narayanan','9000000004','Velachery','Line 3'),
  ('SF','P002','Mohammed Ismail','9000000005','Triplicane','Line 2'),
  ('SF','P003','Anitha Rajan','9000000006','Guindy','Line 1')
) as x(co,code,name,phone,area,line)
on conflict do nothing;

-- Standard account heads: ONE set for all companies (branches too)
insert into account_heads (head_key, ledger_id)
select h.k, (select l.id from ledger_accounts l where l.code = h.code)
from (values ('cash','CASH'),('loan','LOAN'),('interest','INT'),('documents','DOC'),('collections','COLL')) as h(k,code)
on conflict (workspace_id, head_key) do nothing;
