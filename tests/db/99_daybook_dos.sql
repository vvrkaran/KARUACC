\set ON_ERROR_STOP off
-- made-up data only: the DOS-style Day book (migration 039). Run straight after 05_sample_data.sql.
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
create temp table k as select (select id from companies where code = 'MAIN') co,
  (select id from ledger_accounts where code = 'CASH' and workspace_id = current_ws()) cash,
  (select id from ledger_accounts where code = 'EXP' and workspace_id = current_ws()) exp,
  (select id from ledger_accounts where code = 'INT' and workspace_id = current_ws()) inc,
  (select id from ledger_accounts where code = 'ICICI' and workspace_id = current_ws()) bank;
grant select on k to authenticated;

\echo == Cash book: receipt 500 interest, payment 40 tea; Bank book: receipt 1000 interest, payment 300 to Cash (expect 1 1)
select (save_voucher((select co from k), '2026-11-20', (select cash from k), 'CASH', jsonb_build_array(
  jsonb_build_object('direction','IN','ledger_id',(select inc from k),'amount',500,'narration','Interest P1'),
  jsonb_build_object('direction','OUT','ledger_id',(select exp from k),'amount',40,'narration','Tea')), 0))->>'version' v;
select (save_voucher((select co from k), '2026-11-20', (select bank from k), 'BANK', jsonb_build_array(
  jsonb_build_object('direction','IN','ledger_id',(select inc from k),'amount',1000,'narration','NEFT interest'),
  jsonb_build_object('direction','OUT','ledger_id',(select cash from k),'amount',300,'narration','Self withdrawal')), 0))->>'version' v;

\echo == the day: By Interest 500 / To Office expenses 40 / To ICICI 1000 + narration / By Interest 1000 / By ICICI 300 (cash side left out)
select r->>'to' "to", r->>'name' name, r->>'narration' narration, r->>'amount' amount
  from jsonb_array_elements(rpt_daybook_dos((select co from k), '2026-11-20', '2026-11-20')->'days'->0->'rows') r;
\echo == closing cash = opening + Credit total - Debit total of the listed lines (expect t)
select (d->>'opening')::numeric + (select sum(case when (r->>'to')::boolean then -(r->>'amount')::numeric else (r->>'amount')::numeric end) from jsonb_array_elements(d->'rows') r)
     = (select sum(amount) from postings where ledger_id = (select cash from k) and company_id = (select co from k) and post_date <= '2026-11-20') ok
  from (select rpt_daybook_dos((select co from k), '2026-11-20', '2026-11-20')->'days'->0 d) x;
\echo == the same check from the cash postings (expect t)
select (rpt_daybook_dos((select co from k), '2026-11-20', '2026-11-20')->'days'->0->>'opening')::numeric
     = coalesce((select sum(amount) from postings where ledger_id = (select cash from k) and company_id = (select co from k) and post_date < '2026-11-20'), 0) ok;
\echo == more than about three months is refused (expect ERROR three months)
select rpt_daybook_dos((select co from k), '2026-01-01', '2026-12-31');
\echo == an agent without access is refused (expect ERROR access)
set app.uid = '22222222-2222-2222-2222-222222222222';
select rpt_daybook_dos((select co from k), '2026-11-20', '2026-11-20');
