-- COMPANY SELECTION FIGURES (owner: "I need to know any transactions as a count and Cash Balance (today)" in the company
-- selection search screen): one call for every company the person may open in the current workspace:
--   book_lines  Cash / Bank book lines        journals     journal entries
--   loans       loans in the company's own books: a loan company its loans, a branch its share loans (each row once)
--   receipts    collection lines              cash         the Cash head's balance at the end of today (as the Cash book)
-- Read only. Grouped counts (one pass per table), never one look-up per company.
create or replace function company_pick_stats()
returns table (company_id uuid, book_lines bigint, journals bigint, loans bigint, receipts bigint, cash numeric)
language sql stable security definer set search_path = public as $$
  with my as (select unnest((select my_company_ids())::uuid[]) as id),
  cos as (select c.id from companies c join my on my.id = c.id where c.workspace_id = (select current_ws())),
  cashh as (select head_ledger('cash') as id),
  bl as (select v.company_id, count(*) n from vouchers v join voucher_lines l on l.voucher_id = v.id
          where v.company_id in (select id from cos) group by v.company_id),
  jn as (select j.company_id, count(*) n from journals j where j.company_id in (select id from cos) group by j.company_id),
  ln as (select l.company_id, count(*) n from loans l where l.company_id in (select id from cos) group by l.company_id),
  rc as (select c.company_id, count(*) n from collections c where c.company_id in (select id from cos) group by c.company_id),
  cs as (select p.company_id, sum(p.amount) s from postings p
          where p.company_id in (select id from cos) and p.ledger_id = (select id from cashh) and p.post_date <= current_date
            and counts_in_cumulative(p.source_type, p.fy_id) group by p.company_id)
  select c.id, coalesce(bl.n, 0), coalesce(jn.n, 0), coalesce(ln.n, 0), coalesce(rc.n, 0), coalesce(cs.s, 0)
    from cos c left join bl on bl.company_id = c.id left join jn on jn.company_id = c.id left join ln on ln.company_id = c.id
    left join rc on rc.company_id = c.id left join cs on cs.company_id = c.id
$$;
revoke all on function company_pick_stats() from public, anon;
grant execute on function company_pick_stats() to authenticated;
