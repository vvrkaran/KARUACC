\set ON_ERROR_STOP off
-- Activity log (migration 070). Run straight after 99_collections.sql on a fresh database (made-up data only).
\echo == what the triggers wrote (expect Customers / Line Master / Loans / Collections rows by admin, a change shows old -> new)
select kind, area, title, detail from activity_log where area in ('Customers', 'Line Master', 'Loans', 'Collections') order by id;
begin;
set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
\echo == screen opened twice within 10 minutes = one row; a sign-in; an unknown kind is refused
select log_activity('signin', 'Sign-in', 'Signed in · Chrome on Windows');
select log_activity('open', 'Screen', 'Loan reports', (select id from companies where code = 'MAIN'));
select log_activity('open', 'Screen', 'Loan reports', (select id from companies where code = 'MAIN'));
select count(*) as opened_rows from rpt_activity(current_date, current_date) where kind = 'open';
savepoint a; select log_activity('hack', 'x', 'y'); rollback to a;
\echo == the administrator sees everything (expect rows from MAIN and workspace-wide rows)
select count(*) > 10 as admin_sees_all, count(distinct company) > 0 as with_companies from rpt_activity(current_date - 1, current_date);
\echo == no direct table access (expect ERROR permission denied)
savepoint b; select count(*) from activity_log; rollback to b;
rollback;
\echo == a MANAGER with only Branch One sees only Branch One rows and workspace-wide rows (expect only_br1_or_none t)
begin;
update app_users set role = 'manager', active = true where user_id = '22222222-2222-2222-2222-222222222222';
delete from user_companies where user_id = '22222222-2222-2222-2222-222222222222';
insert into user_companies (user_id, company_id) select '22222222-2222-2222-2222-222222222222', id from companies where code = 'BR1';
set local role authenticated; set local app.uid = '22222222-2222-2222-2222-222222222222';
select count(*) as manager_rows, bool_and(company is null or company = (select name from companies where code = 'BR1')) as only_br1_or_none
  from rpt_activity(current_date - 1, current_date);
rollback;
\echo == an AGENT cannot read it (expect ERROR Only the administrator or a manager)
begin;
update app_users set role = 'agent', active = true where user_id = '22222222-2222-2222-2222-222222222222';
set local role authenticated; set local app.uid = '22222222-2222-2222-2222-222222222222';
select count(*) from rpt_activity(current_date - 1, current_date);
rollback;
-- CLEAR OLD RECORDS (migration 071)
\echo == clearing: two records 14 months old, one 2 months old (expect old_found 2, cleared 2, recent kept t, a "Cleared" row)
begin;
insert into activity_log (workspace_id, user_id, at, kind, area, title)
select default_ws(), '11111111-1111-1111-1111-111111111111', now() - x.age, 'open', 'Screen', 'Old ' || x.n
  from (values (1, interval '14 months'), (2, interval '14 months'), (3, interval '2 months')) x(n, age);
set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
select count(*) as old_found from rpt_activity_before(activity_purge_limit());
\echo (expect ERROR Only records older than 12 months)
savepoint c; select purge_activity(current_date - 30, 'CLEAR'); rollback to c;
\echo (expect ERROR Type CLEAR to confirm)
savepoint d; select purge_activity(activity_purge_limit(), 'yes'); rollback to d;
select purge_activity(activity_purge_limit(), 'clear') as cleared;
select count(*) = 0 as old_gone from rpt_activity_before(activity_purge_limit());
select count(*) = 1 as recent_kept from rpt_activity(current_date - 70, current_date - 50) where title = 'Old 3';
select kind, title, detail from rpt_activity(current_date, current_date) where kind = 'purge';
rollback;
\echo == a MANAGER cannot clear or download the old records (expect two ERRORs Only the administrator can clear)
begin;
update app_users set role = 'manager', active = true where user_id = '22222222-2222-2222-2222-222222222222';
set local role authenticated; set local app.uid = '22222222-2222-2222-2222-222222222222';
savepoint e; select purge_activity(activity_purge_limit(), 'CLEAR'); rollback to e;
savepoint f; select count(*) from rpt_activity_before(activity_purge_limit()); rollback to f;
rollback;

-- Loan activity (migration 077): every collection line added / changed / deleted, and the loan's history for Loan detail
\echo == each collection line (expect add / change / delete rows of the SF loan; a change shows the amount old -> new)
select kind, title, detail - 'date' as detail from activity_log where area = 'Collection lines' order by id;
begin;
set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
\echo == the loan history, newest first (expect the collection lines and the loan as entered)
select kind, area, title, src from rpt_loan_history((select id from loans where company_id = (select id from companies where code = 'SF') and parent_id is null order by loan_no limit 1));
rollback;

-- TWO KINDS OF LOG and RECENT ENTRIES (migration 080)
\echo == money records are never cleared: an old Cash book record stays, an old screen record goes (expect cleared 1, money_kept t)
begin;
insert into activity_log (workspace_id, user_id, at, kind, area, ref, title)
select default_ws(), '11111111-1111-1111-1111-111111111111', now() - interval '14 months', x.k, x.a, x.r, x.t
  from (values ('open', 'Screen', null, 'Old screen'), ('change', 'Cash book', 'x', 'Old cash day')) x(k, a, r, t);
set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
select count(*) as can_clear from rpt_activity_before(activity_purge_limit()) where title like 'Old %';
select purge_activity(activity_purge_limit(), 'CLEAR') as cleared;
reset role;
select count(*) = 1 as money_kept from activity_log where title = 'Old cash day';
\echo (expect ERROR Records of money entries ... are never cleared)
savepoint g; delete from activity_log where title = 'Old cash day'; rollback to g;
rollback;
\echo == recent entries of the signed-in person (expect rows with link loan / coll / book; another person sees none of them)
begin;
set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
select area, link is not null as has_link from rpt_my_recent(10) order by area limit 6;
set local app.uid = '22222222-2222-2222-2222-222222222222';
select count(*) as other_person from rpt_my_recent(10);
rollback;

-- RECENT ENTRIES: ONLY DIRECT ENTRIES, BY PERIOD (migration 086)
\echo == a Cash book day changed in the same save as a collection day is not listed; a direct one is; a 10-day-old one only with a longer period (expect direct_book 1, indirect_book 0, week 0, month 1)
begin;
insert into activity_log (workspace_id, company_id, user_id, at, kind, area, ref, title, txid)
select default_ws(), (select id from companies where code = 'MAIN'), '11111111-1111-1111-1111-111111111111', now() - x.ago, 'change', x.a, x.r, x.t, x.tx
  from (values (interval '1 hour', 'Collections', (select id from companies where code = 'MAIN') || ':2026-11-16', 'Collections 16/11/2026', 900000001::bigint),
               (interval '1 hour', 'Cash book', gen_random_uuid()::text, 'Indirect book', 900000001::bigint),
               (interval '2 hours', 'Cash book', gen_random_uuid()::text, 'Direct book', 900000002::bigint),
               (interval '10 days', 'Cash book', gen_random_uuid()::text, 'Older book', 900000003::bigint)) x(ago, a, r, t, tx);
set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
select count(*) filter (where title = 'Direct book') as direct_book, count(*) filter (where title = 'Indirect book') as indirect_book,
       count(*) filter (where title = 'Older book') as week from rpt_my_recent(100);
select count(*) filter (where title = 'Older book') as month from rpt_my_recent(100, now() - interval '30 days');
rollback;

-- RECENT ENTRIES: THE ADMINISTRATOR SEES EVERYONE (migration 089)
\echo == a Cash book day of another person: the admin sees it with Everyone (not with me only), the agent never sees others (expect everyone 1 | me_only 0 | agent_all 0, person agent)
begin;
reset role;
update app_users set active = true where user_id = '22222222-2222-2222-2222-222222222222';
insert into activity_log (workspace_id, company_id, user_id, at, kind, area, ref, title, txid)
select default_ws(), (select id from companies where code = 'MAIN'), '22222222-2222-2222-2222-222222222222', now() - interval '1 hour', 'change', 'Cash book', gen_random_uuid()::text, 'Agent book', 900000011;
set local role authenticated; set local app.uid = '11111111-1111-1111-1111-111111111111';
select count(*) filter (where title = 'Agent book') as everyone, max(person) filter (where title = 'Agent book') as person, bool_or(mine) filter (where title = 'Agent book') as mine from rpt_my_recent(100, null, true);
select count(*) filter (where title = 'Agent book') as me_only from rpt_my_recent(100);
set local app.uid = '22222222-2222-2222-2222-222222222222';
select count(*) filter (where title <> 'Agent book') as agent_all_others from rpt_my_recent(100, null, true);
rollback;
