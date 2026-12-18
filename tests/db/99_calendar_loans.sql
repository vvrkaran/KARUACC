\set ON_ERROR_STOP off
-- Calendar loans / collections per day (migration 046). Run straight after 99_collections.sql in the same database (its loans and collections; made-up data only).
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == SF: the loan day and the collection day (expect 2026-08-01 1 | 3000 | 0 | 0 and 2026-08-08 0 | 0 | 2 | 1500)
select * from rpt_loan_days((select id from companies where code = 'SF'), '2026-08-01', '2026-08-31') where loans > 0 or receipts > 0;
\echo == MAIN: the Common loan in full (expect 2026-08-01 1 | 3000 | 0 | 0 and 2026-08-08 0 | 0 | 1 | 1001)
select * from rpt_loan_days((select id from companies where code = 'MAIN'), '2026-08-01', '2026-08-31');
\echo == BR1: its share (expect 2026-08-01 1 | 1800 | 0 | 0 and 2026-08-08 0 | 0 | 1 | 601)
select * from rpt_loan_days((select id from companies where code = 'BR1'), '2026-08-01', '2026-08-31');
\echo == more than two months is refused (expect ERROR at most two months)
select * from rpt_loan_days((select id from companies where code = 'SF'), '2026-01-01', '2026-08-31');
\echo == someone without access is refused (expect ERROR access)
set app.uid = '44444444-4444-4444-4444-444444444444';
select * from rpt_loan_days((select id from companies where code = 'SF'), '2026-08-01', '2026-08-31');
reset role;
