-- 096: LOAN ACTIVITY: IMPORTED COLLECTIONS ON ONE LINE (owner: "you make one entry like 'Loan / Collection imported' in the
-- activity; for each collection line it is showing - no need; keep imported only for the loan"): rpt_loan_history no longer
-- lists each imported collection; an imported loan's own line reads "Loan and collections imported · Loan of <date> ·
-- <amount>" with detail {collections: N, collected: total}. Collections typed in the app are listed as before. Safe to re-run.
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
    select a.at, coalesce(nullif(u.name, ''), u.login_name, u.email, 'Removed user') person, a.kind, a.area, a.title, a.detail, 'log'::text src, a.id
      from activity_log a left join app_users u on u.user_id = a.user_id
     where a.workspace_id = ws and a.ref = p_loan::text and a.area in ('Loans', 'Collection lines')
    union all
    -- the loan entered before the activity log started (or its row was cleared)
    select l.created_at, coalesce(nullif(u.name, ''), u.login_name, u.email, '?'), case when l.imported then 'import' else 'add' end, 'Loans',
           case when l.imported then 'Loan and collections imported · Loan of ' else 'Loan of ' end || act_d(l.loan_date) || ' · ' || to_char(l.loan_amount, 'FM99,99,99,99,990'),
           case when l.imported then jsonb_build_object('collections', ic.n, 'collected', ic.amt) end, 'record', 0::bigint
      from (select count(*)::int n, coalesce(sum(c.amount), 0) amt from collections c where c.loan_id = p_loan and c.imported) ic
      left join app_users u on u.user_id = l.created_by
     where not exists (select 1 from activity_log a where a.workspace_id = ws and a.ref = p_loan::text and a.area = 'Loans' and a.kind = 'add')
    union all
    -- each collection with no "added" line in the log: as last saved
    select c.created_at, coalesce(nullif(u.name, ''), u.login_name, u.email, '?'), case when c.imported then 'import' else 'add' end, 'Collection lines',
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
