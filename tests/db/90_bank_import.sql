\set ON_ERROR_STOP off
-- made-up data only: bank statement import
create temp table ids as select (select id from companies where code='MAIN') main,(select id from ledger_accounts where code='ICICI') bank,(select id from ledger_accounts where code='INT') inc,(select id from ledger_accounts where code='EXP') exp,(select id from ledger_accounts where code='CASH') cash;
grant select on ids to authenticated;
set role authenticated; set app.uid='11111111-1111-1111-1111-111111111111';
-- a voucher typed by hand on 05/11: bank paid 50 for expenses
select (save_voucher((select main from ids),'2026-11-05',(select bank from ids),'BANK',jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',50,'narration','typed by hand')),0))->>'version' typed;
\echo == rules: save, update, refuse short
select bank_save_rule('lic', 'OUT', (select exp from ids)) is not null ok;
select bank_save_rule('LIC ', 'OUT', (select inc from ids)) is not null updated;
select upper(pattern) p, direction, (ledger_id = (select inc from ids)) now_income from bank_rules;
select bank_save_rule('x', null, (select exp from ids));
\echo == format save
select bank_save_format((select bank from ids), '{"date":0,"narration":[1]}');
select settings from bank_formats;
\echo == check: expect 0 new, 1 in_books (the typed 50 on 05/11), 2 new (second 50 same day), 3 new
select bank_import_check((select main from ids),(select bank from ids), '[
 {"i":0,"date":"2026-11-04","direction":"IN","amount":1000,"fingerprint":"a"},
 {"i":1,"date":"2026-11-05","direction":"OUT","amount":50,"fingerprint":"b"},
 {"i":2,"date":"2026-11-05","direction":"OUT","amount":50,"fingerprint":"c"},
 {"i":3,"date":"2026-11-06","direction":"OUT","amount":20,"fingerprint":"d"}]');
\echo == post lines a, c, d: expect lines 3, days 3; 05/11 voucher keeps the typed line and adds one
select bank_import_post((select main from ids),(select bank from ids), jsonb_build_array(
 jsonb_build_object('date','2026-11-04','direction','IN','ledger_id',(select inc from ids),'amount',1000,'narration','NEFT interest','fingerprint','a'),
 jsonb_build_object('date','2026-11-05','direction','OUT','ledger_id',(select exp from ids),'amount',50,'narration','POS shop','fingerprint','c'),
 jsonb_build_object('date','2026-11-06','direction','OUT','ledger_id',(select cash from ids),'amount',20,'narration','ATM','fingerprint','d')));
select v.vdate, l.line_no, l.direction, l.amount, l.narration from vouchers v join voucher_lines l on l.voucher_id = v.id
 where v.header_ledger_id = (select bank from ids) and v.vdate between '2026-11-04' and '2026-11-06' order by 1, 2;
\echo == check again: a, c, d imported; b in_books
select bank_import_check((select main from ids),(select bank from ids), '[
 {"i":0,"date":"2026-11-04","direction":"IN","amount":1000,"fingerprint":"a"},
 {"i":1,"date":"2026-11-05","direction":"OUT","amount":50,"fingerprint":"b"},
 {"i":2,"date":"2026-11-05","direction":"OUT","amount":50,"fingerprint":"c"},
 {"i":3,"date":"2026-11-06","direction":"OUT","amount":20,"fingerprint":"d"}]');
\echo == book balance at 06/11 (expect 1000 - 50 - 50 - 20 = 880)
select bank_book_balance((select main from ids),(select bank from ids),'2026-11-06');
\echo == a bad line rolls back everything (expect ERROR, then still 3 vouchers)
select bank_import_post((select main from ids),(select bank from ids), jsonb_build_array(
 jsonb_build_object('date','2026-11-07','direction','IN','ledger_id',(select inc from ids),'amount',5,'fingerprint','e'),
 jsonb_build_object('date','2026-11-08','direction','IN','ledger_id',(select bank from ids),'amount',5,'fingerprint','f')));
select count(*) vouchers from vouchers where header_ledger_id = (select bank from ids) and vdate between '2026-11-04' and '2026-11-08';
\echo == viewer cannot post (expect ERROR)
set app.uid='22222222-2222-2222-2222-222222222222';
select bank_import_post((select main from ids),(select bank from ids), '[]');
reset role;
\echo == a new line listed BEFORE an imported one with the same date and amount: expect x new, d imported
set role authenticated; set app.uid='11111111-1111-1111-1111-111111111111';
select bank_import_check((select main from ids),(select bank from ids), '[
 {"i":0,"date":"2026-11-06","direction":"OUT","amount":20,"fingerprint":"x"},
 {"i":1,"date":"2026-11-06","direction":"OUT","amount":20,"fingerprint":"d"}]');
reset role;
