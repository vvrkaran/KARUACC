\set ON_ERROR_STOP off
-- made-up data only: the Reconciliation screen (migration 043): amount, Dr / Cr side and bill of a book line. Run after 05_sample_data.sql.
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
create temp table k as select (select id from companies where code = 'MAIN') co,
  (select id from ledger_accounts where code = 'CASH' and workspace_id = current_ws()) cash,
  (select id from ledger_accounts where code = 'EXP' and workspace_id = current_ws()) exp,
  (select id from ledger_accounts where code = 'INT' and workspace_id = current_ws()) inc;
grant select on k to authenticated;

\echo == a Cash book day: Interest received 500, Tea paid 40 (expect version 1)
select (save_voucher((select co from k), '2026-11-12', (select cash from k), 'CASH', jsonb_build_array(
  jsonb_build_object('direction','IN','ledger_id',(select inc from k),'amount',500,'narration','Interest R1'),
  jsonb_build_object('direction','OUT','ledger_id',(select exp from k),'amount',40,'narration','Tea R1')), 0))->>'version' v;
create temp table vv as select id, version from vouchers where company_id = (select co from k) and vdate = '2026-11-12';
grant select on vv to authenticated;

\echo == the rows carry own / direction / amount / bill_path (expect Cash ledger own=true; Expenses ledger own=false)
select r->>'own' own, r->>'direction' dir, r->>'amount' amt from jsonb_array_elements(ledger_edit_lines((select co from k), (select cash from k), '2026-11-12', '2026-11-12')->'rows') r where r->>'kind' = 'voucher' order by 3;
select r->>'own' own, r->>'direction' dir, r->>'amount' amt, r->>'dr' dr from jsonb_array_elements(ledger_edit_lines((select co from k), (select exp from k), '2026-11-12', '2026-11-12')->'rows') r where r->>'kind' = 'voucher';

\echo == change Tea: amount 45.50 (expect version 2, line 2 amount 45.50, line 1 unchanged)
select edit_voucher_lines((select id from vv), 1, '[{"line_no":2,"amount":45.5}]');
select line_no, direction, amount from voucher_lines where voucher_id = (select id from vv) order by 1;
\echo == move Tea to the other side (OUT -> IN) (expect version 3, IN 45.50; Expenses ledger now Cr 45.50)
select edit_voucher_lines((select id from vv), 2, '[{"line_no":2,"direction":"IN"}]');
select r->>'dr' dr, r->>'cr' cr from jsonb_array_elements(ledger_edit_lines((select co from k), (select exp from k), '2026-11-12', '2026-11-12')->'rows') r where r->>'kind' = 'voucher';
\echo == attach a bill of this company, then remove it (expect version 4 with path, version 5 null)
select edit_voucher_lines((select id from vv), 3, jsonb_build_array(jsonb_build_object('line_no', 2, 'bill_path', (select co from k)::text || '/2026-11-12-test.jpg')));
select bill_path is not null from voucher_lines where voucher_id = (select id from vv) and line_no = 2;
select edit_voucher_lines((select id from vv), 4, '[{"line_no":2,"bill_path":null}]');
select bill_path is null from voucher_lines where voucher_id = (select id from vv) and line_no = 2;
\echo == refused (expect 4 ERRORs): amount 0, 3 decimals, side X, a bill of another company
select edit_voucher_lines((select id from vv), 5, '[{"line_no":2,"amount":0}]');
select edit_voucher_lines((select id from vv), 5, '[{"line_no":2,"amount":1.234}]');
select edit_voucher_lines((select id from vv), 5, '[{"line_no":2,"direction":"X"}]');
select edit_voucher_lines((select id from vv), 5, '[{"line_no":2,"bill_path":"00000000-0000-0000-0000-000000000000/x.jpg"}]');
\echo == still version 5 (expect 5)
select version from vouchers where id = (select id from vv);
