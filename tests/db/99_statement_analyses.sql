\set ON_ERROR_STOP off
-- made-up data only: Statement Analyser (migration 040). Only the analysis is stored, never statement lines.
-- Run straight after 05_sample_data.sql.
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
create temp table k as select (select id from companies where code = 'MAIN') main, (select id from companies where code = 'SF') sf,
  (select id from parties where company_id = (select id from companies where code = 'SF') order by code limit 1) sfp;
grant select on k to authenticated;

\echo == the admin saves an analysis for SF (expect 1 | HIGH | 45000 | the admin)
insert into statement_analyses (company_id, party_id, applicant, bank, period_from, period_to, risk, summary, report)
values ((select sf from k), (select sfp from k), 'Test Applicant', 'Test Bank', '2026-01-01', '2026-06-30', 'HIGH',
        '{"avgIn":45000,"emi":15685,"bounces":1}', '{"months":[],"recurring":[]}');
select count(*), max(risk), max((summary->>'avgIn')::int), bool_and(created_by = '11111111-1111-1111-1111-111111111111') from statement_analyses;
\echo == a customer of another company is refused (expect ERROR not in this company)
insert into statement_analyses (company_id, party_id, applicant) values ((select main from k), (select sfp from k), 'X');
\echo == an empty name and an unknown risk are refused (expect 2 ERRORs check)
insert into statement_analyses (company_id, applicant) values ((select sf from k), '  ');
insert into statement_analyses (company_id, applicant, risk) values ((select sf from k), 'Y', 'MAYBE');
\echo == update keeps who made it and the company (expect LOW | SF | the admin)
update statement_analyses set risk = 'LOW', notes = 'Spoke to the applicant', company_id = (select main from k), created_by = null where applicant = 'Test Applicant';
select risk, (select code from companies where id = company_id), created_by from statement_analyses where applicant = 'Test Applicant';

\echo == the agent with access only to MAIN sees nothing and cannot add for SF (expect 0, then ERROR row-level security)
update app_users set role = 'agent', active = true where user_id = '22222222-2222-2222-2222-222222222222';
select set_user_companies('22222222-2222-2222-2222-222222222222', array[(select main from k)]);
set app.uid = '22222222-2222-2222-2222-222222222222';
select count(*) from statement_analyses;
insert into statement_analyses (company_id, applicant) values ((select sf from k), 'Agent try');
\echo == the agent adds one for MAIN, may change it but not delete it (expect 1, then ok, then still 1)
insert into statement_analyses (company_id, applicant) values ((select main from k), 'Agent applicant');
select count(*) from statement_analyses;
update statement_analyses set notes = 'ok' where applicant = 'Agent applicant';
select notes from statement_analyses where applicant = 'Agent applicant';
delete from statement_analyses where applicant = 'Agent applicant';
select count(*) from statement_analyses where applicant = 'Agent applicant';
\echo == the admin deletes it (expect 1 left, made by the admin)
set app.uid = '11111111-1111-1111-1111-111111111111';
delete from statement_analyses where applicant = 'Agent applicant';
select count(*) from statement_analyses;
\echo == a customer that is deleted leaves the analysis (party set to null)
reset role;
delete from parties where id = (select sfp from k) and not exists (select 1 from loans where party_id = (select sfp from k));
select applicant, party_id is null as no_customer from statement_analyses;
