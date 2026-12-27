-- STANDARD POSTING ACCOUNTS IN EVERY WORKSPACE (owner: "any new workspace - A/C master should have default accounts to handle
-- the automatic postings of collections / loans / interest etc; check a new workspace has them when a company is created
-- under it; if imported and these are not there, create them; these accounts shouldn't be deleted; in my workspaces create
-- clean standard accounts (without them we cannot go on with Loans / Collections / Cash book) incl. Loan write-off and Bad
-- debts recovered; check all the standard accounts are there per workspace"). Safe to re-run.
--
-- ensure_std_heads(workspace): for each posting head the app NEEDS that the workspace has not set yet:
--     cash                Cash                  (chart line 1, a group like Cash / Assets, never a Bank book group)
--     loan                Loans Given           (chart line 1, a group like Loans Given / Loans & Advances; else a new "Loans Given" group)
--     interest            Interest Received     (chart line 7 Income)
--     documents           Document Charges      (chart line 7 Income)
--     mediator_commission Mediator Commission   (chart line 8 Expenses)
--     loan_writeoff       Loan Write-off        (chart line 8 Expenses)
--     bad_recovered       Bad Debts Recovered   (chart line 7 Income)
--   an ACTIVE account of the workspace with one of the usual names is used as it is (no double); else the account is made
--   in a group of that chart line (a usual name first; none: the standard group is made). A head that is set is never
--   changed. (collections is not used by any posting now and is left as it is.)
-- PENDING LOANS A/C = LOAN WRITE-OFF (owner: "Pending loans A/C means the same as Loan write-off; no need to add another,
-- rename it"): the old DOS "Pending loans" head IS the write-off account. So the separate head pending_loans goes away:
-- where a workspace has it and no Loan write-off head yet, its account BECOMES the Loan write-off head (the account itself
-- keeps its name); then every pending_loans head is removed and the key is no longer allowed. ensure_std_heads also takes an
-- account named "Pending loans (A/c)" for Loan write-off, and the import maps the old PENDING account to it.
-- Run: by owner_create_workspace, after every new company (trigger), by the app after an import (ensure_my_heads), and
-- once here for every workspace.
-- A posting account cannot be deleted (trigger; switching it off was already refused), and the app no longer offers
-- "Not set" for the needed heads (Settings > Posting Accounts Assignment).

-- Pending loans head -> Loan write-off head, then the key goes
insert into account_heads (workspace_id, head_key, ledger_id)
select p.workspace_id, 'loan_writeoff', p.ledger_id from account_heads p
 where p.head_key = 'pending_loans'
   and not exists (select 1 from account_heads w where w.workspace_id = p.workspace_id and w.head_key = 'loan_writeoff')
on conflict do nothing;
delete from account_heads where head_key = 'pending_loans';
do $$ begin
  alter table account_heads drop constraint if exists account_heads_head_key_check;
  alter table account_heads add constraint account_heads_head_key_check check (head_key in
    ('cash','loan','interest','documents','collections','mediator_commission','loan_writeoff','bad_recovered'));
end $$;

create or replace function std_group(p_ws uuid, p_chart text, p_pref text[], p_new text, p_side text) returns uuid
language plpgsql security definer set search_path = public as $$
declare g uuid;
begin
  select ag.id into g from account_groups ag join chart_lines cl on cl.id = ag.chart_line_id
   where ag.workspace_id = p_ws and ag.active and cl.code = p_chart
     and not exists (select 1 from bank_book_groups b where b.group_id = ag.id)
   order by (lower(trim(ag.name)) = any(p_pref)) desc, array_position(p_pref, lower(trim(ag.name))), ag.name
   limit 1;
  -- the loan head wants a loan group: only a group with a loan-like name is taken, else the standard one is made
  if g is not null and p_new = 'Loans Given' and not exists (select 1 from account_groups x where x.id = g and lower(trim(x.name)) = any(p_pref)) then g := null; end if;
  if g is null then
    select ag.id into g from account_groups ag where ag.workspace_id = p_ws and lower(trim(ag.name)) = lower(p_new) limit 1;
    if g is not null then
      update account_groups set active = true where id = g and not active;
    else
      insert into account_groups (workspace_id, name, normal_side, chart_line_id)
        values (p_ws, p_new, p_side, (select id from chart_lines where code = p_chart)) returning id into g;
    end if;
  end if;
  return g;
end $$;
revoke all on function std_group(uuid, text, text[], text, text) from public, anon, authenticated;

create or replace function ensure_std_heads(p_ws uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare d record; lid uuid; gid uuid; n integer := 0;
begin
  if p_ws is null or not exists (select 1 from workspaces where id = p_ws) then return 0; end if;
  for d in select * from (values
      ('cash',                'Cash',                array['cash','cash a/c','cash account','cash in hand'], '1', array['cash','cash in hand','cash & bank','assets','current assets'], 'Assets', 'DR'),
      ('loan',                'Loans Given',         array['loans given','loan','loans','loan a/c','loan account','loans a/c'], '1', array['loans given','loans & advances','loans and advances','loans','loan','loan accounts','loans (asset)'], 'Loans Given', 'DR'),
      ('interest',            'Interest Received',   array['interest received','interest','interest income','interest a/c','interest account'], '7', array['income','direct income','indirect income','other income','incomes'], 'Income', 'CR'),
      ('documents',           'Document Charges',    array['document charges','documents','document charge','document charges a/c','doc charges'], '7', array['income','direct income','indirect income','other income','incomes'], 'Income', 'CR'),
      ('mediator_commission', 'Mediator Commission', array['mediator commission','mediator','mediator commission a/c'], '8', array['expenses','indirect expenses','direct expenses','expense'], 'Expenses', 'DR'),
      ('loan_writeoff',       'Loan Write-off',      array['loan write-off','loan write off','loan writeoff','pending loans a/c','pending loans','pending loan a/c','pending loan','pending loans account','bad debts','bad debts written off','loan write-off a/c'], '8', array['expenses','indirect expenses','direct expenses','expense'], 'Expenses', 'DR'),
      ('bad_recovered',       'Bad Debts Recovered', array['bad debts recovered','bad debt recovered','bad debts recovery'], '7', array['income','other income','indirect income','direct income','incomes'], 'Income', 'CR')
    ) v(k, nm, alts, chart, gpref, gnew, side)
  loop
    if exists (select 1 from account_heads h where h.workspace_id = p_ws and h.head_key = d.k) then continue; end if;
    select la.id into lid from ledger_accounts la
     where la.workspace_id = p_ws and la.active and lower(trim(la.name)) = any(d.alts)
       and (d.k <> 'cash' or la.kind <> 'Bank')
     order by array_position(d.alts, lower(trim(la.name))) limit 1;
    if lid is null then
      gid := std_group(p_ws, d.chart, d.gpref, d.gnew, d.side);
      -- the standard name may exist switched off, or in use under another spelling: make it active again
      select la.id into lid from ledger_accounts la where la.workspace_id = p_ws and lower(trim(la.name)) = lower(d.nm) limit 1;
      if lid is not null then update ledger_accounts set active = true where id = lid and not active;
      else insert into ledger_accounts (workspace_id, name, group_id) values (p_ws, d.nm, gid) returning id into lid; end if;
    end if;
    insert into account_heads (workspace_id, head_key, ledger_id) values (p_ws, d.k, lid) on conflict do nothing;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function ensure_std_heads(uuid) from public, anon, authenticated;

-- the app calls this after an import (the administrator of the workspace, or the owner setting it up)
create or replace function ensure_my_heads() returns integer
language plpgsql security definer set search_path = public as $$
begin
  if current_role_name() is distinct from 'admin' then raise exception 'Only the administrator can do this' using errcode = '42501'; end if;
  return ensure_std_heads(current_ws());
end $$;
revoke all on function ensure_my_heads() from public, anon;
grant execute on function ensure_my_heads() to authenticated;

-- every new company: its workspace gets the standard accounts it lacks
create or replace function companies_std_heads() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform ensure_std_heads(new.workspace_id);
  return null;
end $$;
drop trigger if exists companies_std_heads_trg on companies;
create trigger companies_std_heads_trg after insert on companies for each row execute function companies_std_heads();

-- a posting account cannot be deleted (choose another account for that head first)
create or replace function ledger_protect_heads_del() returns trigger
language plpgsql as $$
declare hk text;
begin
  select head_key into hk from account_heads where ledger_id = old.id limit 1;
  if hk is not null then
    raise exception 'This account is used as a posting account (%). Choose another account for it in Settings > Posting Accounts Assignment first.', head_label(hk);
  end if;
  return old;
end $$;
drop trigger if exists ledger_protect_heads_del_trg on ledger_accounts;
create trigger ledger_protect_heads_del_trg before delete on ledger_accounts for each row execute function ledger_protect_heads_del();

-- a new workspace starts with them (as in migration 028, plus the standard accounts)
create or replace function owner_create_workspace(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare w uuid; ga uuid; gb uuid; cash uuid;
begin
  perform assert_owner();
  p_name := trim(coalesce(p_name, ''));
  if length(p_name) < 2 then raise exception 'Type a name for the workspace (at least 2 letters)'; end if;
  if exists (select 1 from workspaces where lower(name) = lower(p_name)) then raise exception 'A workspace called "%" already exists', p_name; end if;
  insert into workspaces (name, created_by) values (p_name, auth.uid()) returning id into w;
  -- account groups, each on its chart line
  insert into account_groups (workspace_id, name, normal_side, chart_line_id)
  select w, v.name, v.side, (select id from chart_lines where code = v.chart)
    from (values ('Assets','DR','1'), ('Bank Accounts','DR','1'), ('Fixed Assets','DR','2'), ('Liabilities','CR','3'),
                 ('Loans Taken','CR','4'), ('Capital','CR','5'), ('Income','CR','7'), ('Expenses','DR','8')) as v(name, side, chart);
  select id into ga from account_groups where workspace_id = w and name = 'Assets';
  select id into gb from account_groups where workspace_id = w and name = 'Bank Accounts';
  insert into bank_book_groups (workspace_id, group_id) values (w, gb);
  insert into ledger_accounts (workspace_id, code, name, nature, group_id) values (w, 'CASH', 'Cash', 'Asset', ga) returning id into cash;
  insert into account_heads (workspace_id, head_key, ledger_id) values (w, 'cash', cash);
  perform ensure_std_heads(w);   -- Loans Given, Interest Received, Document Charges, Mediator Commission, Loan Write-off, Bad Debts Recovered
  return w;
end $$;
grant execute on function owner_create_workspace(text) to authenticated;

-- every workspace now (the ones already in use keep every head they have; only the missing ones are added)
do $$
declare w record; n integer;
begin
  for w in select id, name from workspaces loop
    n := ensure_std_heads(w.id);
    if n > 0 then raise notice 'Workspace %: % standard accounts set', w.name, n; end if;
  end loop;
end $$;
