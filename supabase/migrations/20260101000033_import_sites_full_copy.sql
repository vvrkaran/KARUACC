-- 033: Import from the old program reads SITEMAS.DBF, and a Common company may keep a full copy of each loan.
-- 1. companies.old_code: the old SITE code of an imported company (kept for matching the old reports and the loans import).
-- 2. companies.full_copy (Common companies, "Keep a full copy of each loan in this company"): like the old DOS program,
--    a loan of the Common company is posted in full in the Common company's own books AND in each branch by its share.
--    Off (default) = the earlier rule, the Common company keeps nothing. Imported Common companies get it switched on.
-- 3. import_accounts_start: re-created from migration 027; a company in the list may be COMMON, BRANCH (with parent_site)
--    or INDIVIDUAL (business LOANS or ACCOUNTS); the old site code is stored in old_code.
-- 4. save_loan: a copy of migration 032 with the full copy lines added.
-- Safe to re-run.

alter table companies add column if not exists old_code text;
alter table companies add column if not exists full_copy boolean not null default false;

create or replace function import_accounts_start(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g jsonb; a jsonb; c jsonb; k text;
  gid uuid; lid uuid; cid uuid; yid uuid; prev uuid;
  gmap jsonb := '{}'; lmap jsonb := '{}'; cmap jsonb := '{}';
  ys date := (p->'year'->>'start')::date; ye date := (p->'year'->>'end')::date;
  lines jsonb; n_open integer := 0;
  w uuid := current_ws(); ctype text; pid uuid;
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
    -- the company type comes from the old SITEMAS.DBF: a site with branches = COMMON (loans), PARENTCOMP = its BRANCH,
    -- any other site INDIVIDUAL (loans or accounts only, as chosen). Branches come after their common company in the list.
    ctype := coalesce(nullif(c->>'type',''), 'INDIVIDUAL');
    if ctype not in ('INDIVIDUAL','COMMON','BRANCH') then raise exception 'Site %: unknown company type %', c->>'site', ctype; end if;
    pid := null;
    if ctype = 'BRANCH' then
      pid := (cmap->>(c->>'parent_site'))::uuid;
      if pid is null then raise exception 'Site % is a branch of site %, which is not in the import', c->>'site', c->>'parent_site'; end if;
    end if;
    if nullif(c->>'id','') is not null then
      cid := (c->>'id')::uuid;
      if not exists (select 1 from companies where id = cid and workspace_id = w and company_type = ctype
                     and (ctype <> 'BRANCH' or parent_id = pid)) then
        raise exception 'Company for site % not found, or it is not a % company%', c->>'site', lower(ctype),
          case when ctype = 'BRANCH' then ' of the chosen common company' else '' end;
      end if;
      update companies set name = coalesce(nullif(trim(c->>'name'),''), name), old_code = nullif(trim(c->>'site'),'') where id = cid;
    else
      if exists (select 1 from companies where workspace_id = w and upper(code) = upper(trim(c->>'code'))) then
        raise exception 'A company with the code % already exists. Choose it in the list for site % instead of "New company", or use another code.', upper(trim(c->>'code')), c->>'site';
      end if;
      insert into companies (code, name, company_type, business, parent_id, begin_date, end_date, old_code, full_copy, show_mediator)
        values (upper(trim(c->>'code')), trim(c->>'name'), ctype,
                case when ctype = 'INDIVIDUAL' and c->>'business' = 'LOANS' then 'LOANS' when ctype = 'INDIVIDUAL' then 'ACCOUNTS' else 'LOANS' end,
                pid, case when ctype = 'BRANCH' then null else ys end, case when ctype = 'BRANCH' then null else ye end,
                nullif(trim(c->>'site'),''), ctype = 'COMMON', ctype = 'COMMON' or (ctype = 'INDIVIDUAL' and c->>'business' = 'LOANS'))
        returning id into cid;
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

create or replace function save_loan(p_company uuid, p_id uuid, p_loan jsonb, p_version integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_med text; v_medamt numeric; v_medpost boolean; medhead uuid; bmed numeric; medused numeric := 0;
  co record; pty record; lid uuid; ver integer; old_no bigint; lno bigint; old_json jsonb;
  v_date date; v_freq text; v_every integer; v_n integer; v_cash_extra numeric; v_first date; v_amt numeric; v_int numeric; v_doc numeric; v_net numeric; v_nar text;
  heads jsonb; d jsonb; p jsonb; s jsonb; i integer; prev date; tot numeric; tot2 numeric; tot3 numeric; tot4 numeric;
  n_branches integer; n_shares integer; lines jsonb := '[]'; nar text;
  pay_ids uuid[] := '{}'; pay_amts numeric[] := '{}'; used numeric[]; k integer; part numeric; s_net numeric; s_left numeric;
  bco uuid; bamt numeric; bint numeric; bdoc numeric; bpct numeric; s_idx integer;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to enter loans' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  perform assert_company_feature(p_company, 'loan');
  select * into co from companies where id = p_company and active;
  if not found then raise exception 'Company not found or inactive'; end if;

  -- ----- the loan itself -----
  v_date  := (p_loan->>'loan_date')::date;
  v_freq  := p_loan->>'frequency';
  v_every := (p_loan->>'every_days')::integer;
  v_n     := (p_loan->>'n_dues')::integer;
  v_first := (p_loan->>'first_due')::date;
  v_amt   := coalesce((p_loan->>'loan_amount')::numeric, 0);
  v_int   := coalesce((p_loan->>'interest')::numeric, 0);
  v_doc   := coalesce((p_loan->>'documents')::numeric, 0);
  v_nar   := nullif(trim(coalesce(p_loan->>'narration','')), '');
  -- mediator (migration 032): a note only, nothing is posted
  v_med   := nullif(trim(coalesce(p_loan->>'mediator_name','')), '');
  v_medamt := coalesce(nullif(trim(coalesce(p_loan->>'mediator_amount','')), '')::numeric, 0);
  if v_medamt < 0 then raise exception 'The mediator amount cannot be negative'; end if;
  if v_medamt > 0 and v_med is null then raise exception 'Give the mediator name for the mediator amount'; end if;
  select w.mediator_post into v_medpost from companies c join workspaces w on w.id = c.workspace_id where c.id = p_company;
  v_medpost := coalesce(v_medpost, false) and v_medamt > 0;
  if v_medpost and v_medamt <> trunc(v_medamt) then raise exception 'The mediator amount must be in whole rupees'; end if;
  if v_date is null then raise exception 'Enter the loan date'; end if;
  select * into pty from parties where id = (p_loan->>'party_id')::uuid and company_id = p_company;
  if not found then raise exception 'Choose the party'; end if;
  if v_freq is null or v_freq not in ('DAYS','MONTHLY') then raise exception 'Choose how often the dues repeat'; end if;
  if v_freq = 'DAYS' and (v_every is null or v_every < 1 or v_every > 365) then raise exception 'Enter the number of days between dues (1 to 365)'; end if;
  if v_freq = 'MONTHLY' then v_every := null; end if;
  if v_amt <= 0 then raise exception 'Enter the loan amount'; end if;
  if v_int < 0 or v_doc < 0 then raise exception 'Interest and document charges cannot be below zero'; end if;
  if v_amt <> trunc(v_amt) or v_int <> trunc(v_int) or v_doc <> trunc(v_doc) then raise exception 'Loan amount, interest and document charges must be whole rupees'; end if;
  v_net := v_amt - v_int - v_doc;
  if v_net <= 0 then raise exception 'Interest and document charges (%) must be less than the loan amount (%)', v_int + v_doc, v_amt; end if;
  if exists (select 1 from loans where company_id = p_company and party_id = pty.id and loan_date = v_date and parent_id is null
             and id is distinct from p_id) then
    raise exception '% already has a loan dated %. Only one loan per party per day.', pty.name, to_char(v_date,'DD/MM/YYYY');
  end if;

  -- ----- dues -----
  i := 0; tot := 0; prev := null;
  for d in select * from jsonb_array_elements(coalesce(p_loan->'dues','[]'::jsonb)) loop
    i := i + 1;
    if (d->>'due_date') is null then raise exception 'Due %: enter the date', i; end if;
    if coalesce((d->>'amount')::numeric, 0) <= 0 then raise exception 'Due %: enter the amount', i; end if;
    if (d->>'amount')::numeric <> trunc((d->>'amount')::numeric) then raise exception 'Due %: whole rupees only', i; end if;
    if (d->>'due_date')::date < v_date then raise exception 'Due % (%) is before the loan date', i, to_char((d->>'due_date')::date,'DD/MM/YYYY'); end if;
    if prev is not null and (d->>'due_date')::date <= prev then raise exception 'Due % must be dated after due %', i, i - 1; end if;
    prev := (d->>'due_date')::date;
    tot := tot + (d->>'amount')::numeric;
  end loop;
  if i = 0 then raise exception 'Make the dues first'; end if;
  if i > 100 then raise exception 'More than 100 dues is not allowed (this loan has %)', i; end if;
  if v_n is distinct from i then v_n := i; end if;
  if v_first is distinct from (p_loan->'dues'->0->>'due_date')::date then v_first := (p_loan->'dues'->0->>'due_date')::date; end if;
  if tot <> v_amt then raise exception 'The dues add up to %, but the loan amount is %', tot, v_amt; end if;

  -- ----- payout lines: Cash or Bank accounts, adding up to the amount paid -----
  heads := get_heads(array['cash','loan','interest','documents']);
  if v_medpost then medhead := (get_heads(array['mediator_commission'])->>'mediator_commission')::uuid; end if;
  i := 0; tot := 0;
  for p in select * from jsonb_array_elements(coalesce(p_loan->'payouts','[]'::jsonb)) loop
    i := i + 1;
    if coalesce((p->>'amount')::numeric, 0) <= 0 then raise exception 'Payment line %: enter the amount', i; end if;
    if (p->>'amount')::numeric <> trunc((p->>'amount')::numeric) then raise exception 'Payment line %: whole rupees only', i; end if;
    if (p->>'ledger_id')::uuid is distinct from (heads->>'cash')::uuid
       and not exists (select 1 from ledger_accounts where id = (p->>'ledger_id')::uuid and kind = 'Bank' and active) then
      raise exception 'Payment line %: choose Cash or a Bank account', i;
    end if;
    if (p->>'ledger_id')::uuid = any(pay_ids) then raise exception 'Payment line %: this account is used twice', i; end if;
    pay_ids := pay_ids || (p->>'ledger_id')::uuid;
    pay_amts := pay_amts || (p->>'amount')::numeric;
    tot := tot + (p->>'amount')::numeric;
  end loop;
  if i = 0 then raise exception 'Enter how the amount is paid (Cash or Bank)'; end if;
  if tot <> v_net then raise exception 'The payment lines add up to %, but the amount to pay is % (loan % - interest % - documents %)', tot, v_net, v_amt, v_int, v_doc; end if;

  -- ----- branch shares -----
  select count(*) into n_branches from companies where parent_id = p_company and company_type = 'BRANCH' and active;
  n_shares := jsonb_array_length(coalesce(p_loan->'shares','[]'::jsonb));
  if n_branches > 0 then
    if n_shares = 0 then raise exception 'Enter the branch percentages (they must total 100)'; end if;
    tot := 0; tot2 := 0; tot3 := 0; tot4 := 0; i := 0;
    for s in select * from jsonb_array_elements(p_loan->'shares') loop
      i := i + 1;
      if not exists (select 1 from companies where id = (s->>'company_id')::uuid and parent_id = p_company and company_type = 'BRANCH' and active) then
        raise exception 'Share line %: not an active branch of %', i, co.name;
      end if;
      if (select count(*) from jsonb_array_elements(p_loan->'shares') x where x.value->>'company_id' = s->>'company_id') > 1 then
        raise exception 'A branch appears twice in the shares';
      end if;
      bpct := coalesce((s->>'pct')::numeric, 0); bamt := coalesce((s->>'loan_amount')::numeric, 0);
      bint := coalesce((s->>'interest')::numeric, 0); bdoc := coalesce((s->>'documents')::numeric, 0);
      if bpct <= 0 then raise exception 'Share line %: enter the percentage', i; end if;
      if bamt <= 0 or bint < 0 or bdoc < 0 then raise exception 'Share line %: amounts cannot be zero or below zero', i; end if;
      if bamt <> trunc(bamt) or bint <> trunc(bint) or bdoc <> trunc(bdoc) then raise exception 'Share line %: whole rupees only', i; end if;
      if bamt - bint - bdoc <= 0 then raise exception 'Share line %: interest and documents must be less than its loan amount', i; end if;
      tot := tot + bpct; tot2 := tot2 + bamt; tot3 := tot3 + bint; tot4 := tot4 + bdoc;
    end loop;
    if tot <> 100 then raise exception 'The branch percentages add up to %, not 100', tot; end if;
    if tot2 <> v_amt then raise exception 'Branch loan amounts add up to %, not %', tot2, v_amt; end if;
    if tot3 <> v_int then raise exception 'Branch interest adds up to %, not %', tot3, v_int; end if;
    if tot4 <> v_doc then raise exception 'Branch document charges add up to %, not %', tot4, v_doc; end if;
  elsif n_shares > 0 then
    raise exception '% has no branches, so a loan here has no branch shares', co.name;
  end if;

  -- ----- write the loan -----
  if p_id is null then
    insert into loans (company_id, party_id, loan_date, frequency, every_days, n_dues, first_due, loan_amount, interest, documents, narration, mediator_name, mediator_amount, created_by, updated_by)
      values (p_company, pty.id, v_date, v_freq, v_every, v_n, v_first, v_amt, v_int, v_doc, v_nar, v_med, v_medamt, auth.uid(), auth.uid())
      returning id, loan_no into lid, lno;
  else
    select id, version, loan_no into lid, ver, old_no from loans where id = p_id and company_id = p_company and parent_id is null for update;
    if lid is null then raise exception 'Loan not found'; end if;
    if ver <> coalesce(p_version, 0) then raise exception 'This loan was changed by someone else. Open it again and redo your change.'; end if;
    old_json := loan_json(lid);
    insert into loan_history (loan_id, loan_no, company_id, action, before, changed_by) values (lid, old_no, p_company, 'EDIT', old_json, auth.uid());
    update loans set party_id = pty.id, loan_date = v_date, frequency = v_freq, every_days = v_every, n_dues = v_n, first_due = v_first,
           loan_amount = v_amt, interest = v_int, documents = v_doc, narration = v_nar, mediator_name = v_med, mediator_amount = v_medamt,
           version = version + 1, updated_by = auth.uid(), updated_at = now()
     where id = lid returning loan_no into lno;
  end if;

  delete from loan_dues where loan_id = lid;
  insert into loan_dues (loan_id, due_no, due_date, amount)
    select lid, x.n, (x.d->>'due_date')::date, (x.d->>'amount')::numeric
    from jsonb_array_elements(p_loan->'dues') with ordinality as x(d, n);
  delete from loan_payouts where loan_id = lid;
  insert into loan_payouts (loan_id, line_no, ledger_id, amount, ref)
    select lid, x.n, (x.p->>'ledger_id')::uuid, (x.p->>'amount')::numeric, nullif(trim(coalesce(x.p->>'ref','')), '')
    from jsonb_array_elements(p_loan->'payouts') with ordinality as x(p, n);

  -- branch child loans: keep each branch's number when it stays, add new branches, drop removed ones
  delete from loans c where c.parent_id = lid
     and not exists (select 1 from jsonb_array_elements(coalesce(p_loan->'shares','[]'::jsonb)) x where (x.value->>'company_id')::uuid = c.company_id);
  for s in select * from jsonb_array_elements(coalesce(p_loan->'shares','[]'::jsonb)) loop
    update loans set party_id = pty.id, loan_date = v_date, frequency = v_freq, every_days = v_every, n_dues = v_n, first_due = v_first,
           loan_amount = (s->>'loan_amount')::numeric, interest = (s->>'interest')::numeric, documents = (s->>'documents')::numeric,
           share_pct = (s->>'pct')::numeric, narration = v_nar, version = version + 1, updated_by = auth.uid(), updated_at = now()
     where parent_id = lid and company_id = (s->>'company_id')::uuid;
    if not found then
      insert into loans (company_id, parent_id, party_id, loan_date, frequency, every_days, n_dues, first_due, loan_amount, interest, documents, share_pct, narration, created_by, updated_by)
        values ((s->>'company_id')::uuid, lid, pty.id, v_date, v_freq, v_every, v_n, v_first, (s->>'loan_amount')::numeric, (s->>'interest')::numeric,
                (s->>'documents')::numeric, (s->>'pct')::numeric, v_nar, auth.uid(), auth.uid());
    end if;
  end loop;

  -- ----- postings -----
  -- Written the way the owner's design shows them: the loan is paid out in full (Loan Dr, Cash/Bank Cr),
  -- then interest and document charges are received back in cash (Cash Dr, Interest Cr / Documents Cr).
  -- In cash the net effect is the amount actually paid.
  nar := 'Loan ' || lno || ' - ' || pty.name;
  create temp table if not exists _loan_lines (l_co uuid, l_ledger uuid, l_amount numeric, l_nar text) on commit drop;
  truncate _loan_lines;
  if n_branches = 0 then
    insert into _loan_lines values (p_company, (heads->>'loan')::uuid, v_amt, nar);
    for k in 1 .. array_length(pay_ids, 1) loop
      insert into _loan_lines values (p_company, pay_ids[k], -pay_amts[k], coalesce(nullif(trim(coalesce(p_loan->'payouts'->(k-1)->>'ref','')),'') || ' - ', '') || nar);
    end loop;
    insert into _loan_lines values (p_company, (heads->>'cash')::uuid, -(v_int + v_doc), nar),
      (p_company, (heads->>'cash')::uuid, v_int, 'Interest - ' || nar), (p_company, (heads->>'interest')::uuid, -v_int, 'Interest - ' || nar),
      (p_company, (heads->>'cash')::uuid, v_doc, 'Documents - ' || nar), (p_company, (heads->>'documents')::uuid, -v_doc, 'Documents - ' || nar);
    if v_medpost then
      insert into _loan_lines values (p_company, medhead, v_medamt, 'Mediator commission ' || v_med || ' - ' || nar),
        (p_company, (heads->>'cash')::uuid, -v_medamt, 'Mediator commission ' || v_med || ' - ' || nar);
    end if;
  else
    -- each branch pays out its own share; every payment account is split in proportion to the branch's amount paid,
    -- in whole rupees; the last account of a branch and the last branch take the rounding so all totals match exactly
    used := array_fill(0::numeric, array[array_length(pay_ids, 1)]);
    s_idx := 0;
    for s in select * from jsonb_array_elements(p_loan->'shares') loop
      s_idx := s_idx + 1;
      bco := (s->>'company_id')::uuid; bamt := (s->>'loan_amount')::numeric; bint := (s->>'interest')::numeric; bdoc := (s->>'documents')::numeric;
      s_net := bamt - bint - bdoc;
      insert into _loan_lines values (bco, (heads->>'loan')::uuid, bamt, nar);
      s_left := s_net;
      for k in 1 .. array_length(pay_ids, 1) loop
        if s_idx = n_shares then part := pay_amts[k] - used[k];
        elsif k = array_length(pay_ids, 1) then part := s_left;
        else part := least(s_left, round(pay_amts[k] * s_net / v_net)); end if;
        if part < 0 then raise exception 'The payment lines cannot be split between the branches. Change the branch amounts or pay from fewer accounts.'; end if;
        used[k] := used[k] + part; s_left := s_left - part;
        insert into _loan_lines values (bco, pay_ids[k], -part, coalesce(nullif(trim(coalesce(p_loan->'payouts'->(k-1)->>'ref','')),'') || ' - ', '') || nar);
      end loop;
      if s_left <> 0 then raise exception 'The payment lines cannot be split between the branches. Change the branch amounts or pay from fewer accounts.'; end if;
      insert into _loan_lines values (bco, (heads->>'cash')::uuid, -(bint + bdoc), nar),
        (bco, (heads->>'cash')::uuid, bint, 'Interest - ' || nar), (bco, (heads->>'interest')::uuid, -bint, 'Interest - ' || nar),
        (bco, (heads->>'cash')::uuid, bdoc, 'Documents - ' || nar), (bco, (heads->>'documents')::uuid, -bdoc, 'Documents - ' || nar);
      if v_medpost then
        bmed := case when s_idx = n_shares then v_medamt - medused else round(v_medamt * (s->>'pct')::numeric / 100) end;
        medused := medused + bmed;
        insert into _loan_lines values (bco, medhead, bmed, 'Mediator commission ' || v_med || ' - ' || nar),
          (bco, (heads->>'cash')::uuid, -bmed, 'Mediator commission ' || v_med || ' - ' || nar);
      end if;
    end loop;
    -- a Common company with "Keep a full copy of each loan" (companies.full_copy, like the old DOS program)
    -- also holds the whole loan in its own books, besides the branches' shares
    if co.full_copy then
      insert into _loan_lines values (p_company, (heads->>'loan')::uuid, v_amt, nar);
      for k in 1 .. array_length(pay_ids, 1) loop
        insert into _loan_lines values (p_company, pay_ids[k], -pay_amts[k], coalesce(nullif(trim(coalesce(p_loan->'payouts'->(k-1)->>'ref','')),'') || ' - ', '') || nar);
      end loop;
      insert into _loan_lines values (p_company, (heads->>'cash')::uuid, -(v_int + v_doc), nar),
        (p_company, (heads->>'cash')::uuid, v_int, 'Interest - ' || nar), (p_company, (heads->>'interest')::uuid, -v_int, 'Interest - ' || nar),
        (p_company, (heads->>'cash')::uuid, v_doc, 'Documents - ' || nar), (p_company, (heads->>'documents')::uuid, -v_doc, 'Documents - ' || nar);
      if v_medpost then
        insert into _loan_lines values (p_company, medhead, v_medamt, 'Mediator commission ' || v_med || ' - ' || nar),
          (p_company, (heads->>'cash')::uuid, -v_medamt, 'Mediator commission ' || v_med || ' - ' || nar);
      end if;
    end if;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('company_id', l_co, 'ledger_id', l_ledger, 'amount', l_amount, 'narration', l_nar)), '[]')
    into lines from _loan_lines where l_amount <> 0;
  perform repost_source(p_company, 'loan', lid::text, v_date, lines);
  return loan_json(lid);
end $$;
