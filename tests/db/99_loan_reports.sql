\set ON_ERROR_STOP off
-- Loan reports (migration 048). Run straight after 99_collections.sql in the same database (its loans and collections; made-up data only).
-- SF loan: 3000, 3 weekly dues of 1000 (08-08, 08-15, 08-22); collected 1500 on 08-08 (1000 Cash + 500 bank); the other days' tries were refused or deleted.
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == SF as on 2026-08-16 (expect dues_now 2 | to_pay 2000 | collected 1500 | paid_dues 1 | pending_dues 1 | pending 500 | balance 1500 | oldest 2026-08-15 | next 2026-08-22 1000)
select dues_now, to_pay, collected, paid_dues, pending_dues, pending, balance, oldest_unpaid, next_due, next_amount
  from rpt_loan_status((select id from companies where code = 'SF'), '2026-08-16');
\echo == SF as on 2026-09-30 (expect dues_now 3 | to_pay 3000 | collected 1500 | pending_dues 2 | pending 1500 | oldest 2026-08-15 | receipts 2)
select dues_now, to_pay, collected, pending_dues, pending, oldest_unpaid, receipts from rpt_loan_status((select id from companies where code = 'SF'), '2026-09-30');
\echo == before the loan: no rows (expect 0)
select count(*) from rpt_loan_status((select id from companies where code = 'SF'), '2026-07-01');
\echo == forecast weekly from 2026-08-16 (expect overdue 500, week of 2026-08-17 1000)
select period, loans, dues, amount from rpt_loan_forecast((select id from companies where code = 'SF'), '2026-08-16', '2026-12-31', 'week');
\echo == forecast monthly from 2026-08-01 (expect month 2026-08-01 3 dues 3000)
select period, dues, amount from rpt_loan_forecast((select id from companies where code = 'SF'), '2026-08-01', '2026-12-31', 'month');
\echo == detail as on 2026-09-30 (expect due 1 paid 1000 on 2026-08-08, due 2 paid 500, due 3 paid 0; 2 collections)
select d->>'due_no', d->>'paid', d->>'paid_on' from jsonb_array_elements(rpt_loan_detail((select id from cl), '2026-09-30')->'dues') d;
select jsonb_array_length(rpt_loan_detail((select id from cl), '2026-09-30')->'collections');
\echo == collections of August (expect 2 lines, 1500 in all)
select count(*), sum(amount) from rpt_collections((select id from companies where code = 'SF'), '2026-08-01', '2026-08-31');
\echo == MAIN Common loan (expect 1 row on MAIN, 1 on BR1: its share, migration 061)
select count(*) from rpt_loan_status((select id from companies where code = 'MAIN'), '2026-09-30');
select count(*) from rpt_loan_status((select id from companies where code = 'BR1'), '2026-09-30');
\echo == branch share 60 / 40 of a 3000 loan, 1001 collected (expect MAIN 3000 300 1001 | BR1 1800 180 601 | BR2 1200 120 400, same oldest unpaid)
select c.code, s.loan_amount, s.interest, s.collected, s.balance, s.oldest_unpaid, s.dues_now, s.to_pay
  from companies c, rpt_loan_status(c.id, '2026-09-30') s where c.code in ('MAIN', 'BR1', 'BR2') order by 1;
\echo == branch dues add up to its share and its detail shows it (expect BR1 1800 | share 60.00 of 3000 | collections 601)
select (select sum((d->>'amount')::numeric) from jsonb_array_elements(x->'dues') d), x->'loan'->>'share', x->'loan'->>'full_amount',
       (select sum((d->>'amount')::numeric) from jsonb_array_elements(x->'collections') d)
  from rpt_loan_detail((select id from cm), '2026-09-30', (select id from companies where code = 'BR1')) x;
\echo == branch collections report (expect BR1 601 | BR2 400)
select c.code, (select sum(amount) from rpt_collections(c.id, '2026-08-01', '2026-08-31')) from companies c where c.code in ('BR1', 'BR2') order by 1;
\echo == a loan the branch does not share is refused (expect ERROR Loan not found)
select rpt_loan_detail((select id from cl), '2026-09-30', (select id from companies where code = 'BR1'));
\echo == the helper is not open to the app (expect ERROR permission)
select * from loan_due_alloc(null, '2026-09-30');
\echo == someone without access is refused (expect ERROR access x4)
set app.uid = '44444444-4444-4444-4444-444444444444';
select * from rpt_loan_status((select id from companies where code = 'SF'), '2026-09-30');
select rpt_loan_detail((select id from cl), '2026-09-30');
select * from rpt_loan_forecast((select id from companies where code = 'SF'), '2026-08-16', '2026-12-31');
select * from rpt_collections((select id from companies where code = 'SF'), '2026-08-01', '2026-08-31');
reset role;
