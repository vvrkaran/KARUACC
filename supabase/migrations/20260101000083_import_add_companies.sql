-- 083: IMPORT (OLD DOS) "ADD COMPANIES, KEEP EXISTING" (owner: "Import Dos -> append companies without removing existing
-- companies, it should add companies, then all data"; chose "Keep all, add new"). Safe to re-run.
-- The full import (migration 057, import_full_start) first clears every entry of the workspace. This mode clears NOTHING:
--   * every company of the folder becomes a NEW company (the app's own code; companies.old_code = the old site);
--   * account groups and accounts are SHARED by the workspace (names are unique there), so a folder group / account whose
--     NAME is already in the workspace is USED AS IT IS (its group, chart line and code stay); the others are added
--     (an account keeps its old code when that code is free in the workspace, else gets the next free number);
--   * the folder's head accounts (Cash, Loan, Interest ...) go into the workspace's EXISTING heads (Posting Accounts
--     Assignment is kept); a head the workspace does not have yet is set from the folder;
--   * the opening balances, the book entries (import_accounts_vouchers), the loans and the collections then go into the
--     new companies only.
-- 1. import_add_start(p): like import_accounts_start (migration 033) without the clearing; confirm 'ADD'.
-- 2. import_accounts_balances_by_id(companies): the balances per company and ACCOUNT ID (the proof against the old
--    closing balances; codes can differ from the folder now).
-- 3. import_loans_start: p.mode 'add' = remove nothing of an earlier import, lines matched by NAME (codes may belong to
--    another line), the "typed collections" check only for these companies.
-- 4. import_loans_batch: a payout may carry ledger_id (the account the folder code was matched to), else the code as before.
-- 5. import_loans_verify_in(companies): import_loans_verify for some companies only (old numbers may repeat across folders).

create or replace function import_add_start(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g jsonb; a jsonb; c jsonb; k text;
  gid uuid; lid uuid; cid uuid; yid uuid; hid uuid;
  gmap jsonb := '{}'; lmap jsonb := '{}'; cmap jsonb := '{}';
  ys date := (p->'year'->>'start')::date; ye date := (p->'year'->>'end')::date;
  lines jsonb; n_open integer := 0; n_gnew integer := 0; n_gold integer := 0; n_anew integer := 0; n_aold integer := 0;
  w uuid := current_ws(); ctype text; pid uuid; acode text; nxt bigint; dup text;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  if p->>'confirm' is distinct from 'ADD' then raise exception 'Type ADD to confirm that these companies may be added'; end if;
  if ys is null or ye is null or ye <= ys then raise exception 'The financial year is not valid'; end if;
  -- every company is new: the same old site with the same name was imported before = refused (nothing is doubled)
  for c in select * from jsonb_array_elements(p->'companies') loop
    if nullif(c->>'id', '') is not null then raise exception 'Site %: adding makes new companies only', c->>'site'; end if;
    select name into dup from companies where workspace_id = w and old_code = nullif(trim(c->>'site'), '') and lower(trim(name)) = lower(trim(c->>'name')) limit 1;
    if dup is not null then
      raise exception 'Site % is already in the app as "%". This folder (or this company) was imported before; it is not added again.', c->>'site', dup;
    end if;
  end loop;

  -- 1. groups: an existing group of the same name is used as it is; the others are added
  for g in select * from jsonb_array_elements(p->'groups') loop
    select id into gid from account_groups where workspace_id = w and lower(name) = lower(trim(g->>'name'));
    if gid is null then
      insert into account_groups (name, normal_side, show_schedule, with_address, chart_line_id)
        values (trim(g->>'name'), case when g->>'side' = 'CR' then 'CR' else 'DR' end, coalesce((g->>'schedule')::boolean, false),
                coalesce((g->>'address')::boolean, false), (select id from chart_lines where code = g->>'chart'))
        returning id into gid;
      n_gnew := n_gnew + 1;
    else n_gold := n_gold + 1; end if;
    gmap := gmap || jsonb_build_object(g->>'code', gid);
  end loop;

  -- 2. accounts: the folder's head accounts (Cash, Loan, Interest ...) go into the workspace's EXISTING heads; an existing
  --    account of the same name is used (its group stays); the others are added under their group
  for k in select jsonb_object_keys(coalesce(p->'heads','{}')) loop
    select ledger_id into hid from account_heads where workspace_id = w and head_key = k;
    if hid is not null and nullif(p->'heads'->>k, '') is not null then lmap := lmap || jsonb_build_object(p->'heads'->>k, hid); end if;
  end loop;
  select coalesce(max(code::bigint), 0) into nxt from ledger_accounts where workspace_id = w and code ~ '^[0-9]{1,15}$';
  for a in select * from jsonb_array_elements(p->'accounts') loop
    if gmap->>(a->>'group') is null then raise exception 'Account % (%) has an unknown group %', a->>'code', a->>'name', a->>'group'; end if;
    if lmap->>(a->>'code') is not null then n_aold := n_aold + 1; continue; end if;
    select id into lid from ledger_accounts where workspace_id = w and lower(name) = lower(trim(a->>'name'));
    if lid is null then
      acode := nullif(trim(a->>'code'), '');
      if acode is null or exists (select 1 from ledger_accounts where workspace_id = w and code = acode) then
        nxt := nxt + 1; acode := nxt::text;
      elsif acode ~ '^[0-9]{1,15}$' and acode::bigint > nxt then nxt := acode::bigint;
      end if;
      insert into ledger_accounts (code, name, kind, group_id, address1, address2, address3, phone, cell, pincode)
        values (acode, trim(a->>'name'), case when a->>'kind' = 'Bank' then 'Bank' else 'Normal' end, (gmap->>(a->>'group'))::uuid,
                nullif(trim(a->>'add1'),''), nullif(trim(a->>'add2'),''), nullif(trim(a->>'add3'),''),
                nullif(trim(a->>'phone'),''), nullif(trim(a->>'cell'),''), nullif(trim(a->>'pincode'),''))
        returning id into lid;
      n_anew := n_anew + 1;
    else n_aold := n_aold + 1; end if;
    lmap := lmap || jsonb_build_object(a->>'code', lid);
  end loop;

  -- 3. a head the workspace does not have yet is set from the folder
  for k in select jsonb_object_keys(coalesce(p->'heads','{}')) loop
    if lmap->>(p->'heads'->>k) is null or exists (select 1 from account_heads where workspace_id = w and head_key = k) then continue; end if;
    if exists (select 1 from account_heads where workspace_id = w and ledger_id = (lmap->>(p->'heads'->>k))::uuid) then continue; end if;
    insert into account_heads (head_key, ledger_id) values (k, (lmap->>(p->'heads'->>k))::uuid);
  end loop;

  -- 4. the old 'BANK VCHER' accounts are bank books: their groups become Bank book groups (as in the full import)
  insert into bank_book_groups (group_id)
    select distinct l.group_id from jsonb_array_elements(p->'accounts') x join ledger_accounts l on l.id = (lmap->>(x->>'code'))::uuid
     where x->>'kind' = 'Bank' and l.id is distinct from (select ledger_id from account_heads where workspace_id = w and head_key = 'cash')
  on conflict do nothing;
  perform bank_kind_sync();

  -- 5. the new companies (one per old SITE), the financial year and the opening balances (as in migration 033)
  for c in select * from jsonb_array_elements(p->'companies') loop
    ctype := coalesce(nullif(c->>'type',''), 'INDIVIDUAL');
    if ctype not in ('INDIVIDUAL','COMMON','BRANCH') then raise exception 'Site %: unknown company type %', c->>'site', ctype; end if;
    pid := null;
    if ctype = 'BRANCH' then
      pid := (cmap->>(c->>'parent_site'))::uuid;
      if pid is null then raise exception 'Site % is a branch of site %, which is not in the import', c->>'site', c->>'parent_site'; end if;
    end if;
    if nullif(trim(c->>'code'), '') is null or nullif(trim(c->>'name'), '') is null then raise exception 'Site %: type a name and a short code', c->>'site'; end if;
    if exists (select 1 from companies where workspace_id = w and upper(code) = upper(trim(c->>'code'))) then
      raise exception 'A company with the code % already exists. Use another short code for site %.', upper(trim(c->>'code')), c->>'site';
    end if;
    insert into companies (code, name, company_type, business, parent_id, begin_date, end_date, old_code, show_mediator)
      values (upper(trim(c->>'code')), trim(c->>'name'), ctype,
              case when ctype = 'INDIVIDUAL' and c->>'business' = 'LOANS' then 'LOANS' when ctype = 'INDIVIDUAL' then 'ACCOUNTS' else 'LOANS' end,
              pid, case when ctype = 'BRANCH' then null else ys end, case when ctype = 'BRANCH' then null else ye end,
              nullif(trim(c->>'site'),''), ctype = 'COMMON' or (ctype = 'INDIVIDUAL' and coalesce(c->>'business','') = 'LOANS'))
      returning id into cid;
    select id into yid from financial_years where company_id = cid and start_date = ys and end_date = ye;
    if yid is null then
      insert into financial_years (company_id, label, start_date, end_date) values (cid, fy_label(ys, ye), ys, ye) returning id into yid;
    end if;
    cmap := cmap || jsonb_build_object(c->>'site', cid);
    -- two folder accounts may now be one account (e.g. both into the Cash head): their openings are added up
    select coalesce(jsonb_agg(jsonb_build_object('ledger_id', q.lid, 'amount', q.amt, 'narration', 'Opening balance')), '[]') into lines
      from (select lmap->>(ob.value->>'code') lid, round(sum((ob.value->>'amount')::numeric), 2) amt
              from jsonb_array_elements(coalesce(c->'opening','[]')) ob
             where coalesce((ob.value->>'amount')::numeric, 0) <> 0 and lmap->>(ob.value->>'code') is not null
             group by 1) q
     where q.amt <> 0;
    if jsonb_array_length(lines) > 0 then
      perform repost_source(cid, 'opening', yid::text, ys, lines);
      n_open := n_open + jsonb_array_length(lines);
    end if;
  end loop;

  return jsonb_build_object('companies', cmap, 'ledgers', lmap, 'groups', n_gnew, 'groups_matched', n_gold,
    'accounts', n_anew, 'accounts_matched', n_aold, 'opening_lines', n_open);
end $$;
revoke all on function import_add_start(jsonb) from public;
grant execute on function import_add_start(jsonb) to authenticated;

create or replace function import_accounts_balances_by_id(p_companies uuid[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('company_id', company_id, 'ledger_id', ledger_id, 'amount', amt))
                     from (select p.company_id, p.ledger_id, sum(p.amount) amt from postings p
                            where p.company_id = any (coalesce(p_companies, '{}'))
                              and p.company_id in (select id from companies where workspace_id = current_ws())
                            group by p.company_id, p.ledger_id) q), '[]');
end $$;
revoke all on function import_accounts_balances_by_id(uuid[]) from public;
grant execute on function import_accounts_balances_by_id(uuid[]) to authenticated;

-- copy of migration 049 with p.mode 'add'
create or replace function import_loans_start(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  w uuid := current_ws(); x jsonb; c companies; lid uuid; pid uuid; n_new integer := 0; n_upd integer := 0; n_lines integer := 0;
  nxt integer; ids jsonb := '{}'; lines jsonb := '{}'; cos uuid[]; bad text; v_add boolean := coalesce(p->>'mode', '') = 'add'; lcode text;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  if p->>'confirm' is distinct from 'IMPORT LOANS' then raise exception 'Type IMPORT LOANS to confirm'; end if;
  select array_agg(v::uuid) into cos from jsonb_array_elements_text(coalesce(p->'companies', '[]')) v;
  if cos is null then raise exception 'Choose the company the loans go to'; end if;
  foreach lid in array cos loop perform import_loans_company(lid); end loop;
  perform set_config('app.loan_import', 'on', true);

  if v_add then
    -- adding: the companies are new; nothing of an earlier import is touched
    if exists (select 1 from loans where company_id = any (cos)) then
      raise exception 'These companies already have loans. Adding is only for new companies.';
    end if;
  else
    -- collections typed in the app on an imported loan have their own accounts entries: removing the loan would leave them behind
    select l.old_no || ' (' || to_char(min(cl.coll_date), 'DD/MM/YYYY') || ')' into bad
      from collections cl join loans l on l.id = cl.loan_id
     where l.imported and not cl.imported and l.company_id in (select id from companies where workspace_id = w)
     group by l.old_no order by l.old_no limit 1;
    if bad is not null then
      raise exception 'Old loan % has collections typed in the app. Delete those collection days first (Work > Collections), then import again.', bad;
    end if;
    -- what an earlier loans import brought in (any company of the workspace)
    delete from loans where imported and parent_id is not null and company_id in (select id from companies where workspace_id = w);
    delete from loans where imported and company_id in (select id from companies where workspace_id = w);
    delete from collection_days d where d.imported and d.company_id in (select id from companies where workspace_id = w)
       and not exists (select 1 from collections x where x.company_id = d.company_id and x.coll_date = d.coll_date);
  end if;

  -- lines (LINE.DBF): matched by code, then by name; adding: by name only (the code may be another line's), a new line
  -- keeps the old code only when it is free
  for x in select * from jsonb_array_elements(coalesce(p->'lines', '[]')) loop
    lid := null;
    if not v_add then select id into lid from lines where workspace_id = w and upper(trim(code)) = upper(trim(x->>'code')); end if;
    if lid is null then select id into lid from lines where workspace_id = w and lower(trim(name)) = lower(trim(x->>'name')); end if;
    if lid is null then
      lcode := nullif(trim(x->>'code'), '');
      if lcode is not null and exists (select 1 from lines where workspace_id = w and upper(trim(code)) = upper(lcode)) then lcode := null; end if;
      insert into lines (workspace_id, code, name, description) values (w, lcode, trim(x->>'name'), nullif(trim(coalesce(x->>'desc', '')), ''))
        returning id into lid;
      n_lines := n_lines + 1;
    end if;
    lines := lines || jsonb_build_object(trim(x->>'code'), lid);
  end loop;

  -- customers (LNMAS.DBF): matched by the old code in the same company, else added with the next CU number
  for x in select * from jsonb_array_elements(coalesce(p->'parties', '[]')) loop
    c := import_loans_company((x->>'company_id')::uuid);
    lid := case when nullif(trim(coalesce(x->>'line', '')), '') is null then null else (lines->>trim(x->>'line'))::uuid end;
    select id into pid from parties where company_id = c.id and old_code = trim(x->>'old_code');
    if pid is not null then
      update parties set name = trim(x->>'name'), old_id = nullif(trim(coalesce(x->>'old_id', '')), ''), area = nullif(trim(coalesce(x->>'area', '')), ''),
             phone = coalesce(nullif(trim(coalesce(x->>'phone', '')), ''), phone), address = coalesce(nullif(trim(coalesce(x->>'address', '')), ''), address),
             line_id = coalesce(lid, line_id)
       where id = pid;
      n_upd := n_upd + 1;
    else
      select coalesce(max(substring(code from '^CU([0-9]+)$')::integer), 0) + 1 into nxt from parties where company_id = c.id and code ~ '^CU[0-9]+$';
      insert into parties (company_id, code, name, old_code, old_id, area, phone, address, line_id)
        values (c.id, 'CU' || lpad(nxt::text, 4, '0'), trim(x->>'name'), trim(x->>'old_code'), nullif(trim(coalesce(x->>'old_id', '')), ''),
                nullif(trim(coalesce(x->>'area', '')), ''), nullif(trim(coalesce(x->>'phone', '')), ''), nullif(trim(coalesce(x->>'address', '')), ''), lid)
        returning id into pid;
      n_new := n_new + 1;
    end if;
    ids := ids || jsonb_build_object(trim(x->>'old_code'), pid);
  end loop;
  return jsonb_build_object('lines_new', n_lines, 'parties_new', n_new, 'parties_updated', n_upd, 'parties', ids);
end $$;

-- copy of migration 049 with the payout's ledger_id
create or replace function import_loans_batch(p_loans jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  w uuid := current_ws(); x jsonb; s jsonb; c companies; lid uuid; cash uuid; led uuid; out jsonb := '{}'; nd integer; tot numeric; i integer;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  perform set_config('app.loan_import', 'on', true);
  cash := (get_heads(array['cash'])->>'cash')::uuid;
  for x in select * from jsonb_array_elements(coalesce(p_loans, '[]')) loop
    c := import_loans_company((x->>'company_id')::uuid);
    if not exists (select 1 from parties where id = (x->>'party_id')::uuid and company_id = c.id) then
      raise exception 'Old loan %: its customer is not in company %', x->>'old_no', c.name; end if;
    nd := jsonb_array_length(coalesce(x->'dues', '[]'));
    if nd = 0 then raise exception 'Old loan %: no dues', x->>'old_no'; end if;
    select sum((d->>1)::numeric) into tot from jsonb_array_elements(x->'dues') d;
    if tot <> (x->>'loan_amount')::numeric then raise exception 'Old loan %: the dues add up to %, not the loan amount %', x->>'old_no', tot, x->>'loan_amount'; end if;
    insert into loans (company_id, party_id, loan_date, frequency, every_days, n_dues, first_due, loan_amount, interest, documents, narration,
                       mediator_name, mediator_amount, old_no, imported, created_by, updated_by)
      values (c.id, (x->>'party_id')::uuid, (x->>'loan_date')::date, x->>'frequency',
              case when x->>'frequency' = 'DAYS' then (x->>'every_days')::integer end, nd, (x->'dues'->0->>0)::date,
              (x->>'loan_amount')::numeric, coalesce((x->>'interest')::numeric, 0), coalesce((x->>'documents')::numeric, 0),
              nullif(trim(coalesce(x->>'narration', '')), ''), nullif(trim(coalesce(x->>'mediator_name', '')), ''),
              coalesce((x->>'mediator_amount')::numeric, 0), x->>'old_no', true, auth.uid(), auth.uid())
      returning id into lid;
    insert into loan_dues (loan_id, due_no, due_date, amount)
      select lid, k.n, (k.d->>0)::date, (k.d->>1)::numeric from jsonb_array_elements(x->'dues') with ordinality k(d, n);
    i := 0;
    for s in select * from jsonb_array_elements(coalesce(x->'payouts', '[]')) loop
      i := i + 1; led := null;
      if nullif(s->>'ledger_id', '') is not null then
        select id into led from ledger_accounts where workspace_id = w and id = (s->>'ledger_id')::uuid;
      end if;
      if led is null then select id into led from ledger_accounts where workspace_id = w and code = s->>'ledger_code'; end if;
      insert into loan_payouts (loan_id, line_no, ledger_id, amount) values (lid, i, coalesce(led, cash), (s->>'amount')::numeric);
    end loop;
    for s in select * from jsonb_array_elements(coalesce(x->'shares', '[]')) loop
      if not exists (select 1 from companies where id = (s->>'company_id')::uuid and parent_id = c.id and company_type = 'BRANCH') then
        raise exception 'Old loan %: share loan % is not in a branch of %', x->>'old_no', s->>'old_no', c.name; end if;
      insert into loans (company_id, parent_id, party_id, loan_date, frequency, every_days, n_dues, first_due, loan_amount, interest, documents,
                         share_pct, narration, old_no, imported, created_by, updated_by)
        values ((s->>'company_id')::uuid, lid, (x->>'party_id')::uuid, (x->>'loan_date')::date, x->>'frequency',
                case when x->>'frequency' = 'DAYS' then (x->>'every_days')::integer end, nd, (x->'dues'->0->>0)::date,
                (s->>'loan_amount')::numeric, coalesce((s->>'interest')::numeric, 0), coalesce((s->>'documents')::numeric, 0),
                round((s->>'loan_amount')::numeric * 100 / (x->>'loan_amount')::numeric, 2),
                nullif(trim(coalesce(x->>'narration', '')), ''), s->>'old_no', true, auth.uid(), auth.uid());
    end loop;
    out := out || jsonb_build_object(x->>'old_no', lid);
  end loop;
  return out;
end $$;

create or replace function import_loans_verify_in(p_companies uuid[]) returns table(old_no text, loan_no bigint, company_id uuid, party_old_code text, customer text,
  loan_date date, loan_amount numeric, interest numeric, n_dues integer, dues_total numeric, first_due date, last_due date,
  collected numeric, receipts integer, status text, shares integer, shares_total numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  return query select v.* from import_loans_verify() v where v.company_id = any (coalesce(p_companies, '{}'));
end $$;
revoke all on function import_loans_start(jsonb) from public;
revoke all on function import_loans_batch(jsonb) from public;
revoke all on function import_loans_verify_in(uuid[]) from public;
grant execute on function import_loans_start(jsonb) to authenticated;
grant execute on function import_loans_batch(jsonb) to authenticated;
grant execute on function import_loans_verify_in(uuid[]) to authenticated;
