-- GROUP ORDER (owner: "how can the groups be ordered? Provide me a UI to do that"): each account group may have a place
-- within its chart line (sort_order; empty = after the ordered ones, A-Z). Set in Settings > Chart of accounts (Order).
-- The reports list the groups by chart line, then this order, then the name.
alter table account_groups add column if not exists sort_order integer;

CREATE OR REPLACE FUNCTION public.rpt_balances(p_company uuid, p_from date, p_to date, p_branches boolean DEFAULT false)
 RETURNS TABLE(ledger_id uuid, ledger_name text, ledger_code text, nature text, group_id uuid, group_name text, normal_side text, show_schedule boolean, chart_code text, chart_ord integer, chart_name text, report_type text, subtype text, opening numeric, dr numeric, cr numeric, closing numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
   order by coalesce(cl.ord, 99), g.sort_order nulls last, coalesce(g.name, 'No group'), la.name;
end $function$;

-- the groups of one chart line in the order given (1, 2, 3 ...): admin / manager, this workspace only
create or replace function set_group_order(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can change the group order' using errcode = '42501'; end if;
  update account_groups g set sort_order = x.i
    from unnest(p_ids) with ordinality as x(id, i)
   where g.id = x.id and g.workspace_id = current_ws();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function set_group_order(uuid[]) from public;
grant execute on function set_group_order(uuid[]) to authenticated;
notify pgrst, 'reload schema';
