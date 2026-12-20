-- A group's chart line and Should come in can be changed after its accounts have entries (migration 065); the accounts follow.
-- Run after 10_reports.sql (it needs entries) on a fresh database.
\set ON_ERROR_STOP off
begin;
set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
do $$
declare g uuid; nat text;
begin
  select l.group_id into g from postings p join ledger_accounts l on l.id = p.ledger_id
   join account_groups ag on ag.id = l.group_id where ag.statement = 'BS' and ag.normal_side = 'DR' limit 1;
  if g is null then raise notice 'SKIP: no Balance Sheet group with entries'; return; end if;
  update account_groups set chart_line_id = (select id from chart_lines where code = '8'), normal_side = 'DR' where id = g;
  select distinct nature into nat from ledger_accounts where group_id = g;
  raise notice 'moved to Expenses: accounts are % (expect Expense)', nat;
  update account_groups set chart_line_id = (select id from chart_lines where code = '1'), normal_side = 'DR' where id = g;
  select distinct nature into nat from ledger_accounts where group_id = g;
  raise notice 'moved back to Current Assets: accounts are % (expect Asset)', nat;
end $$;
rollback;
