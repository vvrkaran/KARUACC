-- Owner: "COA directs only one thing - which book it goes to. Group is just a category (ignore other settings like
-- Should come in). Follow the general financial rule." A group's normal side (normal_side, "Should come in") now FOLLOWS
-- ITS CHART LINE and is never typed: 1 Current Assets, 2 Fixed Assets, 6 Trading, 8 Expenses, 9 Non-operative = Dr;
-- 3 Current Liabilities, 4 Long-term Liabilities, 5 Capital, 7 Income = Cr. Its accounts follow (account_groups_after
-- recalculates their nature). Reports already place a group by its chart line, so no figure moves.
create or replace function account_groups_from_chart() returns trigger
language plpgsql security definer set search_path = public as $$
declare rt text; c text;
begin
  if new.chart_line_id is not null then
    select report_type, code into rt, c from chart_lines where id = new.chart_line_id;
    new.statement := case rt when 'TPL' then 'TRADING' when 'PL' then 'PL' else 'BS' end;
    new.normal_side := case when c in ('3', '4', '5', '7') then 'CR' else 'DR' end;
  end if;
  return new;
end $$;

-- the groups already there follow their line once (a group without a chart line keeps what it has)
update account_groups g set normal_side = case when c.code in ('3', '4', '5', '7') then 'CR' else 'DR' end
  from chart_lines c
 where c.id = g.chart_line_id
   and g.normal_side is distinct from (case when c.code in ('3', '4', '5', '7') then 'CR' else 'DR' end);
