-- =====================================================================
-- Migration 013: report queries (Day book, Ledger, Profit & Loss, Balance Sheet, Working Capital)
-- Run AFTER 012. Safe to run more than once. Read only: nothing is written.
--
-- Rules used by every report
--   * Only companies the user may access. "With branches" adds the branches of a Common company
--     (the user needs access to all of them).
--   * Carry-forward postings (the 'opening' transfer into a later financial year) are NOT counted:
--     balance-sheet accounts are always the sum of everything posted up to the date, so a report never depends
--     on whether the opening transfer has been run. The first year's own opening balances (no earlier year) ARE counted.
--   * Income and Expense accounts count only inside the financial year (they start at zero each year).
--   * Day book leaves out opening postings.
-- =====================================================================

create or replace function report_companies(p_company uuid, p_branches boolean) returns setof uuid
language plpgsql stable security definer set search_path = public as $$
declare r record;
begin
  if not can_access_company(p_company) then
    raise exception 'You do not have access to this company' using errcode = '42501';
  end if;
  return next p_company;
  if p_branches then
    for r in select id, name from companies where parent_id = p_company order by name loop
      if not can_access_company(r.id) then
        raise exception 'You need access to branch "%" to include the branches', r.name using errcode = '42501';
      end if;
      return next r.id;
    end loop;
  end if;
end $$;

create or replace function report_year_start(p_company uuid, p_date date) returns date
language plpgsql stable security definer set search_path = public as $$
declare d date;
begin
  select start_date into d from financial_years where company_id = p_company and p_date between start_date and end_date;
  if d is null then
    raise exception 'No financial year covers % - add the year under Companies > Financial years', to_char(p_date,'DD/MM/YYYY');
  end if;
  return d;
end $$;

-- Does a posting count in running (cumulative) balances? Everything does EXCEPT the carry-forward opening postings
-- of a later year (they only repeat the previous year's closing). The first year's own opening balances and any
-- "opening_adj" corrections do count.
create or replace function counts_in_cumulative(p_source_type text, p_fy uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select not (p_source_type = 'opening' and exists (
           select 1 from financial_years fy
            where fy.id = p_fy and exists (select 1 from financial_years e where e.company_id = fy.company_id and e.end_date < fy.start_date)))
$$;

-- postings the reports may count
create or replace function report_postings(p_company uuid, p_branches boolean)
returns table(company_id uuid, company_code text, ledger_id uuid, post_date date, amount numeric,
              source_type text, source_id text, narration text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.company_id, c.code, p.ledger_id, p.post_date, p.amount, p.source_type, p.source_id, p.narration, p.created_at
    from postings p join companies c on c.id = p.company_id
   where p.company_id in (select * from report_companies(p_company, p_branches))
     and counts_in_cumulative(p.source_type, p.fy_id)
$$;

-- one row per account: opening, debit, credit, closing for the period
create or replace function rpt_balances(p_company uuid, p_from date, p_to date, p_branches boolean default false)
returns table(ledger_id uuid, ledger_name text, ledger_code text, nature text,
              group_id uuid, group_name text, normal_side text, show_schedule boolean,
              chart_code text, chart_ord integer, chart_name text, report_type text, subtype text,
              opening numeric, dr numeric, cr numeric, closing numeric)
language plpgsql stable security definer set search_path = public as $$
declare ys date;
begin
  perform 1 from report_companies(p_company, p_branches);     -- access check
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  ys := report_year_start(p_company, p_from);
  return query
  with agg as (
    select po.ledger_id as lid,
           sum(case when la.nature in ('Income','Expense')
                    then (case when po.post_date >= ys and po.post_date < p_from then po.amount else 0 end)
                    else (case when po.post_date < p_from then po.amount else 0 end) end)::numeric as op,
           sum(case when po.post_date between p_from and p_to and po.amount > 0 then po.amount else 0 end)::numeric as d,
           sum(case when po.post_date between p_from and p_to and po.amount < 0 then -po.amount else 0 end)::numeric as c
      from report_postings(p_company, p_branches) po
      join ledger_accounts la on la.id = po.ledger_id
     where po.post_date <= p_to
     group by po.ledger_id)
  select la.id, la.name, la.code, la.nature, g.id, coalesce(g.name, 'No group'), coalesce(g.normal_side, 'DR'), coalesce(g.show_schedule, false),
         cl.code, coalesce(cl.ord, 99), coalesce(cl.name, 'Other'),
         coalesce(cl.report_type, case g.statement when 'TRADING' then 'TPL' when 'PL' then 'PL' else 'BS' end),
         coalesce(cl.subtype, case g.statement when 'TRADING' then 'TPL' when 'PL' then 'PL' else 'BS' end),
         a.op, a.d, a.c, (a.op + a.d - a.c)
    from agg a
    join ledger_accounts la on la.id = a.lid
    left join account_groups g on g.id = la.group_id
    left join chart_lines cl on cl.id = g.chart_line_id
   where a.op <> 0 or a.d <> 0 or a.c <> 0
   order by coalesce(cl.ord, 99), coalesce(g.name, 'No group'), la.name;
end $$;

-- profit and loss of EARLIER years that was never closed to capital (so the balance sheet still balances)
create or replace function rpt_prior_pl(p_company uuid, p_asof date, p_branches boolean default false) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare ys date; v numeric;
begin
  perform 1 from report_companies(p_company, p_branches);
  ys := report_year_start(p_company, p_asof);
  select coalesce(sum(po.amount), 0) into v
    from report_postings(p_company, p_branches) po join ledger_accounts la on la.id = po.ledger_id
   where la.nature in ('Income','Expense') and po.post_date < ys;
  return v;
end $$;

-- Day book: every entry of the period, in the order it was made
create or replace function rpt_daybook(p_company uuid, p_from date, p_to date, p_branches boolean default false)
returns table(post_date date, source_type text, source_id text, ref text, company_code text,
              ledger_id uuid, ledger_name text, narration text, dr numeric, cr numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, p_branches);
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 92 then raise exception 'Choose at most about three months for the day book'; end if;
  return query
  select po.post_date, po.source_type, po.source_id,
         case po.source_type
           when 'voucher' then 'Voucher - ' || coalesce((select hl.name from vouchers v join ledger_accounts hl on hl.id = v.header_ledger_id where v.id::text = po.source_id), '')
           when 'journal' then 'Journal ' || coalesce((select j.jno::text from journals j where j.id::text = po.source_id), '')
           when 'loan' then 'Loan'
           when 'collection' then 'Collection'
           else po.source_type end,
         po.company_code, po.ledger_id, la.name, po.narration,
         case when po.amount > 0 then po.amount else 0 end,
         case when po.amount < 0 then -po.amount else 0 end
    from report_postings(p_company, p_branches) po
    join ledger_accounts la on la.id = po.ledger_id
   where po.post_date between p_from and p_to and po.source_type not in ('opening','opening_adj')
   order by po.post_date, po.created_at, po.source_id, (po.amount < 0), la.name
   limit 5000;
end $$;

-- Ledger: one account, opening balance, every entry with running balance
create or replace function rpt_ledger(p_company uuid, p_ledger uuid, p_from date, p_to date, p_branches boolean default false)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ys date; la record; op numeric; rws jsonb; d numeric; c numeric;
begin
  perform 1 from report_companies(p_company, p_branches);
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  select l.id, l.name, l.code, l.nature, g.name as gname into la
    from ledger_accounts l left join account_groups g on g.id = l.group_id where l.id = p_ledger;
  if not found then raise exception 'Account not found'; end if;
  ys := report_year_start(p_company, p_from);

  select coalesce(sum(po.amount), 0) into op
    from report_postings(p_company, p_branches) po
   where po.ledger_id = p_ledger and po.post_date < p_from
     and (la.nature not in ('Income','Expense') or po.post_date >= ys);

  select coalesce(jsonb_agg(jsonb_build_object(
           'date', x.post_date, 'type', x.source_type, 'ref', x.ref, 'company', x.company_code,
           'narration', x.narration, 'dr', case when x.amount > 0 then x.amount else 0 end,
           'cr', case when x.amount < 0 then -x.amount else 0 end) order by x.post_date, x.created_at, x.source_id), '[]'::jsonb),
         coalesce(sum(case when x.amount > 0 then x.amount else 0 end), 0),
         coalesce(sum(case when x.amount < 0 then -x.amount else 0 end), 0)
    into rws, d, c
    from (select po.*,
                 case po.source_type
                   when 'voucher' then 'Voucher - ' || coalesce((select hl.name from vouchers v join ledger_accounts hl on hl.id = v.header_ledger_id where v.id::text = po.source_id), '')
                   when 'journal' then 'Journal ' || coalesce((select j.jno::text from journals j where j.id::text = po.source_id), '')
                   when 'opening' then 'Opening balance'
                   when 'opening_adj' then 'Opening balance adjustment'
                   when 'loan' then 'Loan'
                   when 'collection' then 'Collection'
                   else po.source_type end as ref
            from report_postings(p_company, p_branches) po
           where po.ledger_id = p_ledger and po.post_date between p_from and p_to) x;

  return jsonb_build_object('ledger', jsonb_build_object('id', la.id, 'name', la.name, 'code', la.code, 'nature', la.nature, 'group', la.gname),
                            'opening', op, 'rows', rws, 'dr', d, 'cr', c, 'closing', op + d - c);
end $$;

grant execute on function counts_in_cumulative(text, uuid) to authenticated;
grant execute on function report_companies(uuid, boolean) to authenticated;
grant execute on function report_year_start(uuid, date) to authenticated;
grant execute on function report_postings(uuid, boolean) to authenticated;
grant execute on function rpt_balances(uuid, date, date, boolean) to authenticated;
grant execute on function rpt_prior_pl(uuid, date, boolean) to authenticated;
grant execute on function rpt_daybook(uuid, date, date, boolean) to authenticated;
grant execute on function rpt_ledger(uuid, uuid, date, date, boolean) to authenticated;
