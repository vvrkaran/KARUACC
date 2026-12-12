-- =====================================================================
-- Migration 011: the Account chart is a FIXED list (from the old COA.DBF)
-- Run AFTER 010. Safe to run more than once.
--   REPTYPE (report):  BS = Balance Sheet, TPL = Trading P&L, PL = Profit & Loss
--   SUBTYPE (section): WC = Working Capital, BS = Balance Sheet, TPL = Trading P&L, PL = Profit & Loss,
--                      NPL = Non-operative income / expense
--   Reports use REPTYPE to choose the report and SUBTYPE for the section inside it.
--   A group's "Accounted in" now follows its chart line.
-- =====================================================================

alter table chart_lines drop constraint if exists chart_lines_subtype_check;
alter table chart_lines add constraint chart_lines_subtype_check check (subtype in ('WC','BS','TPL','PL','NPL'));
update chart_lines set report_type = 'BS' where report_type is null or report_type not in ('BS','TPL','PL');
alter table chart_lines drop constraint if exists chart_lines_reptype_check;
alter table chart_lines add constraint chart_lines_reptype_check check (report_type in ('BS','TPL','PL'));

-- the nine fixed lines
insert into chart_lines (code, ord, name, report_type, subtype, active) values
  ('1', 1, 'Current Assets',          'BS',  'WC',  true),
  ('2', 3, 'Fixed Assets',            'BS',  'BS',  true),
  ('3', 2, 'Current Liabilities',     'BS',  'WC',  true),
  ('4', 4, 'LongTerm Liabilities',    'BS',  'BS',  true),
  ('5', 5, 'Capital Accounts',        'BS',  'BS',  true),
  ('6', 6, 'Trading A/C',             'TPL', 'TPL', true),
  ('7', 7, 'Income',                  'PL',  'PL',  true),
  ('8', 8, 'Expenses',                'PL',  'PL',  true),
  ('9', 9, 'NonOperative Inc/Exp',    'PL',  'NPL', true)
on conflict ((lower(code))) do update
  set ord = excluded.ord, name = excluded.name, report_type = excluded.report_type, subtype = excluded.subtype, active = true;
-- anything else that was typed in earlier is switched off
update chart_lines set active = false where code not in ('1','2','3','4','5','6','7','8','9');

-- the list cannot be edited from the app
drop policy if exists cl_ins on chart_lines;
drop policy if exists cl_upd on chart_lines;
revoke insert, update, delete on chart_lines from authenticated;

-- a group's "Accounted in" follows its chart line (fires before the other group rules)
create or replace function account_groups_from_chart() returns trigger
language plpgsql security definer set search_path = public as $$
declare rt text;
begin
  if new.chart_line_id is not null then
    select report_type into rt from chart_lines where id = new.chart_line_id;
    new.statement := case rt when 'TPL' then 'TRADING' when 'PL' then 'PL' else 'BS' end;
  end if;
  return new;
end $$;
drop trigger if exists account_groups_0_chart_trg on account_groups;
create trigger account_groups_0_chart_trg before insert or update on account_groups
  for each row execute function account_groups_from_chart();

-- starter groups report under a sensible line (change them in Account groups)
update account_groups g set chart_line_id = c.id
  from chart_lines c
 where g.chart_line_id is null
   and ((lower(g.name) = 'assets'      and c.code = '1')
     or (lower(g.name) = 'liabilities' and c.code = '3')
     or (lower(g.name) = 'capital'     and c.code = '5')
     or (lower(g.name) = 'income'      and c.code = '7')
     or (lower(g.name) = 'expenses'    and c.code = '8'));
