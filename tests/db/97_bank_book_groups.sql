\set ON_ERROR_STOP off
-- made-up data only: bank books follow account groups (migration 026)
-- set-up as the database owner: the sample "Bank Accounts" group (ICICI) also gets HDFC
insert into ledger_accounts (code, name, nature) select 'HDFC','HDFC Bank','Asset' where not exists (select 1 from ledger_accounts where code='HDFC');
update ledger_accounts set group_id = (select id from account_groups where name='Bank Accounts') where code = 'HDFC';
insert into bank_book_groups (group_id) select id from account_groups where name='Bank Accounts' on conflict do nothing;
select bank_kind_sync();
create temp table ids as select (select id from companies where code='MAIN') main,
  (select id from ledger_accounts where code='CASH') cash,(select id from ledger_accounts where code='EXP') exp,
  (select id from ledger_accounts where code='ICICI') icici,(select id from ledger_accounts where code='HDFC') hdfc,
  (select id from account_groups where name='Bank Accounts') gbank,(select id from account_groups where name='Assets') gassets,
  (select id from account_groups where name='Expenses') gexp;
grant select on ids to authenticated;
set role authenticated; set app.uid='11111111-1111-1111-1111-111111111111';

\echo == the ticked group (expect Bank Accounts); HDFC, ICICI are Bank
select g.name from bank_book_groups b join account_groups g on g.id = b.group_id;
select code, kind from ledger_accounts where kind = 'Bank' order by code;

\echo == a new account in Bank Accounts is a bank book at once, whatever kind is sent (expect Bank)
insert into ledger_accounts (code, name, group_id, kind) values ('SBI', 'SBI Savings', (select gbank from ids), 'Normal');
select kind from ledger_accounts where code = 'SBI';
\echo == kind cannot be set by hand (expect Normal for Office expenses)
update ledger_accounts set kind = 'Bank' where code = 'EXP';
select kind from ledger_accounts where code = 'EXP';

\echo == add Assets as a bank book group: Petty cash, Collection, Loan become Bank, the Cash head stays Normal
select set_bank_book_groups(array[(select gbank from ids),(select gassets from ids)]);
select code, kind from ledger_accounts where code in ('CASH','PETTY','COLL','LOAN') order by code;

\echo == a Bank book entry on ICICI, then try to untick Bank Accounts (expect ERROR naming ICICI Bank)
select (save_voucher((select main from ids),'2026-11-03',(select icici from ids),'BANK',jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',500,'narration','Bank charges','splits',jsonb_build_array(jsonb_build_object('company_id',(select id from companies where code='BR1'),'ledger_id',(select exp from ids),'amount',500)))),0))->>'version' v;
select set_bank_book_groups(array[(select gassets from ids)]);
\echo == moving ICICI to another group is refused too (expect ERROR)
update ledger_accounts set group_id = (select gexp from ids) where code = 'ICICI';
select kind, (select name from account_groups where id = group_id) from ledger_accounts where code = 'ICICI';

\echo == back to Bank Accounts only: Petty cash etc. are Normal again, SBI (no entries) stays Bank
select set_bank_book_groups(array[(select gbank from ids)]);
select code, kind from ledger_accounts where kind = 'Bank' order by code;

\echo == a user who is not admin / manager may not change the groups (expect ERROR)
set app.uid='33333333-3333-3333-3333-333333333333';
select set_bank_book_groups(array[]::uuid[]);
\echo == nor write the table directly (expect ERROR or 0 rows)
insert into bank_book_groups (group_id) values ((select gexp from ids));
set app.uid='11111111-1111-1111-1111-111111111111';
select count(*) groups_now from bank_book_groups;
reset role;
