-- 022: Bank statement import (web/bankimport.js).
-- * bank_formats: for each bank account, which column of its statement file is the date, narration, amounts ...
--   (saved the first time, so the next file of that bank needs no set-up). Shared by all companies, like ledgers.
-- * bank_rules: "narration contains <word> -> account" (optionally only for money in or out). Shared by all companies.
-- * bank_import_lines: a fingerprint of every statement line already imported (per company and bank account),
--   so importing the same file again skips those lines.
-- * bank_import_check: for each statement line, is it already imported, or already in the books (the bank account
--   already has a posting of that date and amount, typed by hand or from the other side of a transfer)?
-- * bank_import_post: adds the chosen lines to that bank book, one voucher per date (added to any voucher already
--   on that date), through save_voucher, so all the usual checks apply. All or nothing.
-- Safe to re-run.

create table if not exists bank_formats (
  ledger_id  uuid primary key references ledger_accounts(id) on delete cascade,
  settings   jsonb not null,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
create table if not exists bank_rules (
  id         uuid primary key default gen_random_uuid(),
  pattern    text not null check (length(trim(pattern)) >= 2),
  direction  text check (direction in ('IN','OUT')),
  ledger_id  uuid not null references ledger_accounts(id) on delete cascade,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create unique index if not exists bank_rules_uniq on bank_rules (upper(trim(pattern)), coalesce(direction, ''));
create table if not exists bank_import_lines (
  company_id  uuid not null references companies(id) on delete cascade,
  ledger_id   uuid not null references ledger_accounts(id) on delete cascade,
  fingerprint text not null,
  line_date   date not null,
  imported_by uuid references auth.users(id),
  imported_at timestamptz not null default now(),
  primary key (company_id, ledger_id, fingerprint)
);

alter table bank_formats enable row level security;
alter table bank_rules enable row level security;
alter table bank_import_lines enable row level security;
drop policy if exists bf_read on bank_formats;
create policy bf_read on bank_formats for select using (has_role(array['admin','manager','agent','viewer']));
drop policy if exists br_read on bank_rules;
create policy br_read on bank_rules for select using (has_role(array['admin','manager','agent','viewer']));
drop policy if exists bil_read on bank_import_lines;
create policy bil_read on bank_import_lines for select using (can_access_company(company_id));
grant select on bank_formats, bank_rules, bank_import_lines to authenticated;   -- changes only through the functions below

create or replace function bank_save_format(p_ledger uuid, p_settings jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to import bank statements' using errcode = '42501'; end if;
  insert into bank_formats(ledger_id, settings, updated_by) values (p_ledger, p_settings, auth.uid())
    on conflict (ledger_id) do update set settings = excluded.settings, updated_by = auth.uid(), updated_at = now();
end $$;

create or replace function bank_save_rule(p_pattern text, p_direction text, p_ledger uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change bank rules' using errcode = '42501'; end if;
  if length(trim(coalesce(p_pattern,''))) < 2 then raise exception 'Type at least 2 letters of the narration'; end if;
  if p_direction is not null and p_direction not in ('IN','OUT') then raise exception 'Direction must be In or Out'; end if;
  select id into rid from bank_rules where upper(trim(pattern)) = upper(trim(p_pattern)) and coalesce(direction,'') = coalesce(p_direction,'');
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
  delete from bank_rules where id = p_id;
end $$;

-- p_lines: [{i, date, direction, amount, fingerprint}]  ->  [{i, status: 'new' | 'imported' | 'in_books'}]
create or replace function bank_import_check(p_company uuid, p_ledger uuid, p_lines jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb := '[]'; l record; used jsonb := '{}'; k text; have integer; st text; done boolean;
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  -- postings of this bank account on that date with that amount (money in = Dr on the bank account);
  -- each posting can match only one statement line, and lines imported earlier use up their own posting first
  for l in select (x->>'date')::date as d, x->>'direction' as dir, (x->>'amount')::numeric as amt, x->>'fingerprint' as fp
             from jsonb_array_elements(p_lines) x loop
    if exists (select 1 from bank_import_lines b where b.company_id = p_company and b.ledger_id = p_ledger and b.fingerprint = l.fp) then
      k := l.d::text || '|' || (case when l.dir = 'IN' then l.amt else -l.amt end)::text;
      used := used || jsonb_build_object(k, coalesce((used->>k)::integer, 0) + 1);
    end if;
  end loop;
  for l in select (x->>'i')::integer as i, (x->>'date')::date as d, x->>'direction' as dir, (x->>'amount')::numeric as amt, x->>'fingerprint' as fp
             from jsonb_array_elements(p_lines) x loop
    done := exists (select 1 from bank_import_lines b where b.company_id = p_company and b.ledger_id = p_ledger and b.fingerprint = l.fp);
    if done then st := 'imported';
    else
      k := l.d::text || '|' || (case when l.dir = 'IN' then l.amt else -l.amt end)::text;
      select count(*) into have from postings p
       where p.company_id = p_company and p.ledger_id = p_ledger and p.post_date = l.d
         and p.amount = case when l.dir = 'IN' then l.amt else -l.amt end;
      if have > coalesce((used->>k)::integer, 0) then
        st := 'in_books'; used := used || jsonb_build_object(k, coalesce((used->>k)::integer, 0) + 1);
      else st := 'new'; end if;
    end if;
    res := res || jsonb_build_object('i', l.i, 'status', st);
  end loop;
  return res;
end $$;

-- p_lines: [{date, direction, ledger_id, amount, narration, fingerprint}]
create or replace function bank_import_post(p_company uuid, p_ledger uuid, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d date; vid uuid; ver integer; merged jsonb; n integer := 0; days integer := 0;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to import bank statements' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if not exists (select 1 from ledger_accounts where id = p_ledger and kind = 'Bank' and active) then
    raise exception 'Choose an active Bank account'; end if;
  for d in select distinct (x->>'date')::date from jsonb_array_elements(p_lines) x order by 1 loop
    select v.id, v.version into vid, ver from vouchers v where v.company_id = p_company and v.vdate = d and v.header_ledger_id = p_ledger;
    -- the lines already in that day's voucher, then the new ones
    select coalesce(jsonb_agg(jsonb_build_object('direction', l.direction, 'ledger_id', l.ledger_id, 'amount', l.amount,
                    'narration', l.narration, 'bill_path', l.bill_path) order by l.line_no), '[]'::jsonb)
      into merged from voucher_lines l where l.voucher_id = vid;
    merged := merged || coalesce((select jsonb_agg(jsonb_build_object('direction', x->>'direction', 'ledger_id', x->>'ledger_id',
                    'amount', (x->>'amount')::numeric, 'narration', nullif(left(trim(coalesce(x->>'narration','')), 300), '')))
                from jsonb_array_elements(p_lines) x where (x->>'date')::date = d), '[]'::jsonb);
    begin
      perform save_voucher(p_company, d, p_ledger, 'BANK', merged, coalesce(ver, 0));
    exception when others then
      raise exception '%: %', to_char(d, 'DD/MM/YYYY'), sqlerrm;
    end;
    insert into bank_import_lines(company_id, ledger_id, fingerprint, line_date, imported_by)
      select p_company, p_ledger, x->>'fingerprint', d, auth.uid() from jsonb_array_elements(p_lines) x
       where (x->>'date')::date = d and nullif(x->>'fingerprint','') is not null
      on conflict do nothing;
    n := n + (select count(*) from jsonb_array_elements(p_lines) x where (x->>'date')::date = d);
    days := days + 1;
  end loop;
  return jsonb_build_object('lines', n, 'days', days);
end $$;

-- balance of a bank account at the end of a date (to compare with the statement's closing balance)
create or replace function bank_book_balance(p_company uuid, p_ledger uuid, p_date date) returns numeric
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  return (select coalesce(sum(amount), 0) from postings where company_id = p_company and ledger_id = p_ledger and post_date <= p_date
            and counts_in_cumulative(source_type, fy_id));
end $$;

revoke all on function bank_save_format(uuid, jsonb), bank_save_rule(text, text, uuid), bank_delete_rule(uuid),
  bank_import_check(uuid, uuid, jsonb), bank_import_post(uuid, uuid, jsonb), bank_book_balance(uuid, uuid, date) from public;
grant execute on function bank_save_format(uuid, jsonb), bank_save_rule(text, text, uuid), bank_delete_rule(uuid),
  bank_import_check(uuid, uuid, jsonb), bank_import_post(uuid, uuid, jsonb), bank_book_balance(uuid, uuid, date) to authenticated;
