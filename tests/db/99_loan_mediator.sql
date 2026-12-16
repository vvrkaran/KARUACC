\set ON_ERROR_STOP off
-- made-up data only: Mediator on a loan, a note only (migration 032). Run straight after 05_sample_data.sql.
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
create or replace function pg_temp.body(p_date date, p_med text, p_amt numeric) returns jsonb language sql as $$
  select jsonb_build_object('party_id', (select id from parties where code = 'P001' and company_id = (select id from companies where code = 'SF')),
    'loan_date', p_date, 'frequency', 'DAYS', 'every_days', 7, 'n_dues', 2, 'first_due', p_date + 7, 'loan_amount', 10000, 'interest', 1000, 'documents', 100,
    'dues', jsonb_build_array(jsonb_build_object('due_date', p_date + 7, 'amount', 5000), jsonb_build_object('due_date', p_date + 14, 'amount', 5000)),
    'payouts', jsonb_build_array(jsonb_build_object('ledger_id', (select id from ledger_accounts where code = 'CASH'), 'amount', 8900)),
    'shares', '[]'::jsonb, 'mediator_name', p_med, 'mediator_amount', p_amt)
$$;
\echo == save with a mediator; it comes back with the loan (expect Raman | 500.00)
create temp table ml as select (save_loan((select id from companies where code = 'SF'), null, pg_temp.body('2026-07-01', '  Raman ', 500), null)->>'id')::uuid id;
select get_loan((select id from ml))->>'mediator_name' name, get_loan((select id from ml))->>'mediator_amount' amount;
\echo == nothing about the mediator is posted (expect 0)
select count(*) from postings p where p.source_type = 'loan' and p.narration ilike '%Raman%';
\echo == the name list offers it (expect Raman)
select * from mediator_names();
\echo == an amount without a name, or a negative amount, is refused (expect ERROR x2)
select save_loan((select id from companies where code = 'SF'), null, pg_temp.body('2026-07-02', '', 300), null);
select save_loan((select id from companies where code = 'SF'), null, pg_temp.body('2026-07-03', 'Raman', -5), null);
\echo == a loan without a mediator still saves (expect t | 0)
select save_loan((select id from companies where code = 'SF'), null, pg_temp.body('2026-07-04', null, null), null)->>'id' is not null saved;
select mediator_amount from loans where loan_date = '2026-07-04' and parent_id is null;
\echo == the company setting can be switched on (expect t)
reset role;
update companies set show_mediator = true where code = 'SF';
select show_mediator from companies where code = 'SF';
