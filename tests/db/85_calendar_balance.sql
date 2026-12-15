\set ON_ERROR_STOP off
-- made-up data only: closing balance of one account at the end of each day (Dashboard calendar)
create temp table ids as select (select id from companies where code='MAIN') main,(select id from ledger_accounts where code='CASH') cash,(select id from ledger_accounts where code='INT') inc,(select id from ledger_accounts where code='EXP') exp;
grant select on ids to authenticated;
set role authenticated; set app.uid='11111111-1111-1111-1111-111111111111';
create temp table before as select coalesce((select closing from rpt_day_balances((select main from ids),(select cash from ids),'2026-11-01','2026-11-01') ),0) v;
select (save_voucher((select main from ids),'2026-11-03',(select cash from ids),'CASH',jsonb_build_array(
  jsonb_build_object('direction','IN','ledger_id',(select inc from ids),'amount',1000),
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',300)),0))->>'version' v1;
select (save_voucher((select main from ids),'2026-11-05',(select cash from ids),'CASH',jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',100)),0))->>'version' v2;
\echo == Cash: expect +0 on 01-02/11, +700 on 03-04/11, +600 from 05/11 (relative to the balance before)
select day, closing - (select v from before) as change from rpt_day_balances((select main from ids),(select cash from ids),'2026-11-01','2026-11-06');
\echo == Interest income from the year start: expect -1000 from 03/11
select day, closing from rpt_day_balances((select main from ids),(select inc from ids),'2026-11-02','2026-11-03');
\echo == more than two months (expect ERROR)
select count(*) from rpt_day_balances((select main from ids),(select cash from ids),'2026-01-01','2026-12-31');
\echo == user without access (expect ERROR)
set app.uid='22222222-2222-2222-2222-222222222222';
select count(*) from rpt_day_balances((select main from ids),(select cash from ids),'2026-11-01','2026-11-30');
reset role;
