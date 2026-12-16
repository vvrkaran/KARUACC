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

-- ---------- posting the commission (workspace choice) ----------
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == only the admin may switch posting on (agent: ERROR; admin: ok)
set app.uid = '22222222-2222-2222-2222-222222222222';
select set_mediator_posting(true);
set app.uid = '11111111-1111-1111-1111-111111111111';
select set_mediator_posting(true);
select (my_workspace()->>'mediator_post')::boolean mediator_post;
\echo == posting needs the Mediator commission head (expect ERROR head not set)
select save_loan((select id from companies where code = 'SF'), null, pg_temp.body('2026-07-05', 'Raman', 300), null);
reset role;
insert into account_heads (head_key, ledger_id) select 'mediator_commission', id from ledger_accounts where code = 'EXP'
  on conflict do nothing;
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == individual company: EXP Dr 300 / CASH Cr 300 extra, the loan still balances (expect CASH -300 | EXP 300)
create temp table m2 as select (save_loan((select id from companies where code = 'SF'), null, pg_temp.body('2026-07-05', 'Raman', 300), null)->>'id') id;
select l.code, sum(p.amount) from postings p join ledger_accounts l on l.id = p.ledger_id
 where p.source_type = 'loan' and p.source_id = (select id from m2) and p.narration like 'Mediator commission%' group by l.code order by 1;
\echo == part rupees are refused when posting (expect ERROR whole rupees)
select save_loan((select id from companies where code = 'SF'), null, pg_temp.body('2026-07-06', 'Raman', 300.5), null);
\echo == Common company: split to the branches by loan % 60 / 40 of 501 (expect BR1 EXP 301 CASH -301 | BR2 EXP 200 CASH -200 | MAIN, the Common company, the whole 501)
create temp table m3 as select (save_loan((select id from companies where code = 'MAIN'), null,
  jsonb_set(jsonb_set(jsonb_set(jsonb_set(pg_temp.body('2026-07-07', 'Kumar', 501), '{party_id}',
    to_jsonb((select id from parties where code = 'P001' and company_id = (select id from companies where code = 'MAIN')))),
    '{payouts}', jsonb_build_array(jsonb_build_object('ledger_id', (select id from ledger_accounts where code = 'CASH'), 'amount', 8900))),
    '{shares}', jsonb_build_array(
      jsonb_build_object('company_id', (select id from companies where code = 'BR1'), 'pct', 60, 'loan_amount', 6000, 'interest', 600, 'documents', 60),
      jsonb_build_object('company_id', (select id from companies where code = 'BR2'), 'pct', 40, 'loan_amount', 4000, 'interest', 400, 'documents', 40))),
    '{documents}', '100'), null)->>'id') id;
select c.code co, l.code acc, sum(p.amount) from postings p join ledger_accounts l on l.id = p.ledger_id join companies c on c.id = p.company_id
 where p.source_type = 'loan' and p.source_id = (select id from m3) and p.narration like 'Mediator commission%' group by 1, 2 order by 1, 2;
\echo == switched back to a note: saving again removes the commission postings (expect 0)
select set_mediator_posting(false);
select save_loan((select id from companies where code = 'SF'), (select id::uuid from m2),
  pg_temp.body('2026-07-05', 'Raman', 300), (select version from loans where id = (select id::uuid from m2)));
select count(*) from postings where source_type = 'loan' and source_id = (select id from m2) and narration like 'Mediator commission%';
reset role;
