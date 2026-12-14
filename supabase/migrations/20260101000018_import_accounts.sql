-- 018: Import from the old DOS accounts files (GROUP, ACMAST, ACBAL, LEDGER .DBF).
-- The files are read in the browser on the admin's computer (web/import.js); only these functions see the data,
-- so no customer data goes into the code repository. Admin only. Safe to re-run.
--
-- import_accounts_start(p)  : CLEARS all accounts data (postings, vouchers, journals, loans, opening balances,
--                             account heads, ledger accounts, account groups), then creates the groups, the accounts,
--                             the account heads, the companies (or uses existing ones), the financial year and the
--                             opening balances. Parties, companies, users and the fixed chart are kept.
-- import_accounts_vouchers(company, vouchers) : saves a batch of day-vouchers through save_voucher (same checks as the screen).
-- import_accounts_balances() : every company's balance per account code, to compare with the old ACBAL closing balances.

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

  -- 3. accounts (old ACMAST.DBF), common to all companies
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

-- a batch of vouchers: [{date, header (ledger id), mode CASH|BANK, lines:[{direction, ledger_id, amount, narration}]}]
create or replace function import_accounts_vouchers(p_company uuid, p_vouchers jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare v jsonb; n integer := 0;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  for v in select * from jsonb_array_elements(p_vouchers) loop
    begin
      perform save_voucher(p_company, (v->>'date')::date, (v->>'header')::uuid, v->>'mode', v->'lines', 0);
    exception when others then
      raise exception 'Voucher of % (%): %', to_char((v->>'date')::date, 'DD/MM/YYYY'), v->>'book', sqlerrm;
    end;
    n := n + 1;
  end loop;
  return n;
end $$;

-- balances per company and account code (all dates), to check against the old closing balances
create or replace function import_accounts_balances() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('company_id', company_id, 'code', code, 'amount', amt))
                     from (select p.company_id, l.code, sum(p.amount) amt from postings p join ledger_accounts l on l.id = p.ledger_id
                            group by p.company_id, l.code) q), '[]');
end $$;

revoke all on function import_accounts_start(jsonb) from public;
revoke all on function import_accounts_vouchers(uuid, jsonb) from public;
revoke all on function import_accounts_balances() from public;
grant execute on function import_accounts_start(jsonb) to authenticated;
grant execute on function import_accounts_vouchers(uuid, jsonb) to authenticated;
grant execute on function import_accounts_balances() to authenticated;
