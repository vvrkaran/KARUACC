create temp table ids as select (select id from companies where code='MAIN') main,(select id from companies where code='BR1') br1,(select id from ledger_accounts where code='CASH') cash,(select id from ledger_accounts where code='LOAN') loan,(select id from ledger_accounts where code='INT') inc;
grant select on ids to authenticated;
insert into ledger_accounts(code,name,group_id) select 'CAP','Capital',(select id from account_groups where name='Capital');
create temp table yy as select id, label from financial_years where company_id=(select main from ids);
grant select on yy to authenticated;
set role authenticated; set app.uid='11111111-1111-1111-1111-111111111111';
\echo -- first year opening: cash 50000 Dr, capital 50000 Cr
select set_opening_line((select main from ids),(select id from yy),(select cash from ids),50000);
select set_opening_line((select main from ids),(select id from yy),(select id from ledger_accounts where code='CAP'),-50000);
select add_financial_year((select main from ids),'2027-04-01','2028-03-31') is not null;
select add_financial_year((select main from ids),'2028-04-01','2029-03-31') is not null;
create temp table y2 as select id from financial_years where company_id=(select main from ids) and start_date='2027-04-01';
create temp table y3 as select id from financial_years where company_id=(select main from ids) and start_date='2028-04-01';
grant select on y2, y3 to authenticated;
select save_journal((select main from ids),null,'2027-03-31','close pl',jsonb_build_array(
 jsonb_build_object('direction','DR','ledger_id',(select inc from ids),'amount',1000),
 jsonb_build_object('direction','CR','ledger_id',(select id from ledger_accounts where code='EXP'),'amount',300),
 jsonb_build_object('direction','CR','ledger_id',(select id from ledger_accounts where code='CAP'),'amount',700)),0) is not null as closed;
select transfer_opening((select id from y2)) moved2;
select transfer_opening((select id from y3)) moved3;
\echo -- chain no double count: expect cash 50000 / capital -50000 at 2028-04-30
select ledger_name, opening, closing from rpt_balances((select main from ids),'2028-04-01','2028-04-30',false);
\echo -- later-year info before adjust
select opening_info((select main from ids),(select id from y2))->'rows' rows, (opening_info((select main from ids),(select id from y2))->>'first') first;
\echo -- adjust y2 opening: cash 52000 (previous closing 50000) -> adj +2000
select set_opening_line((select main from ids),(select id from y2),(select cash from ids),52000);
select opening_info((select main from ids),(select id from y2))->'rows' rows;
\echo -- reports: y2 shows cash 52000, difference shows via BS imbalance; y1 unchanged
select ledger_name, opening, closing from rpt_balances((select main from ids),'2027-04-01','2027-04-30',false);
select ledger_name, closing from rpt_balances((select main from ids),'2026-04-01','2027-03-31',false);
\echo -- y3 not retransferred yet: cumulative picks up adjustment (52000)
select ledger_name, closing from rpt_balances((select main from ids),'2028-04-01','2028-04-30',false);
select opening_state((select id from y3))->>'state' y3_state;
\echo -- finalize y1 after transfer is current, then adjust y1 opening anyway
select transfer_opening((select id from y3));
select set_year_status((select id from yy),'CLOSING');
select transfer_opening((select id from y2));
select set_year_status((select id from yy),'FINALIZED') fin_y1;
select set_opening_line((select main from ids),(select id from yy),(select cash from ids),51000) edit_finalized_first_year;
\echo -- reset y2 adjustment: desired = carried
select set_opening_line((select main from ids),(select id from y2),(select cash from ids),51000) ;
select jsonb_array_length(opening_info((select main from ids),(select id from y2))->'rows') n, (select count(*) from postings where source_type='opening_adj') adj_rows;
\echo -- daybook excludes opening types; ledger shows
select count(*) daybook_rows from rpt_daybook((select main from ids),'2027-04-01','2027-04-30',false);
\echo -- branch can set own; agent cannot
select set_opening_line((select br1 from ids),(select id from financial_years where company_id=(select br1 from ids) and start_date='2026-04-01'),(select cash from ids),1000);
set app.uid='22222222-2222-2222-2222-222222222222';
select set_opening_line((select main from ids),(select id from y2),(select cash from ids),1);
