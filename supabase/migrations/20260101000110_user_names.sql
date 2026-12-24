-- USER NAMES, NOT FULL NAMES (owner: "In the activity log, I need username not full user name. Also in each line of
-- collection (Ledger) I need who entered it with user name / date time (small fonts). Even existing also update like this").
-- 1. Every list of who did what (Activity log, its download, a loan's "Activity on this loan", Recent entries) shows the
--    person's USER NAME (app_users.login_name; else the mobile; else an email login's part before @; else the name).
-- 2. rpt_loan_detail: each collection also gives 'by' (the user name of who entered it, collections.created_by) and 'at'
--    (when, collections.created_at). Existing collections already hold both, so old lines show them too.
-- Only the function bodies change (from migrations 070, 080, 096, 089 and 109); nothing is stored differently.

-- rpt_activity (as in 20260101000070_activity_log.sql)
create or replace function rpt_activity(p_from date, p_to date)
returns table(at timestamptz, user_id uuid, person text, kind text, area text, title text, detail jsonb, company_id uuid, company text)
language plpgsql stable security definer set search_path = public as $$
declare ws uuid := current_ws(); my_role text := current_role_name();
begin
  if my_role is null or my_role not in ('admin', 'manager') then raise exception 'Only the administrator or a manager can see the activity log'; end if;
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 400 then raise exception 'Choose at most about a year'; end if;
  return query
  select a.at, a.user_id, coalesce(nullif(u.login_name, ''), nullif(u.mobile, ''), split_part(u.email, '@', 1), nullif(u.name, ''), 'Removed user'), a.kind, a.area, a.title, a.detail, a.company_id, c.name
    from activity_log a left join app_users u on u.user_id = a.user_id left join companies c on c.id = a.company_id
   where a.workspace_id = ws and a.at >= p_from and a.at < p_to + 1
     and (my_role = 'admin' or a.company_id is null or has_company_grant(a.company_id))
   order by a.at desc, a.id desc
   limit 5000;
end $$;
revoke all on function rpt_activity(date, date) from public, anon;
grant execute on function rpt_activity(date, date) to authenticated;

-- rpt_activity_before (as in 20260101000080_activity_money_recent.sql)
create or replace function rpt_activity_before(p_before date)
returns table(id bigint, at timestamptz, user_id uuid, person text, kind text, area text, title text, detail jsonb, company_id uuid, company text)
language plpgsql stable security definer set search_path = public as $$
declare ws uuid := current_ws();
begin
  if current_role_name() is distinct from 'admin' then raise exception 'Only the administrator can clear the activity log'; end if;
  if p_before is null then raise exception 'Enter the date'; end if;
  return query
  select a.id, a.at, a.user_id, coalesce(nullif(u.login_name, ''), nullif(u.mobile, ''), split_part(u.email, '@', 1), nullif(u.name, ''), 'Removed user'), a.kind, a.area, a.title, a.detail, a.company_id, c.name
    from activity_log a left join app_users u on u.user_id = a.user_id left join companies c on c.id = a.company_id
   where a.workspace_id = ws and a.at < p_before and not act_money(a.area) and a.kind <> 'purge'
   order by a.at, a.id;
end $$;
revoke all on function rpt_activity_before(date) from public, anon;
grant execute on function rpt_activity_before(date) to authenticated;

-- rpt_loan_history (as in 20260101000096_loan_history_import_once.sql)
create or replace function rpt_loan_history(p_loan uuid)
returns table(at timestamptz, person text, kind text, area text, title text, detail jsonb, src text)
language plpgsql stable security definer set search_path = public as $$
declare l loans; ws uuid := current_ws(); my_role text := current_role_name();
begin
  if my_role is null or my_role not in ('admin', 'manager') then raise exception 'Only the administrator or a manager can see the activity'; end if;
  select * into l from loans x where x.id = p_loan and x.parent_id is null;
  if not found or not can_access_company(l.company_id) then raise exception 'Loan not found'; end if;
  return query
  select y.at, y.person, y.kind, y.area, y.title, y.detail, y.src from (
    -- what the activity log holds for this loan (the loan's saves and its collection lines)
    select a.at, coalesce(nullif(u.login_name, ''), nullif(u.mobile, ''), split_part(u.email, '@', 1), nullif(u.name, ''), 'Removed user') person, a.kind, a.area, a.title, a.detail, 'log'::text src, a.id
      from activity_log a left join app_users u on u.user_id = a.user_id
     where a.workspace_id = ws and a.ref = p_loan::text and a.area in ('Loans', 'Collection lines')
    union all
    -- the loan entered before the activity log started (or its row was cleared)
    select l.created_at, coalesce(nullif(u.login_name, ''), nullif(u.mobile, ''), split_part(u.email, '@', 1), nullif(u.name, ''), '?'), case when l.imported then 'import' else 'add' end, 'Loans',
           case when l.imported then 'Loan and collections imported · Loan of ' else 'Loan of ' end || act_d(l.loan_date) || ' · ' || to_char(l.loan_amount, 'FM99,99,99,99,990'),
           case when l.imported then jsonb_build_object('collections', ic.n, 'collected', ic.amt) end, 'record', 0::bigint
      from (select count(*)::int n, coalesce(sum(c.amount), 0) amt from collections c where c.loan_id = p_loan and c.imported) ic
      left join app_users u on u.user_id = l.created_by
     where not exists (select 1 from activity_log a where a.workspace_id = ws and a.ref = p_loan::text and a.area = 'Loans' and a.kind = 'add')
    union all
    -- each collection with no "added" line in the log: as last saved
    select c.created_at, coalesce(nullif(u.login_name, ''), nullif(u.mobile, ''), split_part(u.email, '@', 1), nullif(u.name, ''), '?'), case when c.imported then 'import' else 'add' end, 'Collection lines',
           'Collection ' || act_d(c.coll_date) || ' · ' || to_char(c.amount, 'FM99,99,99,99,990'),
           jsonb_strip_nulls(jsonb_build_object('date', c.coll_date, 'amount', c.amount, 'paid in', la.name, 'narration', c.narration)), 'record', 0::bigint
      from collections c left join app_users u on u.user_id = c.created_by left join ledger_accounts la on la.id = c.ledger_id
     where c.loan_id = p_loan and not c.imported   -- imported collections: only the one "imported" line of the loan (migration 096)
       and not exists (select 1 from activity_log a where a.workspace_id = ws and a.ref = p_loan::text and a.area = 'Collection lines'
                         and a.kind = 'add' and a.detail->>'date' = c.coll_date::text)
  ) y
  order by y.at desc, y.id desc;
end $$;
revoke all on function rpt_loan_history(uuid) from public, anon;
grant execute on function rpt_loan_history(uuid) to authenticated;

-- rpt_my_recent (as in 20260101000089_recent_everyone.sql)
create or replace function rpt_my_recent(p_limit integer default 60, p_since timestamptz default null, p_all boolean default false)
returns table(at timestamptz, kind text, area text, title text, detail jsonb, company_id uuid, company text,
              link text, link_id uuid, link_date date, link_mode text, person text, mine boolean)
language plpgsql stable security definer set search_path = public as $$
declare me_id uuid := auth.uid(); ws uuid := current_ws(); everyone boolean := coalesce(p_all, false) and current_role_name() = 'admin';
begin
  if me_id is null then return; end if;
  return query
  with mine as (
    select a.*, row_number() over (partition by a.company_id, a.area, coalesce(a.ref, a.id::text) order by a.at desc, a.id desc) rn
      from activity_log a
     where a.workspace_id = ws and (a.user_id = me_id or (everyone and a.user_id is not null)) and act_money(a.area) and a.ref is not null
       and a.at > greatest(coalesce(p_since, now() - interval '7 days'), now() - interval '120 days')
       -- ONLY WHAT THE PERSON ENTERED THERE (owner: "the real source is the collection, not the Cash book"): a Cash / Bank
       -- book day changed by a loan or collection save in the same transaction (old 'L:' / 'C:' book lines replaced), a
       -- loan changed by a collection save (closed / active again) and a branch book day written by its Common company's
       -- split are left out
       and not (a.area in ('Cash book', 'Bank book') and exists (select 1 from activity_log b where b.txid = a.txid
                  and b.workspace_id = ws and b.area in ('Loans', 'Collections', 'Collection lines')))
       and not (a.area = 'Loans' and exists (select 1 from activity_log b where b.txid = a.txid
                  and b.workspace_id = ws and b.area in ('Collections', 'Collection lines')))
       and not (a.area in ('Cash book', 'Bank book') and exists (select 1 from activity_log b join companies pc on pc.id = b.company_id
                  where b.txid = a.txid and b.workspace_id = ws and b.area in ('Cash book', 'Bank book')
                    and pc.id = (select c2.parent_id from companies c2 where c2.id = a.company_id)))
       and a.company_id is not null and (current_role_name() = 'admin' or has_company_grant(a.company_id))
  ), last as (
    -- the ref as a uuid (a collection day's ref is company:date, so it gets none); CASE keeps the cast behind the test
    select m.*, case when m.ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then m.ref::uuid end uid
      from mine m where m.rn = 1 order by m.at desc, m.id desc limit greatest(1, least(coalesce(p_limit, 60), 300))
  )
  select l.at, l.kind, l.area, l.title, l.detail, l.company_id, c.name,
         case when l.area in ('Loans', 'Collection lines') and lo.id is not null then 'loan'
              when l.area = 'Collections' and cd.company_id is not null then 'coll'
              when l.area in ('Cash book', 'Bank book') and v.id is not null then 'book'
              when l.area = 'Journals' and j.id is not null then 'journal' end,
         coalesce(lo.id, case when v.mode = 'BANK' then v.header_ledger_id end, j.id),
         coalesce(cd.coll_date, v.vdate, j.jdate, case when l.area = 'Collection lines' then (l.detail->>'date')::date end),
         v.mode,
         coalesce(nullif(au.login_name, ''), nullif(au.mobile, ''), split_part(au.email, '@', 1), nullif(au.name, ''), '?'), l.user_id = me_id
    from last l
    left join companies c on c.id = l.company_id
    left join app_users au on au.user_id = l.user_id
    left join loans lo on l.area in ('Loans', 'Collection lines') and lo.id = l.uid
    left join vouchers v on l.area in ('Cash book', 'Bank book') and v.id = l.uid
    left join journals j on l.area = 'Journals' and j.id = l.uid
    left join collection_days cd on l.area = 'Collections' and cd.company_id = l.company_id
          and cd.coll_date = case when l.ref ~ ':[0-9]{4}-[0-9]{2}-[0-9]{2}$' then right(l.ref, 10)::date end
   order by l.at desc;
end $$;
revoke all on function rpt_my_recent(integer, timestamptz, boolean) from public, anon;
grant execute on function rpt_my_recent(integer, timestamptz, boolean) to authenticated;

-- rpt_loan_detail (as in 109) with 'by' and 'at'
create or replace function rpt_loan_detail(p_loan uuid, p_ason date, p_company uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l record; r record; co uuid;
begin
  select lo.*, p.name pname, p.code pcode, ln.name lname into l
    from loans lo join parties p on p.id = lo.party_id left join lines ln on ln.id = p.line_id
   where lo.id = p_loan and lo.parent_id is null;
  if not found then raise exception 'Loan not found'; end if;
  co := coalesce(p_company, l.company_id);
  perform 1 from report_companies(co, false);
  select * into r from loan_rpt_loans(co) x where x.id = p_loan;
  if not found then raise exception 'Loan not found'; end if;
  return jsonb_build_object(
    'loan', jsonb_build_object('id', l.id, 'loan_no', l.loan_no, 'old_no', l.old_no, 'customer', l.pname, 'party_code', l.pcode, 'line_name', l.lname,
                               'loan_date', l.loan_date, 'frequency', l.frequency, 'every_days', l.every_days, 'n_dues', l.n_dues,
                               'loan_amount', r.loan_amount, 'interest', r.interest, 'documents', r.documents, 'status', l.status, 'narration', l.narration,
                               'share', case when co <> l.company_id then round(r.f * 100, 2) end,
                               'full_amount', case when co <> l.company_id then l.loan_amount end),
    'dues', coalesce((select jsonb_agg(jsonb_build_object('due_no', a.due_no, 'due_date', a.due_date, 'amount', a.amount, 'paid', a.paid,
                                                         'paid_on', a.paid_on) order by a.due_no)
                        from loan_due_alloc(co, greatest(p_ason, l.loan_date), p_loan) a), '[]'),
    'collections', coalesce((select jsonb_agg(jsonb_build_object('coll_date', c.coll_date, 'line_no', c.line_no, 'amount', c.amount, 'book', la.name,
                                                                'mode', coalesce(cc.pay_mode, 'CASH'), 'narration', c.narration,
                                                                'by', coalesce(nullif(au.login_name, ''), nullif(au.mobile, ''), split_part(au.email, '@', 1), nullif(au.name, '')),
                                                                'at', cc.created_at)
                                              order by c.coll_date, c.line_no)
                               from loan_rpt_colls(co, p_ason, p_loan) c left join ledger_accounts la on la.id = c.ledger_id
                               left join collections cc on cc.id = c.id left join app_users au on au.user_id = cc.created_by), '[]'));
end $$;
revoke all on function rpt_loan_detail(uuid, date, uuid) from public;
grant execute on function rpt_loan_detail(uuid, date, uuid) to authenticated;

