\set ON_ERROR_STOP off
-- made-up data only: the year's opening balance goes into the ledger's "Opening balance" row, not into the lines
create temp table ids as select (select id from companies where code='MAIN') main,(select id from ledger_accounts where code='CASH') cash,(select id from ledger_accounts where code='EXP') exp,
  (select id from financial_years where company_id=(select id from companies where code='MAIN') and start_date='2026-04-01') y1;
grant select on ids to authenticated;
set role authenticated; set app.uid='11111111-1111-1111-1111-111111111111';
select set_opening_line((select main from ids),(select y1 from ids),(select exp from ids),-25000) is not null as opening_set;
\echo == ledger from the year start: expect opening -25000, no lines, closing -25000
select r->'opening' opening, jsonb_array_length(r->'rows') lines, r->'closing' closing
  from (select rpt_ledger((select main from ids),(select exp from ids),'2026-04-01','2026-12-31',false) r) t;
\echo == ledger from a later date: expect the same opening -25000
select r->'opening' opening, jsonb_array_length(r->'rows') lines
  from (select rpt_ledger((select main from ids),(select exp from ids),'2026-10-01','2026-12-31',false) r) t;
\echo == a voucher on the year start day still shows as a line (expect opening -25000, 1 line, closing -24000)
select (save_voucher((select main from ids),'2026-04-01',(select cash from ids),'CASH',jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',1000)),0))->>'version' v;
select r->'opening' opening, jsonb_array_length(r->'rows') lines, r->'rows'->0->>'type' line_type, r->'closing' closing
  from (select rpt_ledger((select main from ids),(select exp from ids),'2026-04-01','2026-12-31',false) r) t;
reset role;
