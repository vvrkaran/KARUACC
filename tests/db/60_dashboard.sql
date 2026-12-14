\set ON_ERROR_STOP off
-- made-up data only
create temp table ids as select (select id from companies where code='MAIN') main,(select id from companies where code='BR1') br1,(select id from ledger_accounts where code='CASH') cash,(select id from ledger_accounts where code='INT') inc,(select id from ledger_accounts where code='EXP') exp,(select id from ledger_accounts where code='LOAN') loan;
grant select on ids to authenticated;
set role authenticated; set app.uid='11111111-1111-1111-1111-111111111111';
select (save_voucher((select main from ids),'2026-12-10',(select cash from ids),'CASH',jsonb_build_array(jsonb_build_object('direction','IN','ledger_id',(select inc from ids),'amount',1000,'narration','Interest recd'),jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',300)),0))->>'version' v;
\echo == ledger rows carry source_id (expect t)
select bool_and(r ? 'source_id' and r->>'source_id' is not null) from jsonb_array_elements((rpt_ledger((select main from ids),(select exp from ids),'2026-04-01','2026-12-31',false))->'rows') r;
\echo == the entry behind the expense line (expect Voucher - book name, 3 or 4 rows, 2 voucher lines, narration Interest recd)
with e as (select rpt_entry((select main from ids), false, 'voucher',
   (select r->>'source_id' from jsonb_array_elements((rpt_ledger((select main from ids),(select exp from ids),'2026-04-01','2026-12-31',false))->'rows') r limit 1)) j)
select j->>'ref' ref, jsonb_array_length(j->'rows') nrows, jsonb_array_length(j->'voucher'->'lines') nlines,
       j->'voucher'->'lines'->0->>'narration' narr, (select sum((r->>'dr')::numeric) - sum((r->>'cr')::numeric) from jsonb_array_elements(j->'rows') r) diff_expect_0 from e;
\echo == unknown entry (expect ERROR not found)
select rpt_entry((select main from ids), false, 'voucher', '00000000-0000-0000-0000-000000000000');
\echo == user without access (expect ERROR)
set app.uid='22222222-2222-2222-2222-222222222222';
select rpt_entry((select main from ids), false, 'voucher', 'x');
reset role;
