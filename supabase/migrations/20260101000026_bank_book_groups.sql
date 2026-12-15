-- 026: Bank books follow account GROUPS (Settings > Bank books, shared by all users).
-- Before: each account had Book = Normal / Bank on its own form. Now the admin / manager chooses one or more groups;
-- every active account in those groups is a bank book (has its own Bank book), all others are not.
-- ledger_accounts.kind stays (all earlier checks use it) but is now DERIVED: a trigger sets it from the group.
-- The Cash head is never a bank book. An account that already has Bank book entries (or a Bank standing entry)
-- cannot stop being a bank book: changing the groups (or its group) is refused, naming it.
-- The migration itself changes no account: the groups of today's Bank accounts are pre-ticked, and every account's
-- Book is recalculated when Settings > Bank books is saved (or when an account is added / edited).
-- Safe to re-run.

do $$ begin
  if to_regclass('public.bank_book_groups') is null then
    create table bank_book_groups (
      group_id   uuid primary key references account_groups(id) on delete cascade,
      created_by uuid references auth.users(id) default auth.uid(),
      created_at timestamptz not null default now()
    );
    -- first time only: the groups that hold today's Bank accounts
    insert into bank_book_groups (group_id)
      select distinct group_id from ledger_accounts where kind = 'Bank' and group_id is not null;
  end if;
end $$;

alter table bank_book_groups enable row level security;
drop policy if exists bbg_read on bank_book_groups;
create policy bbg_read on bank_book_groups for select using (has_role(array['admin','manager','agent','viewer']));
-- no write policies: only set_bank_book_groups() changes it

-- 'Bank' when the account's group is a Bank book group (never for the Cash head)
create or replace function bank_kind_for(p_ledger uuid, p_group uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when p_group is not null
               and exists (select 1 from bank_book_groups where group_id = p_group)
               and not exists (select 1 from account_heads where head_key = 'cash' and ledger_id = p_ledger)
              then 'Bank' else 'Normal' end
$$;

-- does this account have Bank book entries (or a Bank standing entry)?
create or replace function bank_book_used(p_ledger uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from vouchers where header_ledger_id = p_ledger and mode = 'BANK')
      or exists (select 1 from standing_entries where bank_id = p_ledger and mode = 'BANK')
$$;

create or replace function ledger_bank_kind() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.kind := bank_kind_for(new.id, new.group_id);
  if tg_op = 'UPDATE' and old.kind = 'Bank' and new.kind = 'Normal' and bank_book_used(old.id) then
    raise exception '% has Bank book entries, so it must stay a bank book. Keep it in a Bank book group (Settings > Bank books).', old.name;
  end if;
  return new;
end $$;
drop trigger if exists ledger_kind_bank_trg on ledger_accounts;
-- "ledger_kind..." sorts after "ledger_group_rules_trg", so it runs after the group is filled in (triggers run in name order)
create trigger ledger_kind_bank_trg before insert or update of group_id, kind on ledger_accounts
  for each row execute function ledger_bank_kind();

-- set every account's kind from the groups (only rows that change; the trigger checks each)
create or replace function bank_kind_sync() returns void
language plpgsql security definer set search_path = public as $$
begin
  update ledger_accounts l set kind = bank_kind_for(l.id, l.group_id)
   where l.kind is distinct from bank_kind_for(l.id, l.group_id);
end $$;

-- Settings > Bank books: replace the list of groups (admin / manager)
create or replace function set_bank_book_groups(p_groups uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare blocked text;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can change the bank book groups' using errcode = '42501'; end if;
  p_groups := coalesce(p_groups, '{}');
  if exists (select 1 from unnest(p_groups) g where not exists (select 1 from account_groups where id = g)) then
    raise exception 'An account group was not found. Reload the screen and try again.';
  end if;
  -- accounts that would stop being bank books but already have Bank book entries
  select string_agg(l.name, ', ' order by l.name) into blocked from ledger_accounts l
   where l.kind = 'Bank' and not (l.group_id = any (p_groups)) and bank_book_used(l.id);
  if blocked is not null then
    raise exception 'These accounts have Bank book entries and must stay bank books: %. Keep their groups ticked.', blocked;
  end if;
  delete from bank_book_groups where not (group_id = any (p_groups));
  insert into bank_book_groups (group_id) select distinct g from unnest(p_groups) g on conflict do nothing;
  perform bank_kind_sync();
  return jsonb_build_object('groups', (select count(*) from bank_book_groups),
                            'banks', (select coalesce(jsonb_agg(name order by name), '[]') from ledger_accounts where kind = 'Bank' and active),
                            'bank_ids', (select coalesce(jsonb_agg(id), '[]') from ledger_accounts where kind = 'Bank'));
end $$;

revoke all on function set_bank_book_groups(uuid[]) from public;
grant execute on function set_bank_book_groups(uuid[]) to authenticated;
revoke all on function bank_kind_sync() from public;
revoke all on function bank_kind_sync() from authenticated;
grant select on bank_book_groups to authenticated;


-- the old DOS accounts import: Bank books come from the groups of the old 'BANK VCHER' accounts
create or replace function import_accounts_start(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g jsonb; a jsonb; c jsonb; k text;
  gid uuid; lid uuid; cid uuid; yid uuid; prev uuid;
  gmap jsonb := '{}'; lmap jsonb := '{}'; cmap jsonb := '{}';
  ys date := (p->'year'->>'start')::date; ye date := (p->'year'->>'end')::date;
  lines jsonb; n_open integer := 0;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  if p->>'confirm' is distinct from 'CLEAR ALL' then raise exception 'Type CLEAR ALL to confirm that all accounts data may be removed'; end if;
  if ys is null or ye is null or ye <= ys then raise exception 'The financial year is not valid'; end if;

  -- 1. clear everything that hangs on the account master
  delete from postings where true;
  delete from voucher_lines where true;
  delete from vouchers where true;
  delete from journal_lines where true;
  delete from journals where true;
  delete from loan_payouts where true;
  delete from loan_dues where true;
  delete from loan_history where true;
  delete from loans where parent_id is not null;
  delete from loans where true;
  delete from account_heads where true;
  delete from ledger_accounts where true;
  delete from account_groups where true;
  update financial_years set opening_from = null, opening_at = null where opening_from is not null or opening_at is not null;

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
      if not exists (select 1 from companies where id = cid and company_type <> 'BRANCH') then raise exception 'Company for site % not found (or it is a branch)', c->>'site'; end if;
      update companies set name = coalesce(nullif(trim(c->>'name'),''), name) where id = cid;
    else
      if exists (select 1 from companies where upper(code) = upper(trim(c->>'code'))) then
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

