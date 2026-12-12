-- =====================================================================
-- Migration 010: Account groups and Account chart (from the old GROUP.DBF and COA.DBF)
-- Run AFTER 009. Safe to run more than once.
--
--   chart_lines    = the old COA table: the lines of the report layout (Balance sheet, P&L ...)
--   account_groups = the old GROUP table: Accounted in (Trading P&L / P&L / Balance sheet),
--                    Should come in (Debit / Credit), With heading (schedule), Address needed,
--                    and the chart line the group reports under
--   ledger_accounts.group_id = the old ACMAST group; address fields for groups that ask for them
--   The account "nature" (Asset / Liability / Income / Expense) is now worked out from the group.
-- Common for all companies, like the ledger master.
-- =====================================================================

create table if not exists chart_lines (
  id          uuid primary key default gen_random_uuid(),
  code        text not null,
  ord         integer not null default 0,
  name        text not null,                         -- old DESC
  subtype     text not null default 'BS' check (subtype in ('WC','BS','TPL','PL')),   -- working capital / balance sheet / trading P&L / P&L
  report_type text,                                  -- old REPTYPE
  details     text,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
create unique index if not exists chart_lines_code_uq on chart_lines (lower(code));

create table if not exists account_groups (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  statement      text not null default 'BS' check (statement in ('TRADING','PL','BS')),   -- accounted in
  normal_side    text not null default 'DR' check (normal_side in ('DR','CR')),           -- should come in
  show_schedule  boolean not null default false,     -- with heading (shown as a schedule)
  with_address   boolean not null default false,     -- accounts in this group ask for address details
  chart_line_id  uuid references chart_lines(id),
  active         boolean not null default true,
  created_at     timestamptz not null default now()
);
create unique index if not exists account_groups_name_uq on account_groups (lower(name));

alter table ledger_accounts add column if not exists group_id uuid references account_groups(id);
alter table ledger_accounts add column if not exists address1 text;
alter table ledger_accounts add column if not exists address2 text;
alter table ledger_accounts add column if not exists address3 text;
alter table ledger_accounts add column if not exists phone    text;
alter table ledger_accounts add column if not exists cell     text;
alter table ledger_accounts add column if not exists pincode  text;
create index if not exists ledger_accounts_group_idx on ledger_accounts (group_id);

-- starter groups so that every existing account has a home (rename or add more any time)
insert into account_groups (name, statement, normal_side)
select v.name, v.statement, v.side from (values
  ('Assets','BS','DR'), ('Liabilities','BS','CR'), ('Capital','BS','CR'), ('Income','PL','CR'), ('Expenses','PL','DR')
) as v(name, statement, side)
where not exists (select 1 from account_groups g where lower(g.name) = lower(v.name));

-- the account's nature follows its group (a missing group is filled from the nature, so older code keeps working)
create or replace function ledger_group_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare g record;
begin
  if new.group_id is null then
    select id into new.group_id from account_groups
     where lower(name) = case new.nature when 'Asset' then 'assets' when 'Liability' then 'liabilities' when 'Capital' then 'capital'
                                         when 'Income' then 'income' else 'expenses' end limit 1;
  end if;
  if new.group_id is not null then
    select * into g from account_groups where id = new.group_id;
    if not found then raise exception 'Account group not found'; end if;
    new.nature := case
      when g.statement = 'BS' and g.normal_side = 'DR' then 'Asset'
      when g.statement = 'BS' and g.normal_side = 'CR' then (case when new.nature in ('Liability','Capital') then new.nature else 'Liability' end)
      when g.normal_side = 'DR' then 'Expense'
      else 'Income' end;
  end if;
  return new;
end $$;
drop trigger if exists ledger_group_rules_trg on ledger_accounts;
create trigger ledger_group_rules_trg before insert or update of group_id on ledger_accounts
  for each row execute function ledger_group_rules();

-- existing accounts get their starter group by their old type
update ledger_accounts l set group_id = g.id
  from account_groups g
 where l.group_id is null
   and lower(g.name) = case l.nature when 'Asset' then 'assets' when 'Liability' then 'liabilities' when 'Capital' then 'capital'
                                     when 'Income' then 'income' else 'expenses' end;

-- group rules: no deactivating a group that still has accounts; no changing Accounted in once entries exist
create or replace function account_groups_rules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.active and not new.active
     and exists (select 1 from ledger_accounts where group_id = new.id and active) then
    raise exception 'Some accounts are in this group. Move or deactivate them first.';
  end if;
  if tg_op = 'UPDATE' and (old.statement <> new.statement or old.normal_side <> new.normal_side)
     and exists (select 1 from postings p join ledger_accounts l on l.id = p.ledger_id where l.group_id = new.id) then
    raise exception 'Accounts in this group already have entries, so Accounted in and Should come in cannot be changed.';
  end if;
  return new;
end $$;
drop trigger if exists account_groups_rules_trg on account_groups;
create trigger account_groups_rules_trg before update on account_groups for each row execute function account_groups_rules();

-- after a group's rules change (allowed only while unused) the accounts follow
create or replace function account_groups_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.statement <> new.statement or old.normal_side <> new.normal_side then
    update ledger_accounts set group_id = new.id where group_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists account_groups_after_trg on account_groups;
create trigger account_groups_after_trg after update on account_groups for each row execute function account_groups_after();

-- ---------- access: everyone signed in reads; administrator and manager change ----------
alter table chart_lines enable row level security;
alter table account_groups enable row level security;
drop policy if exists cl_read on chart_lines;   create policy cl_read on chart_lines for select using (has_role(array['admin','manager','agent','viewer']));
drop policy if exists cl_ins on chart_lines;    create policy cl_ins on chart_lines for insert with check (has_role(array['admin','manager']));
drop policy if exists cl_upd on chart_lines;    create policy cl_upd on chart_lines for update using (has_role(array['admin','manager'])) with check (has_role(array['admin','manager']));
drop policy if exists ag_read on account_groups; create policy ag_read on account_groups for select using (has_role(array['admin','manager','agent','viewer']));
drop policy if exists ag_ins on account_groups;  create policy ag_ins on account_groups for insert with check (has_role(array['admin','manager']));
drop policy if exists ag_upd on account_groups;  create policy ag_upd on account_groups for update using (has_role(array['admin','manager'])) with check (has_role(array['admin','manager']));
grant select, insert, update on chart_lines, account_groups to authenticated;
