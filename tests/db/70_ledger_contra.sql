\set ON_ERROR_STOP off
-- made-up data only: the ledger shows the other account and cv / bv / jv
create temp table ids as select (select id from companies where code='MAIN') main,(select id from ledger_accounts where code='CASH') cash,(select id from ledger_accounts where code='ICICI') bank,(select id from ledger_accounts where code='INT') inc,(select id from ledger_accounts where code='EXP') exp,(select id from ledger_accounts where code='DOC') doc;
grant select on ids to authenticated;
set role authenticated; set app.uid='11111111-1111-1111-1111-111111111111';
select (save_voucher((select main from ids),'2026-12-01',(select cash from ids),'CASH',jsonb_build_array(
  jsonb_build_object('direction','IN','ledger_id',(select inc from ids),'amount',1000),
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',300),
  jsonb_build_object('direction','OUT','ledger_id',(select doc from ids),'amount',300)),0))->>'version' cash_v;
select (save_voucher((select main from ids),'2026-12-02',(select bank from ids),'BANK',jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',50,'narration','chq 1')),0))->>'version' bank_v;
\echo == expense ledger: expect cv Cash 300 then bv ICICI Bank 50
select r->>'date' dt, r->>'vtype' vt, r->>'contra' contra, r->>'dr' dr, r->>'cr' cr from jsonb_array_elements((rpt_ledger((select main from ids),(select exp from ids),'2026-12-01','2026-12-31',false))->'rows') r;
\echo == cash ledger: expect contras Interest income (dr 1000), Office expenses and Documents income (cr 300 each, one each)
select r->>'vtype' vt, r->>'contra' contra, r->>'dr' dr, r->>'cr' cr from jsonb_array_elements((rpt_ledger((select main from ids),(select cash from ids),'2026-12-01','2026-12-01',false))->'rows') r order by 2;
\echo == bank ledger: expect bv Office expenses 50
select r->>'vtype' vt, r->>'contra' contra, r->>'cr' cr from jsonb_array_elements((rpt_ledger((select main from ids),(select bank from ids),'2026-12-01','2026-12-31',false))->'rows') r;
reset role;
