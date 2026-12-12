-- =====================================================================
-- Migration 007: Vouchers (cash book / bank book for one day)
-- Run AFTER 006. Safe to run more than once.
--
-- One voucher = one company + one date + one header account (Cash, or one Bank account).
-- Lines: In (money received) or Out (money paid), against another ledger account, with a narration.
-- Posting: In  -> header account Dr, line account Cr
--          Out -> header account Cr, line account Dr
-- Saving replaces the whole voucher (delete and repost) inside one transaction.
-- Opening balances are ordinary postings (source 'opening') dated on the company's first day.
-- =====================================================================

create table if not exists vouchers (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references companies(id),
  vdate            date not null,
  header_ledger_id uuid not null references ledger_accounts(id),
  mode             text not null check (mode in ('CASH','BANK')),
  version          integer not null default 1,
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now(),
  updated_by       uuid references auth.users(id),
  updated_at       timestamptz not null default now(),
  unique (company_id, vdate, header_ledger_id)
);
create table if not exists voucher_lines (
  id         uuid primary key default gen_random_uuid(),
  voucher_id uuid not null references vouchers(id) on delete cascade,
  line_no    integer not null,
  direction  text not null check (direction in ('IN','OUT')),
  ledger_id  uuid not null references ledger_accounts(id),
  amount     numeric(14,2) not null check (amount > 0),
  narration  text,
  unique (voucher_id, line_no)
);

alter table vouchers enable row level security;
alter table voucher_lines enable row level security;
drop policy if exists vo_read on vouchers;
create policy vo_read on vouchers for select using (has_role(array['admin','manager','agent','viewer']));
drop policy if exists vl_read on voucher_lines;
create policy vl_read on voucher_lines for select using (has_role(array['admin','manager','agent','viewer']));
grant select on vouchers, voucher_lines to authenticated;   -- writes only through save_voucher()

-- What the screen needs for one day: balance at start of day, other entries that day, and the saved lines.
create or replace function voucher_context(p_company uuid, p_date date, p_header uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare vid uuid; ver integer; opening numeric := 0; other numeric := 0; lines jsonb := '[]';
begin
  if not has_role(array['admin','manager','agent','viewer']) then
    raise exception 'You are not allowed to see this' using errcode = '42501';
  end if;
  select id, version into vid, ver from vouchers where company_id = p_company and vdate = p_date and header_ledger_id = p_header;
  select coalesce(sum(amount),0) into opening from postings
    where company_id = p_company and ledger_id = p_header and post_date < p_date;
  select coalesce(sum(amount),0) into other from postings
    where company_id = p_company and ledger_id = p_header and post_date = p_date
      and not (source_type = 'voucher' and source_id = coalesce(vid::text,''));
  if vid is not null then
    select coalesce(jsonb_agg(jsonb_build_object('direction',direction,'ledger_id',ledger_id,'amount',amount,'narration',narration) order by line_no),'[]')
      into lines from voucher_lines where voucher_id = vid;
  end if;
  return jsonb_build_object('voucher_id', vid, 'version', coalesce(ver,0), 'opening', opening, 'other', other, 'lines', lines);
end $$;

-- Save (or delete, when there are no lines) one voucher.
-- p_version: the version the screen loaded (0 for a new voucher). A different version means someone else changed it.
create or replace function save_voucher(
  p_company uuid, p_date date, p_header uuid, p_mode text, p_lines jsonb, p_version integer
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  vid uuid; ver integer; l jsonb; n integer := 0; plines jsonb := '[]'; amt numeric; v_kind text; cashled uuid; v_ok boolean;
begin
  if not has_role(array['admin','manager','agent']) then
    raise exception 'You are not allowed to save vouchers' using errcode = '42501';
  end if;
  perform assert_company_feature(p_company, 'voucher');

  -- the header account: Cash head, or an active Bank account
  if p_mode = 'CASH' then
    cashled := (get_heads(array['cash'])->>'cash')::uuid;
    if p_header <> cashled then raise exception 'For a Cash voucher the header must be the Cash account head'; end if;
  elsif p_mode = 'BANK' then
    select la.kind, la.active into v_kind, v_ok from ledger_accounts la where la.id = p_header;
    if v_kind is distinct from 'Bank' or not coalesce(v_ok,false) then raise exception 'Choose an active Bank account'; end if;
  else
    raise exception 'Mode must be CASH or BANK';
  end if;

  select id, version into vid, ver from vouchers
    where company_id = p_company and vdate = p_date and header_ledger_id = p_header for update;
  if (vid is null and coalesce(p_version,0) <> 0) or (vid is not null and ver <> coalesce(p_version,0)) then
    raise exception 'This voucher was changed by someone else. Reload it and try again.';
  end if;

  -- check lines and build the postings
  for l in select * from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
    n := n + 1;
    amt := (l->>'amount')::numeric;
    if amt is null or amt <= 0 then raise exception 'Line %: enter an amount', n; end if;
    if l->>'direction' not in ('IN','OUT') then raise exception 'Line %: choose In or Out', n; end if;
    if (l->>'ledger_id') is null then raise exception 'Line %: choose the account ("For what?")', n; end if;
    if (l->>'ledger_id')::uuid = p_header then raise exception 'Line %: the account cannot be the same as the cash/bank account', n; end if;
    plines := plines
      || jsonb_build_object('ledger_id', p_header, 'amount', case when l->>'direction' = 'IN' then amt else -amt end, 'narration', l->>'narration')
      || jsonb_build_object('ledger_id', (l->>'ledger_id'), 'amount', case when l->>'direction' = 'IN' then -amt else amt end, 'narration', l->>'narration');
  end loop;

  if n = 0 then                                    -- no lines: delete the voucher
    if vid is not null then
      perform repost_source(p_company, 'voucher', vid::text, p_date, '[]'::jsonb);
      delete from vouchers where id = vid;
    end if;
    return voucher_context(p_company, p_date, p_header);
  end if;

  begin
    if vid is null then
      insert into vouchers(company_id, vdate, header_ledger_id, mode, created_by, updated_by)
        values (p_company, p_date, p_header, p_mode, auth.uid(), auth.uid()) returning id into vid;
    else
      update vouchers set version = version + 1, updated_by = auth.uid(), updated_at = now() where id = vid;
    end if;
  exception when unique_violation then
    raise exception 'This voucher was changed by someone else. Reload it and try again.';
  end;

  delete from voucher_lines where voucher_id = vid;
  n := 0;
  for l in select * from jsonb_array_elements(p_lines) loop
    n := n + 1;
    insert into voucher_lines(voucher_id, line_no, direction, ledger_id, amount, narration)
      values (vid, n, l->>'direction', (l->>'ledger_id')::uuid, (l->>'amount')::numeric, nullif(trim(coalesce(l->>'narration','')),''));
  end loop;

  -- post: replaces any earlier postings of this voucher; checks balance, period lock and financial year
  perform repost_source(p_company, 'voucher', vid::text, p_date, plines);
  return voucher_context(p_company, p_date, p_header);
end $$;

grant execute on function voucher_context(uuid,date,uuid) to authenticated;
grant execute on function save_voucher(uuid,date,uuid,text,jsonb,integer) to authenticated;
