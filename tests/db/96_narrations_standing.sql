\set ON_ERROR_STOP off
-- made-up data only: narration suggestions and standing entries
create temp table ids as select (select id from companies where code='MAIN') main,(select id from companies where code='SF') sf,
  (select id from ledger_accounts where code='CASH') cash,(select id from ledger_accounts where code='EXP') exp,(select id from ledger_accounts where code='ICICI') icici;
grant select on ids to authenticated;
set role authenticated; set app.uid='11111111-1111-1111-1111-111111111111';

\echo == narrations: two days of Expenses lines, then suggestions (expect "Tea for staff" first, then "Office cleaning")
select (save_voucher((select main from ids),'2026-11-02',(select cash from ids),'CASH',jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',300,'narration','Office cleaning')),0))->>'version' v1;
select (save_voucher((select main from ids),'2026-11-05',(select cash from ids),'CASH',jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',120,'narration','Tea for staff'),
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',80,'narration','Tea for staff')),0))->>'version' v2;
select narration, pinned from narration_suggestions((select main from ids),(select exp from ids));
\echo == pin "Rent for {month}": expect it first and pinned; pinning twice is fine
select narration_pin((select exp from ids),'Rent for {month}',true);
select narration_pin((select exp from ids),'Rent for {month}',true);
select narration, pinned from narration_suggestions((select main from ids),(select exp from ids));
\echo == another company sees only the pin (expect 1 row)
select count(*) from narration_suggestions((select sf from ids),(select exp from ids));
\echo == unpin: expect 2 rows, none pinned
select narration_pin((select exp from ids),'Rent for {month}',false);
select count(*) rows, count(*) filter (where pinned) pinned from narration_suggestions((select main from ids),(select exp from ids));

\echo == standing entries: rent on day 31 every month (short months take the last day), EMI every 15 days from 2026-12-01
insert into standing_entries(company_id,name,mode,ledger_id,direction,amount,narration,freq,day_of_month,start_date)
  values ((select main from ids),'Shop rent','CASH',(select exp from ids),'OUT',15000,'Rent for {month}','MONTHLY',31,'2026-10-15');
insert into standing_entries(company_id,name,mode,bank_id,ledger_id,direction,amount,freq,every_days,start_date,end_date)
  values ((select main from ids),'Vehicle EMI','BANK',(select icici from ids),(select exp from ids),'OUT',4500,'DAYS',15,'2026-12-01','2027-01-10');
\echo == a bank entry without a bank is refused (expect ERROR standing_bank)
insert into standing_entries(company_id,name,mode,ledger_id,amount,start_date) values ((select main from ids),'Bad','BANK',(select exp from ids),10,'2026-12-01');
\echo == due Oct 2026 - Feb 2027: rent 31/10, 30/11, 31/12, 31/01, 28/02; EMI 01/12, 16/12, 31/12 (2027-01-15 is after the end date)
select due_date, name, mode, amount, narration, status from standing_due((select main from ids),'2026-10-01','2027-02-28');
\echo == mark rent 30/11 posted and EMI 16/12 skipped, then list December-ish statuses
select standing_mark((select main from ids), jsonb_build_array(
  jsonb_build_object('id',(select id from standing_entries where name='Shop rent'),'date','2026-11-30')),'POSTED');
select standing_mark((select main from ids), jsonb_build_array(
  jsonb_build_object('id',(select id from standing_entries where name='Vehicle EMI'),'date','2026-12-16')),'SKIPPED');
select due_date, name, status from standing_due((select main from ids),'2026-11-01','2026-12-31');
\echo == undo the skip (expect status empty again for 16/12)
select standing_mark((select main from ids), jsonb_build_array(
  jsonb_build_object('id',(select id from standing_entries where name='Vehicle EMI'),'date','2026-12-16')),'');
select due_date, name, status from standing_due((select main from ids),'2026-12-16','2026-12-16');
\echo == marking from another company is refused (expect ERROR not in this company)
select standing_mark((select sf from ids), jsonb_build_array(
  jsonb_build_object('id',(select id from standing_entries where name='Shop rent'),'date','2026-12-31')),'POSTED');
\echo == a user without access (the second test user) may neither mark nor change the template (expect ERROR, then 0 rows)
set app.uid='22222222-2222-2222-2222-222222222222';
select standing_mark((select main from ids), jsonb_build_array(
  jsonb_build_object('id',(select id from standing_entries where name='Shop rent'),'date','2026-12-31')),'POSTED');
update standing_entries set amount = 1 where name = 'Shop rent';
select count(*) suggestions_expect_0 from narration_suggestions((select main from ids),(select exp from ids));
reset role;
\echo == the template is unchanged (expect 15000.00)
select amount from standing_entries where name = 'Shop rent';
