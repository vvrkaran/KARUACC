\set ON_ERROR_STOP off
-- made-up data only: the Ledger lines screen (migration 037). Run straight after 05_sample_data.sql.
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
create temp table k as select (select id from companies where code = 'MAIN') co,
  (select id from ledger_accounts where code = 'CASH' and workspace_id = current_ws()) cash,
  (select id from ledger_accounts where code = 'EXP' and workspace_id = current_ws()) exp,
  (select id from ledger_accounts where code = 'INT' and workspace_id = current_ws()) inc,
  (select id from ledger_accounts where code = 'PETTY' and workspace_id = current_ws()) petty;

\echo == one day of Cash book with three lines (expect 1)
select (save_voucher((select co from k), '2026-11-10', (select cash from k), 'CASH', jsonb_build_array(
  jsonb_build_object('direction','IN','ledger_id',(select inc from k),'amount',500,'narration','Interest P1'),
  jsonb_build_object('direction','OUT','ledger_id',(select exp from k),'amount',40,'narration','Tea'),
  jsonb_build_object('direction','OUT','ledger_id',(select exp from k),'amount',60,'narration','Bus fare')), 0))->>'version' v;

\echo == Office expenses ledger: both lines, Dr, book Cash (expect 2 rows: Tea 40 dr, Bus fare 60 dr)
select r->>'narration' narration, r->>'dr' dr, r->>'cr' cr, r->>'book' book, r->>'vtype' vtype, r->>'head' head
  from jsonb_array_elements(ledger_edit_lines((select co from k), (select exp from k), '2026-11-01', '2026-11-30')->'rows') r;
\echo == Cash ledger: three lines, Interest Dr 500, expenses Cr (expect 3 rows)
select r->>'narration' narration, r->>'dr' dr, r->>'cr' cr, r->>'head' head
  from jsonb_array_elements(ledger_edit_lines((select co from k), (select cash from k), '2026-11-01', '2026-11-30')->'rows') r
 where r->>'kind' = 'voucher';

\echo == change only line 3: head to Petty cash, new narration; lines 1 and 2 unchanged (expect version 2, then 3 rows)
create temp table vv as select id, version from vouchers where company_id = (select co from k) and vdate = '2026-11-10';
grant select on vv to authenticated;
select edit_voucher_lines((select id from vv), (select version from vv), jsonb_build_array(
  jsonb_build_object('line_no', 3, 'ledger_id', (select petty from k), 'narration', 'Bus fare to bank')));
select vl.line_no, l.code, vl.amount, vl.narration, vl.direction from voucher_lines vl join ledger_accounts l on l.id = vl.ledger_id
 where vl.voucher_id = (select id from vv) order by 1;
\echo == narration only (expect version 3, line 1 narration changed, head kept INT)
select edit_voucher_lines((select id from vv), 2, '[{"line_no":1,"narration":"Interest P1 Nov"}]');
select l.code, vl.narration from voucher_lines vl join ledger_accounts l on l.id = vl.ledger_id where vl.voucher_id = (select id from vv) and vl.line_no = 1;
\echo == postings follow: Petty cash Dr 60 (expect 60)
select sum(amount) from postings where ledger_id = (select petty from k) and source_type = 'voucher';
\echo == an old version is refused (expect ERROR changed by someone else)
select edit_voucher_lines((select id from vv), 2, '[{"line_no":1,"narration":"x"}]');
\echo == a line that is not there is refused (expect ERROR no longer in the book)
select edit_voucher_lines((select id from vv), 3, '[{"line_no":9,"narration":"x"}]');
\echo == the head cannot be the book itself (expect ERROR from the book rules)
select edit_voucher_lines((select id from vv), 3, jsonb_build_array(jsonb_build_object('line_no',2,'ledger_id',(select cash from k))));
\echo == an agent without access to MAIN cannot load or change (expect ERROR access x2)
set app.uid = '22222222-2222-2222-2222-222222222222';
select ledger_edit_lines((select co from k), (select exp from k), '2026-11-01', '2026-11-30') is not null;
select edit_voucher_lines((select id from vv), 3, '[{"line_no":1,"narration":"agent"}]');
