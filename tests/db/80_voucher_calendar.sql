\set ON_ERROR_STOP off
-- made-up data only: the calendar counts cash and bank voucher lines per day
create temp table ids as select (select id from companies where code='MAIN') main,(select id from ledger_accounts where code='CASH') cash,(select id from ledger_accounts where code='ICICI') bank,(select id from ledger_accounts where code='INT') inc,(select id from ledger_accounts where code='EXP') exp;
grant select on ids to authenticated;
set role authenticated; set app.uid='11111111-1111-1111-1111-111111111111';
select (save_voucher((select main from ids),'2026-11-03',(select cash from ids),'CASH',jsonb_build_array(
  jsonb_build_object('direction','IN','ledger_id',(select inc from ids),'amount',1000),
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',300)),0))->>'version' v1;
select (save_voucher((select main from ids),'2026-11-03',(select bank from ids),'BANK',jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',50)),0))->>'version' v2;
\echo == expect 03/11: Cash (not Bank) 2 lines 1000 / 300, ICICI Bank (Bank) 1 line 0 / 50
select vdate, book_name, book_kind, lines, received, paid from rpt_voucher_days((select main from ids),'2026-11-01','2026-11-30',false);
\echo == more than two months (expect ERROR)
select count(*) from rpt_voucher_days((select main from ids),'2026-01-01','2026-12-31',false);
\echo == user without access (expect ERROR)
set app.uid='22222222-2222-2222-2222-222222222222';
select count(*) from rpt_voucher_days((select main from ids),'2026-11-01','2026-11-30',false);
reset role;
