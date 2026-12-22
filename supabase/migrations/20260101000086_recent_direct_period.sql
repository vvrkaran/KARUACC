-- RECENT ENTRIES (owner): 1. only the person's OWN direct entries: a Cash / Bank book day changed by a loan or collection
-- save (its old book lines replaced), a loan changed by a collection save and a branch book day written by the Common
-- split are not listed; 2. a period (Today / Last week (default) / Last month / Last 3 months): p_since.
drop function if exists rpt_my_recent(integer);
create or replace function rpt_my_recent(p_limit integer default 60, p_since timestamptz default null)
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
revoke all on function rpt_my_recent(integer, timestamptz) from public, anon;
grant execute on function rpt_my_recent(integer, timestamptz) to authenticated;
