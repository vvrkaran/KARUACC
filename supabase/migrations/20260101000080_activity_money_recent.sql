-- TWO KINDS OF LOG (owner: "Logs 2 types: 1. transactions involving money - it shouldn't be cleared at all;
-- 2. activity log can be cleared"):
-- * MONEY rows = what was done to loans, collections (days and each line), the Cash / Bank book and journals.
--   They are NEVER removed: "Clear old records" leaves them, and a trigger refuses any delete of them
--   (only a workspace being removed as a whole may take them along).
-- * ACTIVITY rows = sign-ins, screens opened, imports, masters and settings: these may be cleared as before
--   (records older than 12 months, administrator, download first, type CLEAR).
-- RECENT ENTRIES (owner: "display Dashboard recent transactions based on the logged user's last activities, with a link
-- to the loan or collection or cash book"): rpt_my_recent lists the signed-in person's OWN latest money entries, one row
-- per loan / day / journal (its latest action), with what the app needs to open it.

create or replace function act_money(p_area text) returns boolean language sql immutable as $$
  select coalesce(p_area in ('Loans', 'Collections', 'Collection lines', 'Cash book', 'Bank book', 'Journals'), false) $$;

create or replace function activity_log_keep_money() returns trigger
language plpgsql as $$
begin
  -- pg_trigger_depth() > 1: the row goes because its workspace is removed (a cascade), which is allowed
  if act_money(old.area) and pg_trigger_depth() <= 1 then
    raise exception 'Records of money entries (loans, collections, cash / bank book, journals) are never cleared';
  end if;
  return old;
end $$;
drop trigger if exists activity_log_keep_money on activity_log;
create trigger activity_log_keep_money before delete on activity_log for each row execute function activity_log_keep_money();

-- the records that may be cleared before a date (activity only), oldest first, for the download before clearing
create or replace function rpt_activity_before(p_before date)
returns table(id bigint, at timestamptz, user_id uuid, person text, kind text, area text, title text, detail jsonb, company_id uuid, company text)
language plpgsql stable security definer set search_path = public as $$
declare ws uuid := current_ws();
begin
  if current_role_name() is distinct from 'admin' then raise exception 'Only the administrator can clear the activity log'; end if;
  if p_before is null then raise exception 'Enter the date'; end if;
  return query
  select a.id, a.at, a.user_id, coalesce(nullif(u.name, ''), u.login_name, u.email, 'Removed user'), a.kind, a.area, a.title, a.detail, a.company_id, c.name
    from activity_log a left join app_users u on u.user_id = a.user_id left join companies c on c.id = a.company_id
   where a.workspace_id = ws and a.at < p_before and not act_money(a.area) and a.kind <> 'purge'
   order by a.at, a.id;
end $$;
revoke all on function rpt_activity_before(date) from public, anon;
grant execute on function rpt_activity_before(date) to authenticated;

-- clear the ACTIVITY records before a date (at most activity_purge_limit()); money records and earlier "cleared" notes stay
create or replace function purge_activity(p_before date, p_confirm text)
returns integer
language plpgsql security definer set search_path = public as $$
declare ws uuid := current_ws(); n integer;
begin
  if current_role_name() is distinct from 'admin' then raise exception 'Only the administrator can clear the activity log'; end if;
  if coalesce(upper(trim(p_confirm)), '') <> 'CLEAR' then raise exception 'Type CLEAR to confirm'; end if;
  if p_before is null then raise exception 'Enter the date'; end if;
  if p_before > activity_purge_limit() then
    raise exception 'Only records older than 12 months can be cleared (choose % or earlier)', act_d(activity_purge_limit());
  end if;
  delete from activity_log where workspace_id = ws and at < p_before and not act_money(area) and kind <> 'purge';
  get diagnostics n = row_count;
  if n > 0 then
    insert into activity_log (workspace_id, user_id, kind, area, title, detail)
    values (ws, auth.uid(), 'purge', 'Activity log', 'Activity records before ' || act_d(p_before) || ' cleared (money entries kept)', jsonb_build_object('records', n));
  end if;
  return n;
end $$;
revoke all on function purge_activity(date, text) from public, anon;
grant execute on function purge_activity(date, text) to authenticated;

-- the signed-in person's own latest money entries (newest first), one row per item, only companies they may open
-- link: 'loan' (link_id = the loan), 'coll' (link_date = the collection day), 'book' (link_date, link_mode CASH / BANK,
-- link_id = the bank account), 'journal'; null when the item is gone (deleted)
create or replace function rpt_my_recent(p_limit integer default 30)
returns table(at timestamptz, kind text, area text, title text, detail jsonb, company_id uuid, company text,
              link text, link_id uuid, link_date date, link_mode text)
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); ws uuid := current_ws();
begin
  if uid is null then return; end if;
  return query
  with mine as (
    select a.*, row_number() over (partition by a.company_id, a.area, coalesce(a.ref, a.id::text) order by a.at desc, a.id desc) rn
      from activity_log a
     where a.workspace_id = ws and a.user_id = uid and act_money(a.area) and a.ref is not null
       and a.at > now() - interval '120 days'
       and a.company_id is not null and (current_role_name() = 'admin' or has_company_grant(a.company_id))
  ), last as (
    -- the ref as a uuid (a collection day's ref is company:date, so it gets none); CASE keeps the cast behind the test
    select m.*, case when m.ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then m.ref::uuid end uid
      from mine m where m.rn = 1 order by m.at desc, m.id desc limit greatest(1, least(coalesce(p_limit, 30), 200))
  )
  select l.at, l.kind, l.area, l.title, l.detail, l.company_id, c.name,
         case when l.area in ('Loans', 'Collection lines') and lo.id is not null then 'loan'
              when l.area = 'Collections' and cd.company_id is not null then 'coll'
              when l.area in ('Cash book', 'Bank book') and v.id is not null then 'book'
              when l.area = 'Journals' and j.id is not null then 'journal' end,
         coalesce(lo.id, case when v.mode = 'BANK' then v.header_ledger_id end, j.id),
         coalesce(cd.coll_date, v.vdate, j.jdate, case when l.area = 'Collection lines' then (l.detail->>'date')::date end),
         v.mode
    from last l
    left join companies c on c.id = l.company_id
    left join loans lo on l.area in ('Loans', 'Collection lines') and lo.id = l.uid
    left join vouchers v on l.area in ('Cash book', 'Bank book') and v.id = l.uid
    left join journals j on l.area = 'Journals' and j.id = l.uid
    left join collection_days cd on l.area = 'Collections' and cd.company_id = l.company_id
          and cd.coll_date = case when l.ref ~ ':[0-9]{4}-[0-9]{2}-[0-9]{2}$' then right(l.ref, 10)::date end
   order by l.at desc;
end $$;
revoke all on function rpt_my_recent(integer) from public, anon;
grant execute on function rpt_my_recent(integer) to authenticated;
