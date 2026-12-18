\set ON_ERROR_STOP off
create temp table ids as select (select id from companies where code='MAIN') main,(select id from companies where code='BR1') br1,(select id from ledger_accounts where code='CASH') cash,(select id from ledger_accounts where code='INT') inc,(select id from ledger_accounts where code='EXP') exp,(select id from ledger_accounts where code='LOAN') loan;
grant select on ids to authenticated;
set role authenticated; set app.uid='11111111-1111-1111-1111-111111111111';
select (save_voucher((select main from ids),'2026-12-10',(select cash from ids),'CASH',jsonb_build_array(jsonb_build_object('direction','IN','ledger_id',(select inc from ids),'amount',1000,'splits',jsonb_build_array(jsonb_build_object('company_id',(select br1 from ids),'ledger_id',(select loan from ids),'amount',1000))),jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',300,'splits',jsonb_build_array(jsonb_build_object('company_id',(select br1 from ids),'ledger_id',(select loan from ids),'amount',300)))),0))->>'version' v;
select repost_source((select main from ids),'loan','L1','2026-12-11',jsonb_build_array(jsonb_build_object('ledger_id',(select loan from ids),'amount',500),jsonb_build_object('ledger_id',(select cash from ids),'amount',-500),jsonb_build_object('company_id',(select br1 from ids),'ledger_id',(select loan from ids),'amount',200),jsonb_build_object('company_id',(select br1 from ids),'ledger_id',(select cash from ids),'amount',-200)));
\echo == balances main only
select ledger_name, nature, chart_name, report_type, subtype, opening, dr, cr, closing from rpt_balances((select main from ids),'2026-04-01','2026-12-31',false);
\echo == with branches
select ledger_name, closing from rpt_balances((select main from ids),'2026-04-01','2026-12-31',true);
\echo == daybook
select post_date, ref, company_code, ledger_name, dr, cr from rpt_daybook((select main from ids),'2026-12-10','2026-12-11',true);
\echo == ledger
select rpt_ledger((select main from ids),(select cash from ids),'2026-12-11','2026-12-31',false);
select rpt_prior_pl((select main from ids),'2026-12-31',false);
\echo == errors
select * from rpt_balances((select main from ids),'2020-01-01','2020-02-01',false);
set app.uid='22222222-2222-2222-2222-222222222222';
select * from rpt_balances((select main from ids),'2026-04-01','2026-12-31',false);
