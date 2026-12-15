-- =====================================================================
-- Migration 027: Workspaces (one per customer)
-- Safe to run more than once.
--   * A WORKSPACE sits above companies. Each workspace has its OWN companies, account groups,
--     ledger accounts, account heads, bank rules, saved bank layouts, pinned narrations and
--     Bank book groups. The 9 chart lines stay shared (fixed, read-only).
--   * Every user belongs to one workspace (app_users.workspace_id) and sees only that workspace.
--     Roles (admin, manager, agent, viewer) apply inside the user's workspace; "admin sees all
--     companies" now means all companies OF THAT WORKSPACE.
--   * Everything that exists today goes into the first workspace ("My workspace"): nothing is lost
--     and nothing changes on screen.
--   * Guards in the database refuse any row that mixes two workspaces (an entry posting to another
--     workspace's account, a branch under another workspace's company, ...).
--   * A workspace that is switched off (active = false) locks out all its users.
-- =====================================================================

create table if not exists workspaces (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
alter table workspaces enable row level security;

insert into workspaces (name) select 'My workspace' where not exists (select 1 from workspaces);

-- the first workspace: holds today's data; also used for rows added by the database owner (SQL editor)
create or replace function default_ws() returns uuid
language sql stable security definer set search_path = public as $$
  select id from workspaces order by created_at, id limit 1
$$;

alter table app_users add column if not exists workspace_id uuid references workspaces(id);
update app_users set workspace_id = default_ws() where workspace_id is null;
alter table app_users alter column workspace_id set not null;
create index if not exists app_users_ws_idx on app_users (workspace_id);

-- the signed-in user's workspace (null when not signed in)
create or replace function current_ws() returns uuid
language sql stable security definer set search_path = public as $$
  select workspace_id from app_users where user_id = auth.uid()
$$;
-- the workspace new rows go into: the user's own; for the database owner (no sign-in) the first one
create or replace function ws_default() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(current_ws(), default_ws())
$$;
grant execute on function current_ws() to authenticated;

drop policy if exists ws_read on workspaces;
create policy ws_read on workspaces for select using (id = (select current_ws()));
grant select on workspaces to authenticated;

-- a role counts only while the user AND the workspace are active
create or replace function current_role_name() returns text
language sql stable security definer set search_path = public as $$
  select u.role from app_users u join workspaces w on w.id = u.workspace_id
   where u.user_id = auth.uid() and u.active and w.active
$$;

-- ---------- the workspace column on every shared master ----------
do $$
declare t text;
begin
  foreach t in array array['companies','account_groups','ledger_accounts','account_heads','bank_rules',
                           'bank_formats','narration_pins','bank_book_groups'] loop
    execute format('alter table %I add column if not exists workspace_id uuid references workspaces(id)', t);
    execute format('update %I set workspace_id = default_ws() where workspace_id is null', t);
    execute format('alter table %I alter column workspace_id set default ws_default()', t);
    execute format('alter table %I alter column workspace_id set not null', t);
    execute format('create index if not exists %I on %I (workspace_id)', t || '_ws_idx', t);
    -- RESTRICTIVE: added on top of the existing role rules, so a row is seen / written only in its own workspace
    execute format('drop policy if exists %I on %I', t || '_ws', t);
    execute format('create policy %I on %I as restrictive for all using (workspace_id = (select current_ws())) with check (workspace_id = (select current_ws()))', t || '_ws', t);
  end loop;
end $$;

-- names and codes are unique INSIDE a workspace (two customers may both have "Cash" or a company "MAIN")
drop index if exists account_groups_name_uq;
create unique index if not exists account_groups_ws_name_uq on account_groups (workspace_id, lower(name));
drop index if exists ledger_accounts_lname_uq;
create unique index if not exists ledger_accounts_ws_name_uq on ledger_accounts (workspace_id, lower(name));
drop index if exists bank_rules_uniq;
create unique index if not exists bank_rules_ws_uniq on bank_rules (workspace_id, upper(trim(pattern)), coalesce(direction, ''));
alter table companies drop constraint if exists companies_code_key;
create unique index if not exists companies_ws_code_uq on companies (workspace_id, code);
-- each workspace sets its own 8 account heads
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'account_heads_pkey' and conrelid = 'account_heads'::regclass and array_length(conkey, 1) = 1) then
    alter table account_heads drop constraint account_heads_pkey;
    alter table account_heads add constraint account_heads_pkey primary key (workspace_id, head_key);
  end if;
end $$;

-- users: you see yourself and the people of your own workspace
drop policy if exists au_ws on app_users;
create policy au_ws on app_users as restrictive for all
  using (user_id = auth.uid() or workspace_id = (select current_ws()))
  with check (workspace_id = (select current_ws()));
drop policy if exists uc_ws on user_companies;
create policy uc_ws on user_companies as restrictive for all
  using (exists (select 1 from companies c where c.id = company_id and c.workspace_id = (select current_ws())));
drop policy if exists pl_ws on period_locks;
create policy pl_ws on period_locks as restrictive for all
  using (can_access_company(company_id)) with check (can_access_company(company_id));

-- a company is reachable only inside its own workspace (admin: all companies of the workspace)
create or replace function can_access_company(p_company uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select has_role(array['admin','manager','agent','viewer'])
     and exists (select 1 from companies c where c.id = p_company and c.workspace_id = current_ws())
     and (current_role_name() = 'admin'
          or exists (select 1 from user_companies uc where uc.user_id = auth.uid() and uc.company_id = p_company))
$$;

-- new sign-ins: the very first person creates the first workspace and is its admin.
-- A login made for a customer carries its workspace in app_metadata (only the server can set that);
-- anyone else waits, inactive, in the first workspace (as before).
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare first_user boolean; w uuid;
begin
  select not exists (select 1 from app_users) into first_user;
  begin
    w := nullif(to_jsonb(new) -> 'raw_app_meta_data' ->> 'workspace_id', '')::uuid;
  exception when others then w := null;
  end;
  if w is not null and not exists (select 1 from workspaces where id = w) then w := null; end if;
  if w is null then
    if not exists (select 1 from workspaces) then insert into workspaces (name) values ('My workspace'); end if;
    w := default_ws();
  end if;
  insert into app_users(user_id, email, name, role, active, workspace_id)
  values (new.id, new.email, split_part(new.email,'@',1),
          case when first_user then 'admin' else 'viewer' end, first_user, w);
  return new;
end $$;

-- ---------- guards: a row may not mix two workspaces ----------
create or replace function ws_of_ledger(p uuid) returns uuid
language sql stable security definer set search_path = public as $$ select workspace_id from ledger_accounts where id = p $$;
create or replace function ws_of_company(p uuid) returns uuid
language sql stable security definer set search_path = public as $$ select workspace_id from companies where id = p $$;
create or replace function ws_of_group(p uuid) returns uuid
language sql stable security definer set search_path = public as $$ select workspace_id from account_groups where id = p $$;

create or replace function ws_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare ok boolean := true;
begin
  if tg_op = 'UPDATE' and tg_table_name in ('companies','account_groups','ledger_accounts','account_heads','bank_rules','bank_formats','narration_pins','bank_book_groups') then
    if new.workspace_id is distinct from old.workspace_id then
      raise exception 'A record cannot be moved to another workspace' using errcode = '42501';
    end if;
  end if;
  case tg_table_name
    when 'ledger_accounts' then
      ok := new.group_id is null or ws_of_group(new.group_id) = new.workspace_id;
    when 'bank_book_groups' then
      ok := ws_of_group(new.group_id) = new.workspace_id;
    when 'account_heads', 'bank_rules', 'bank_formats', 'narration_pins' then
      ok := ws_of_ledger(new.ledger_id) = new.workspace_id;
    when 'companies' then
      ok := (new.parent_id is null or ws_of_company(new.parent_id) = new.workspace_id)
        and (new.transfer_company_id is null or ws_of_company(new.transfer_company_id) = new.workspace_id);
    when 'user_companies' then
      ok := (select workspace_id from app_users where user_id = new.user_id) = ws_of_company(new.company_id);
    when 'postings', 'bank_import_lines' then
      ok := ws_of_ledger(new.ledger_id) = ws_of_company(new.company_id);
    when 'vouchers' then
      ok := ws_of_ledger(new.header_ledger_id) = ws_of_company(new.company_id);
    when 'standing_entries' then
      ok := ws_of_ledger(new.ledger_id) = ws_of_company(new.company_id)
        and (new.bank_id is null or ws_of_ledger(new.bank_id) = ws_of_company(new.company_id));
    else ok := true;
  end case;
  if ok is false then   -- unknown (a missing row): the foreign key / not null rule reports it
    raise exception 'That belongs to another workspace' using errcode = '42501';
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['companies','account_groups','ledger_accounts','account_heads','bank_rules','bank_formats',
                           'narration_pins','bank_book_groups','user_companies','postings','bank_import_lines','vouchers','standing_entries'] loop
    execute format('drop trigger if exists ws_guard_trg on %I', t);
    execute format('create trigger ws_guard_trg before insert or update on %I for each row execute function ws_guard()', t);
  end loop;
end $$;

-- ---------- functions that looked at the whole list now look only at the user's workspace ----------
create or replace function get_heads(p_keys text[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare k text; out jsonb := '{}'; lid uuid; missing text[] := '{}';
begin
  for k in select unnest(p_keys) loop
    select ledger_id into lid from account_heads where head_key = k and workspace_id = ws_default();
    if lid is null then missing := missing || head_label(k);
    else out := out || jsonb_build_object(k, lid); end if;
  end loop;
  if array_length(missing,1) > 0 then
    raise exception 'Account heads not set: %. Set them once in Account heads.', array_to_string(missing, ', ');
  end if;
  return out;
end $$;

create or replace function head_ledger(p_key text) returns uuid
language sql stable security definer set search_path = public as $$
  select ledger_id from account_heads where head_key = p_key and workspace_id = ws_default()
$$;

create or replace function ledger_group_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare g record;
begin
  if new.group_id is null then
    select id into new.group_id from account_groups
     where workspace_id = new.workspace_id and lower(name) = case new.nature when 'Asset' then 'assets' when 'Liability' then 'liabilities' when 'Capital' then 'capital'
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

create or replace function set_company_users(p_company uuid, p_users uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can do this' using errcode = '42501'; end if;
  if not exists (select 1 from companies where id = p_company and workspace_id = current_ws()) then raise exception 'Company not found'; end if;
  delete from user_companies where company_id = p_company;
  insert into user_companies (user_id, company_id)
    select u.user_id, p_company from app_users u
     where u.user_id = any(coalesce(p_users,'{}'::uuid[])) and u.role <> 'admin' and u.workspace_id = current_ws();
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function set_user_companies(p_user uuid, p_companies uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can do this' using errcode = '42501'; end if;
  if not exists (select 1 from app_users where user_id = p_user and workspace_id = current_ws()) then raise exception 'User not found'; end if;
  delete from user_companies where user_id = p_user;
  insert into user_companies (user_id, company_id)
    select p_user, c.id from companies c where c.id = any(coalesce(p_companies,'{}'::uuid[])) and c.workspace_id = current_ws();
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function import_accounts_start(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g jsonb; a jsonb; c jsonb; k text;
  gid uuid; lid uuid; cid uuid; yid uuid; prev uuid;
  gmap jsonb := '{}'; lmap jsonb := '{}'; cmap jsonb := '{}';
  ys date := (p->'year'->>'start')::date; ye date := (p->'year'->>'end')::date;
  lines jsonb; n_open integer := 0;
  w uuid := current_ws();
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  if p->>'confirm' is distinct from 'CLEAR ALL' then raise exception 'Type CLEAR ALL to confirm that all accounts data may be removed'; end if;
  if ys is null or ye is null or ye <= ys then raise exception 'The financial year is not valid'; end if;

  -- 1. clear everything that hangs on the account master (only in this workspace)
  delete from postings where company_id in (select id from companies where workspace_id = w);
  delete from voucher_lines where voucher_id in (select id from vouchers where company_id in (select id from companies where workspace_id = w));
  delete from vouchers where company_id in (select id from companies where workspace_id = w);
  delete from journal_lines where journal_id in (select id from journals where company_id in (select id from companies where workspace_id = w));
  delete from journals where company_id in (select id from companies where workspace_id = w);
  delete from loan_payouts where loan_id in (select id from loans where company_id in (select id from companies where workspace_id = w));
  delete from loan_dues where loan_id in (select id from loans where company_id in (select id from companies where workspace_id = w));
  delete from loan_history where company_id in (select id from companies where workspace_id = w);
  delete from loans where parent_id is not null and company_id in (select id from companies where workspace_id = w);
  delete from loans where company_id in (select id from companies where workspace_id = w);
  delete from account_heads where workspace_id = w;
  delete from ledger_accounts where workspace_id = w;
  delete from account_groups where workspace_id = w;
  update financial_years set opening_from = null, opening_at = null where (opening_from is not null or opening_at is not null) and company_id in (select id from companies where workspace_id = w);

  -- 2. groups (old GROUP.DBF); the chart line decides Accounted in
  for g in select * from jsonb_array_elements(p->'groups') loop
    insert into account_groups (name, normal_side, show_schedule, with_address, chart_line_id)
      values (trim(g->>'name'), case when g->>'side' = 'CR' then 'CR' else 'DR' end, coalesce((g->>'schedule')::boolean, false),
              coalesce((g->>'address')::boolean, false), (select id from chart_lines where code = g->>'chart'))
      returning id into gid;
    gmap := gmap || jsonb_build_object(g->>'code', gid);
  end loop;

  -- 3. accounts (old ACMAST.DBF), common to all companies.
  --    Bank books now follow their GROUP (migration 026): the groups of the old 'BANK VCHER' accounts become Bank book groups.
  insert into bank_book_groups (group_id)
    select distinct (gmap->>(x->>'group'))::uuid from jsonb_array_elements(p->'accounts') x
     where x->>'kind' = 'Bank' and gmap->>(x->>'group') is not null
  on conflict do nothing;
  for a in select * from jsonb_array_elements(p->'accounts') loop
    if gmap->>(a->>'group') is null then raise exception 'Account % (%) has an unknown group %', a->>'code', a->>'name', a->>'group'; end if;
    insert into ledger_accounts (code, name, kind, group_id, address1, address2, address3, phone, cell, pincode)
      values (a->>'code', trim(a->>'name'), case when a->>'kind' = 'Bank' then 'Bank' else 'Normal' end, (gmap->>(a->>'group'))::uuid,
              nullif(trim(a->>'add1'),''), nullif(trim(a->>'add2'),''), nullif(trim(a->>'add3'),''),
              nullif(trim(a->>'phone'),''), nullif(trim(a->>'cell'),''), nullif(trim(a->>'pincode'),''))
      returning id into lid;
    lmap := lmap || jsonb_build_object(a->>'code', lid);
  end loop;

  -- 4. account heads (cash, loan, interest ...) by old account code
  for k in select jsonb_object_keys(coalesce(p->'heads','{}')) loop
    if lmap->>(p->'heads'->>k) is not null then
      insert into account_heads (head_key, ledger_id) values (k, (lmap->>(p->'heads'->>k))::uuid);
    end if;
  end loop;

  perform bank_kind_sync();   -- the Cash head is never a bank book

  -- 5. companies (one per old SITE), the financial year, and the opening balances (old ACBAL.ACOPBAL)
  for c in select * from jsonb_array_elements(p->'companies') loop
    if nullif(c->>'id','') is not null then
      cid := (c->>'id')::uuid;
      if not exists (select 1 from companies where id = cid and workspace_id = w and company_type <> 'BRANCH') then raise exception 'Company for site % not found (or it is a branch)', c->>'site'; end if;
      update companies set name = coalesce(nullif(trim(c->>'name'),''), name) where id = cid;
    else
      if exists (select 1 from companies where workspace_id = w and upper(code) = upper(trim(c->>'code'))) then
        raise exception 'A company with the code % already exists. Choose it in the list for site % instead of "New company", or use another code.', upper(trim(c->>'code')), c->>'site';
      end if;
      insert into companies (code, name, company_type, business, begin_date, end_date)
        values (upper(trim(c->>'code')), trim(c->>'name'), 'INDIVIDUAL', 'ACCOUNTS', ys, ye) returning id into cid;
    end if;
    select id into yid from financial_years where company_id = cid and start_date = ys and end_date = ye;
    if yid is null then
      if exists (select 1 from financial_years where company_id = cid and daterange(start_date, end_date, '[]') && daterange(ys, ye, '[]')) then
        raise exception 'Company % already has a financial year that overlaps % to %', c->>'name', ys, ye;
      end if;
      insert into financial_years (company_id, label, start_date, end_date) values (cid, fy_label(ys, ye), ys, ye) returning id into yid;
    end if;
    update financial_years set status = 'OPEN' where id = yid and status <> 'OPEN';
    cmap := cmap || jsonb_build_object(c->>'site', cid);

    select coalesce(jsonb_agg(jsonb_build_object('ledger_id', lmap->>(ob.value->>'code'), 'amount', round((ob.value->>'amount')::numeric, 2), 'narration', 'Opening balance')), '[]')
      into lines from jsonb_array_elements(coalesce(c->'opening','[]')) ob
     where coalesce((ob.value->>'amount')::numeric, 0) <> 0 and lmap->>(ob.value->>'code') is not null;
    select id into prev from financial_years where company_id = cid and end_date < ys order by end_date desc limit 1;
    if jsonb_array_length(lines) > 0 then
      if prev is null then perform repost_source(cid, 'opening', yid::text, ys, lines);
      else perform repost_source(cid, 'opening_adj', yid::text, ys,
             (select jsonb_agg(x || jsonb_build_object('narration', 'Opening balance adjustment')) from jsonb_array_elements(lines) x)); end if;
      n_open := n_open + jsonb_array_length(lines);
    end if;
  end loop;

  return jsonb_build_object('companies', cmap, 'ledgers', lmap, 'groups', (select count(*) from jsonb_object_keys(gmap)), 'accounts', (select count(*) from jsonb_object_keys(lmap)), 'opening_lines', n_open);
end $$;

create or replace function import_accounts_balances() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('company_id', company_id, 'code', code, 'amount', amt))
                     from (select p.company_id, l.code, sum(p.amount) amt from postings p join ledger_accounts l on l.id = p.ledger_id
                            where l.workspace_id = current_ws()
                            group by p.company_id, l.code) q), '[]');
end $$;

create or replace function set_bank_book_groups(p_groups uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare blocked text; w uuid := current_ws();
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can change the bank book groups' using errcode = '42501'; end if;
  p_groups := coalesce(p_groups, '{}');
  if exists (select 1 from unnest(p_groups) g where not exists (select 1 from account_groups where id = g and workspace_id = w)) then
    raise exception 'An account group was not found. Reload the screen and try again.';
  end if;
  -- accounts that would stop being bank books but already have Bank book entries
  select string_agg(l.name, ', ' order by l.name) into blocked from ledger_accounts l
   where l.workspace_id = w and l.kind = 'Bank' and not (l.group_id = any (p_groups)) and bank_book_used(l.id);
  if blocked is not null then
    raise exception 'These accounts have Bank book entries and must stay bank books: %. Keep their groups ticked.', blocked;
  end if;
  delete from bank_book_groups where workspace_id = w and not (group_id = any (p_groups));
  insert into bank_book_groups (group_id) select distinct g from unnest(p_groups) g on conflict do nothing;
  perform bank_kind_sync();
  return jsonb_build_object('groups', (select count(*) from bank_book_groups where workspace_id = w),
                            'banks', (select coalesce(jsonb_agg(name order by name), '[]') from ledger_accounts where workspace_id = w and kind = 'Bank' and active),
                            'bank_ids', (select coalesce(jsonb_agg(id), '[]') from ledger_accounts where workspace_id = w and kind = 'Bank'));
end $$;

create or replace function narration_pin(p_ledger uuid, p_text text, p_pin boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change saved narrations' using errcode = '42501'; end if;
  if ws_of_ledger(p_ledger) is distinct from current_ws() then raise exception 'Account not found'; end if;
  if length(trim(coalesce(p_text, ''))) = 0 then raise exception 'The narration is empty'; end if;
  if p_pin then
    insert into narration_pins(ledger_id, text, created_by) values (p_ledger, trim(p_text), auth.uid()) on conflict (ledger_id, text) do nothing;
  else
    delete from narration_pins where ledger_id = p_ledger and text = trim(p_text);
  end if;
end $$;

create or replace function narration_suggestions(p_company uuid, p_ledger uuid)
returns table (narration text, pinned boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not has_role(array['admin','manager','agent','viewer']) or not can_access_company(p_company)
     or ws_of_ledger(p_ledger) is distinct from current_ws() then return; end if;
  return query
  select t.narration, t.pinned from (
    select p.text as narration, true as pinned, 0 as k, p.created_at as d
      from narration_pins p where p.ledger_id = p_ledger
    union all
    select x.narration, false, 1, x.d from (
      select l.narration, max(v.vdate)::timestamptz as d
        from voucher_lines l join vouchers v on v.id = l.voucher_id
       where l.ledger_id = p_ledger and v.company_id = p_company
         and length(trim(coalesce(l.narration, ''))) > 0 and v.vdate >= current_date - 730
       group by l.narration order by max(v.vdate) desc limit 12) x
     where not exists (select 1 from narration_pins p where p.ledger_id = p_ledger and p.text = x.narration)
  ) t
  order by t.k, t.d desc
  limit 12;
end $$;

create or replace function bank_save_rule(p_pattern text, p_direction text, p_ledger uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change bank rules' using errcode = '42501'; end if;
  if length(trim(coalesce(p_pattern,''))) < 2 then raise exception 'Type at least 2 letters of the narration'; end if;
  if p_direction is not null and p_direction not in ('IN','OUT') then raise exception 'Direction must be In or Out'; end if;
  select id into rid from bank_rules where workspace_id = current_ws() and upper(trim(pattern)) = upper(trim(p_pattern)) and coalesce(direction,'') = coalesce(p_direction,'');
  if rid is null then
    insert into bank_rules(pattern, direction, ledger_id, created_by) values (upper(trim(p_pattern)), p_direction, p_ledger, auth.uid()) returning id into rid;
  else
    update bank_rules set ledger_id = p_ledger where id = rid;
  end if;
  return rid;
end $$;

create or replace function bank_delete_rule(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change bank rules' using errcode = '42501'; end if;
  delete from bank_rules where id = p_id and workspace_id = current_ws();
end $$;

create or replace function bank_save_format(p_ledger uuid, p_settings jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to import bank statements' using errcode = '42501'; end if;
  if ws_of_ledger(p_ledger) is distinct from current_ws() then raise exception 'Account not found'; end if;
  insert into bank_formats(ledger_id, settings, updated_by) values (p_ledger, p_settings, auth.uid())
    on conflict (ledger_id) do update set settings = excluded.settings, updated_by = auth.uid(), updated_at = now();
end $$;

create or replace function rpt_ledger(p_company uuid, p_ledger uuid, p_from date, p_to date, p_branches boolean default false)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ys date; la record; op numeric; rws jsonb; d numeric; c numeric;
begin
  perform 1 from report_companies(p_company, p_branches);
  if ws_of_ledger(p_ledger) is distinct from current_ws() then raise exception 'Account not found'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  select l.id, l.name, l.code, l.nature, g.name as gname into la
    from ledger_accounts l left join account_groups g on g.id = l.group_id where l.id = p_ledger;
  if not found then raise exception 'Account not found'; end if;
  ys := report_year_start(p_company, p_from);

  select coalesce(sum(po.amount), 0) into op
    from report_postings(p_company, p_branches) po
   where po.ledger_id = p_ledger
     and (po.post_date < p_from or (po.post_date = p_from and po.source_type in ('opening','opening_adj')))
     and (la.nature not in ('Income','Expense') or po.post_date >= ys);

  with x as (
    select po.*,
           -- rank among this account's lines in the same voucher with the same amount and narration (to pair them with voucher lines;
           -- such lines differ only in the account, so any order pairs every line once)
           row_number() over (partition by po.source_type, po.source_id, po.company_id, po.amount, coalesce(po.narration,'') order by po.created_at) as rk
      from report_postings(p_company, p_branches) po
     where po.ledger_id = p_ledger and po.post_date between p_from and p_to
       and not (po.post_date = p_from and po.source_type in ('opening','opening_adj'))),
  y as (
    select x.*, v.id as vid, v.header_ledger_id as hid, hl.name as book, hl.kind as bkind, j.jno,
           case
             when v.id is not null and x.ledger_id <> v.header_ledger_id then hl.name
             when v.id is not null then
               (select la2.name from (select vl.ledger_id, row_number() over (order by vl.line_no) as rk
                                        from voucher_lines vl
                                       where vl.voucher_id = v.id
                                         and vl.direction = case when x.amount > 0 then 'IN' else 'OUT' end
                                         and vl.amount = abs(x.amount)
                                         and coalesce(vl.narration,'') = coalesce(x.narration,'')) q
                  join ledger_accounts la2 on la2.id = q.ledger_id where q.rk = x.rk)
             else
               (select case when count(distinct o.ledger_id) = 1 then min(ol.name)
                            when count(distinct o.ledger_id) > 1 then min(ol.name) || ' + ' || (count(distinct o.ledger_id) - 1) || ' more' end
                  from postings o join ledger_accounts ol on ol.id = o.ledger_id
                 where o.company_id = x.company_id and o.source_type = x.source_type and o.source_id = x.source_id
                   and o.ledger_id <> x.ledger_id and sign(o.amount) <> sign(x.amount))
           end as contra
      from x
      left join vouchers v on x.source_type = 'voucher' and v.id::text = x.source_id
      left join ledger_accounts hl on hl.id = v.header_ledger_id
      left join journals j on x.source_type = 'journal' and j.id::text = x.source_id)
  select coalesce(jsonb_agg(jsonb_build_object(
           'date', y.post_date, 'type', y.source_type, 'source_id', y.source_id,
           'ref', case y.source_type
                    when 'voucher' then 'Voucher - ' || coalesce(y.book, '')
                    when 'journal' then 'Journal ' || coalesce(y.jno::text, '')
                    when 'opening' then 'Opening balance'
                    when 'opening_adj' then 'Opening balance adjustment'
                    when 'loan' then 'Loan'
                    when 'collection' then 'Collection'
                    else y.source_type end,
           'vtype', case when y.source_type = 'voucher' then (case when y.bkind = 'Bank' then 'bv' else 'cv' end)
                         when y.source_type = 'journal' then 'jv' else y.source_type end,
           'book', y.book, 'contra', y.contra, 'jno', y.jno,
           'company', y.company_code, 'narration', y.narration,
           'dr', case when y.amount > 0 then y.amount else 0 end,
           'cr', case when y.amount < 0 then -y.amount else 0 end) order by y.post_date, y.created_at, y.source_id, y.rk), '[]'::jsonb),
         coalesce(sum(case when y.amount > 0 then y.amount else 0 end), 0),
         coalesce(sum(case when y.amount < 0 then -y.amount else 0 end), 0)
    into rws, d, c
    from y;

  return jsonb_build_object('ledger', jsonb_build_object('id', la.id, 'name', la.name, 'code', la.code, 'nature', la.nature, 'group', la.gname),
                            'opening', op, 'rows', rws, 'dr', d, 'cr', c, 'closing', op + d - c);
end $$;

