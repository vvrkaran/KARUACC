-- =====================================================================
-- Migration 014: opening balances, any year, any status (admin / manager)
-- Run AFTER 013. Safe to run more than once.
--   FIRST year of a company : the opening balances are typed in (stored as 'opening' postings on the first day).
--   LATER years             : the opening balance is normally the previous year's closing balance. If you type a
--                             different figure, only the DIFFERENCE is stored (source 'opening_adj', dated on the
--                             first day of the year). The previous year is NOT touched, so it can stay finalized.
--                             The page shows which accounts differ from the previous year's closing.
--   Allowed in every year, including Closing and Finalized ones (a warning is shown for Finalized), by admin and
--   manager only. Totals may be out of balance while typing; the Balance Sheet shows the difference on its own line.
--   Amount sign: Debit +, Credit -.
-- =====================================================================

drop function if exists opening_year(uuid);
drop function if exists opening_list(uuid);
drop function if exists save_opening(uuid, jsonb);
drop function if exists set_opening_line(uuid, uuid, numeric);

-- the balance sheet balances brought forward into a new year (previous year's closing), compared with what was transferred.
-- Fixed here: the carry-forward postings of earlier years are not counted twice when a third (or later) year is transferred.
create or replace function opening_rows(p_new uuid)
returns table(company_id uuid, company_name text, ledger_id uuid, ledger_name text, closing numeric, posted numeric)
language sql stable security definer set search_path = public as $$
  with y as (select * from financial_years where id = p_new),
  grp as (
    select gy.id as gy_id, c.id as cid, c.name as cname
      from y join companies c on (c.id = y.company_id or c.parent_id = y.company_id)
      join financial_years gy on gy.company_id = c.id and gy.start_date = y.start_date
     where can_access_company(c.id)),
  cl as (
    select po.company_id cid, po.ledger_id, sum(po.amount) amt
      from postings po join y on po.post_date < y.start_date
     where po.company_id in (select cid from grp) and counts_in_cumulative(po.source_type, po.fy_id) group by 1, 2),
  ps as (
    select po.company_id cid, po.ledger_id, sum(po.amount) amt
      from postings po where po.source_type = 'opening' and po.fy_id in (select gy_id from grp) group by 1, 2)
  select g.cid, g.cname, la.id, la.name, coalesce(cl.amt,0), coalesce(ps.amt,0)
    from grp g join ledger_accounts la on la.nature in ('Asset','Liability','Capital')
    left join cl on cl.cid = g.cid and cl.ledger_id = la.id
    left join ps on ps.cid = g.cid and ps.ledger_id = la.id
   where coalesce(cl.amt,0) <> 0 or coalesce(ps.amt,0) <> 0
$$;

-- the year a call is about (must belong to the company)
create or replace function opening_year_row(p_company uuid, p_year uuid) returns financial_years
language plpgsql stable security definer set search_path = public as $$
declare y financial_years;
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select * into y from financial_years where id = p_year and company_id = p_company;
  if not found then raise exception 'Financial year not found'; end if;
  return y;
end $$;

-- opening balances of one year: [{ledger_id, opening, carried, adj}]
--   first year : opening = typed figure, carried = 0
--   later year : carried = previous year's closing (balance-sheet accounts), adj = correction typed here, opening = carried + adj
create or replace function opening_info(p_company uuid, p_year uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare y financial_years; prev financial_years; rws jsonb; first boolean;
begin
  y := opening_year_row(p_company, p_year);
  select * into prev from financial_years where company_id = p_company and end_date < y.start_date order by end_date desc limit 1;
  first := prev.id is null;
  if first then
    select coalesce(jsonb_agg(jsonb_build_object('ledger_id', ledger_id, 'opening', amt, 'carried', 0, 'adj', amt) order by amt desc), '[]'::jsonb) into rws
      from (select ledger_id, sum(amount) amt from postings where source_type = 'opening' and source_id = y.id::text and company_id = p_company group by ledger_id having sum(amount) <> 0) q;
  else
    select coalesce(jsonb_agg(jsonb_build_object('ledger_id', lid, 'opening', c + a, 'carried', c, 'adj', a) order by lid), '[]'::jsonb) into rws
      from (select coalesce(x.lid, z.lid) lid, coalesce(x.c, 0) c, coalesce(z.a, 0) a
              from (select po.ledger_id lid, sum(po.amount) c
                      from postings po join ledger_accounts la on la.id = po.ledger_id
                     where po.company_id = p_company and po.post_date < y.start_date and la.nature in ('Asset','Liability','Capital')
                       and counts_in_cumulative(po.source_type, po.fy_id) group by 1 having sum(po.amount) <> 0) x
              full join (select ledger_id lid, sum(amount) a from postings where company_id = p_company and source_type = 'opening_adj' and source_id = y.id::text group by 1 having sum(amount) <> 0) z on z.lid = x.lid) q
     where c <> 0 or a <> 0;
  end if;
  return jsonb_build_object('year', jsonb_build_object('id', y.id, 'label', y.label, 'start_date', y.start_date, 'status', y.status),
                            'first', first, 'prev_label', prev.label, 'rows', rws);
end $$;

-- set the opening balance of ONE account in one year to p_amount (0 = none).  Later years: stores only the difference.
create or replace function set_opening_line(p_company uuid, p_year uuid, p_ledger uuid, p_amount numeric) returns integer
language plpgsql security definer set search_path = public as $$
declare y financial_years; prev financial_years; cur jsonb; carried numeric := 0; adj numeric; nat text;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can enter opening balances' using errcode = '42501'; end if;
  y := opening_year_row(p_company, p_year);
  select nature into nat from ledger_accounts where id = p_ledger;
  if nat is null then raise exception 'Account not found'; end if;
  select * into prev from financial_years where company_id = p_company and end_date < y.start_date order by end_date desc limit 1;

  if prev.id is null then
    -- first year: the figure itself
    select coalesce(jsonb_agg(jsonb_build_object('ledger_id', ledger_id, 'amount', amt, 'narration', 'Opening balance')), '[]'::jsonb) into cur
      from (select ledger_id, sum(amount) amt from postings where source_type = 'opening' and source_id = y.id::text and company_id = p_company and ledger_id <> p_ledger group by ledger_id having sum(amount) <> 0) q;
    if coalesce(p_amount,0) <> 0 then cur := cur || jsonb_build_array(jsonb_build_object('ledger_id', p_ledger, 'amount', round(p_amount,2), 'narration', 'Opening balance')); end if;
    return repost_source(p_company, 'opening', y.id::text, y.start_date, cur);
  end if;

  -- later year: store the difference from the previous year's closing
  if nat in ('Asset','Liability','Capital') then
    select coalesce(sum(po.amount),0) into carried from postings po
     where po.company_id = p_company and po.ledger_id = p_ledger and po.post_date < y.start_date and counts_in_cumulative(po.source_type, po.fy_id);
  end if;
  adj := round(coalesce(p_amount,0) - carried, 2);
  select coalesce(jsonb_agg(jsonb_build_object('ledger_id', ledger_id, 'amount', amt, 'narration', 'Opening balance adjustment')), '[]'::jsonb) into cur
    from (select ledger_id, sum(amount) amt from postings where source_type = 'opening_adj' and source_id = y.id::text and company_id = p_company and ledger_id <> p_ledger group by ledger_id having sum(amount) <> 0) q;
  if adj <> 0 then cur := cur || jsonb_build_array(jsonb_build_object('ledger_id', p_ledger, 'amount', adj, 'narration', 'Opening balance adjustment')); end if;
  return repost_source(p_company, 'opening_adj', y.id::text, y.start_date, cur);
end $$;

grant execute on function opening_year_row(uuid, uuid) to authenticated;
grant execute on function opening_info(uuid, uuid) to authenticated;
grant execute on function set_opening_line(uuid, uuid, uuid, numeric) to authenticated;
