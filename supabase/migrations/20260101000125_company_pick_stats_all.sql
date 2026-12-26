-- COMPANY SELECTION FIGURES, EVERY PACKAGE (owner, showing the Select company pop-up of a login in several workspaces:
-- "It is not loading. Also none give '--'"). Migration 124 counted only the CURRENT workspace's companies (the others
-- waited for ever) and checked "opening carried forward" once per Cash posting. Now:
--   company_pick_stats(p_ids)  the companies asked for (the ones in the list on screen), limited to those the person may
--                              open: the current workspace's (my_company_ids) and any other workspace's (my_ws_companies)
--   cash                       each company's own workspace Cash head (account_heads), the end of today
--   carried openings           the years that follow an earlier year, worked out ONCE (as counts_in_cumulative)
-- Read only, grouped counts (one pass per table).
drop function if exists company_pick_stats();

create or replace function company_pick_stats(p_ids uuid[])
returns table (company_id uuid, book_lines bigint, journals bigint, loans bigint, receipts bigint, cash numeric)
language sql stable security definer set search_path = public as $$
  with ok as (select unnest((select my_company_ids())::uuid[]) as id
              union select w.id from my_ws_companies() w),
  cos as (select c.id, c.workspace_id from companies c
           where c.id = any (p_ids) and c.id in (select id from ok)),
  cashh as (select c.id as company_id, h.ledger_id from cos c
              join account_heads h on h.workspace_id = c.workspace_id and h.head_key = 'cash'),
  carried as (select fy.id from financial_years fy where fy.company_id in (select id from cos)
                and exists (select 1 from financial_years e where e.company_id = fy.company_id and e.end_date < fy.start_date)),
  bl as (select v.company_id, count(*) n from vouchers v join voucher_lines l on l.voucher_id = v.id
          where v.company_id in (select id from cos) group by v.company_id),
  jn as (select j.company_id, count(*) n from journals j where j.company_id in (select id from cos) group by j.company_id),
  ln as (select l.company_id, count(*) n from loans l where l.company_id in (select id from cos) group by l.company_id),
  rc as (select c.company_id, count(*) n from collections c where c.company_id in (select id from cos) group by c.company_id),
  cs as (select p.company_id, sum(p.amount) s from postings p join cashh x on x.company_id = p.company_id and x.ledger_id = p.ledger_id
          where p.post_date <= current_date
            and not (p.source_type = 'opening' and p.fy_id in (select id from carried))
          group by p.company_id)
  select c.id, coalesce(bl.n, 0), coalesce(jn.n, 0), coalesce(ln.n, 0), coalesce(rc.n, 0), coalesce(cs.s, 0)
    from cos c left join bl on bl.company_id = c.id left join jn on jn.company_id = c.id left join ln on ln.company_id = c.id
    left join rc on rc.company_id = c.id left join cs on cs.company_id = c.id
$$;
revoke all on function company_pick_stats(uuid[]) from public, anon;
grant execute on function company_pick_stats(uuid[]) to authenticated;
