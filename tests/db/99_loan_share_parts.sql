\set ON_ERROR_STOP off
-- made-up data only: each branch's interest / documents / mediator as typed in the Split shares window (migration 121).
-- Run straight after 05_sample_data.sql.
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
create or replace function pg_temp.body(p_date date, p_shares jsonb) returns jsonb language sql as $$
  select jsonb_build_object('party_id', (select id from parties where code = 'P001' and company_id = (select id from companies where code = 'MAIN')),
    'loan_date', p_date, 'frequency', 'DAYS', 'every_days', 7, 'n_dues', 2, 'first_due', p_date + 7, 'loan_amount', 10000, 'interest', 1000, 'documents', 100,
    'mediator_name', 'Raman', 'mediator_amount', 300,
    'dues', jsonb_build_array(jsonb_build_object('due_date', p_date + 7, 'amount', 5000), jsonb_build_object('due_date', p_date + 14, 'amount', 5000)),
    'payouts', jsonb_build_array(jsonb_build_object('ledger_id', (select id from ledger_accounts where code = 'CASH'), 'amount', 8900)),
    'shares', p_shares)
$$;
create or replace function pg_temp.sh(p_code text, p_int numeric, p_doc numeric, p_med numeric) returns jsonb language sql as $$
  select jsonb_build_object('company_id', (select id from companies where code = p_code), 'pct', 50, 'loan_amount', 5000, 'interest', p_int, 'documents', p_doc)
    || case when p_med is null then '{}'::jsonb else jsonb_build_object('mediator', p_med) end
$$;
\echo == interest typed 700 / 300, mediator 200 / 100 (expect BR1 INT -700 | BR2 INT -300 | MAIN INT -1000)
create temp table sp as select (save_loan((select id from companies where code = 'MAIN'), null,
  pg_temp.body('2026-08-01', jsonb_build_array(pg_temp.sh('BR1', 700, 50, 200), pg_temp.sh('BR2', 300, 50, 100))), null)->>'id')::uuid id;
select c.code co, l.code acc, sum(p.amount) from postings p join ledger_accounts l on l.id = p.ledger_id join companies c on c.id = p.company_id
 where p.source_type = 'loan' and p.source_id = (select id::text from sp) and l.code = 'INT' group by 1, 2 order by 1, 2;
\echo == the branch share loans keep them, and the loan comes back with them (expect BR1 700 200 | BR2 300 100, twice)
select c.code, k.interest, k.mediator_amount from loans k join companies c on c.id = k.company_id where k.parent_id = (select id from sp) order by 1;
select c.code, (s->>'interest')::numeric interest, (s->>'mediator')::numeric mediator
  from jsonb_array_elements(get_loan((select id from sp))->'shares') s join companies c on c.id = (s->>'company_id')::uuid order by 1;
\echo == the mediator parts must add up to the loan figure (expect ERROR ... add up to 250, not 300)
select save_loan((select id from companies where code = 'MAIN'), null, pg_temp.body('2026-08-02', jsonb_build_array(pg_temp.sh('BR1', 500, 50, 200), pg_temp.sh('BR2', 500, 50, 50))), null);
\echo == every share or none carries it (expect ERROR ... add up to 200, not 300)
select save_loan((select id from companies where code = 'MAIN'), null, pg_temp.body('2026-08-03', jsonb_build_array(pg_temp.sh('BR1', 500, 50, 200), pg_temp.sh('BR2', 500, 50, null))), null);
\echo == below zero is refused (expect ERROR ... cannot be below zero)
select save_loan((select id from companies where code = 'MAIN'), null, pg_temp.body('2026-08-04', jsonb_build_array(pg_temp.sh('BR1', 500, 50, 400), pg_temp.sh('BR2', 500, 50, -100))), null);
\echo == without it (older screens, imports): split by % as before, and the loan gives no branch mediator (expect t | null null)
create temp table sp2 as select (save_loan((select id from companies where code = 'MAIN'), null,
  pg_temp.body('2026-08-05', jsonb_build_array(pg_temp.sh('BR1', 500, 50, null), pg_temp.sh('BR2', 500, 50, null))), null)->>'id')::uuid id;
select (select id from sp2) is not null saved;
select string_agg(coalesce(s->>'mediator', 'null'), ' ') from jsonb_array_elements(get_loan((select id from sp2))->'shares') s;
reset role;
