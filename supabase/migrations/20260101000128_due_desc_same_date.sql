-- LOAN DUES: DESC, PR.NAME AND THE SAME DATE (owner: "Loan entries : Dues - edits -> Add 2 more columns Desc (normal)
-- Pr.Name (Load previous typed)", "Dues can be on the same dates (Due no is unique) with some indicator"):
--   loan_dues.descr / pr_name   free text per due (Desc up to 100, Pr.Name up to 60 letters; spaces tidied; empty = null)
--   save_loan                   a due may have the SAME date as the one before (never an earlier one); stores both texts
--   loan_json                   each due returns descr and pr_name
--   due_pr_names()              the Pr.Names typed before in this workspace (the form offers them), at most 500
-- Due numbers stay unique (primary key loan_id, due_no); collections are applied to the dues in due-number order as before.
-- save_loan and loan_json are copied from migration 121 with only these changes.
alter table loan_dues add column if not exists descr text;
alter table loan_dues add column if not exists pr_name text;

create or replace function loan_json(p_id uuid) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', l.id, 'loan_no', l.loan_no, 'company_id', l.company_id, 'party_id', l.party_id, 'loan_date', l.loan_date,
    'frequency', l.frequency, 'every_days', l.every_days, 'n_dues', l.n_dues, 'first_due', l.first_due,
    'loan_amount', l.loan_amount, 'interest', l.interest, 'documents', l.documents, 'narration', l.narration, 'mediator_name', l.mediator_name, 'mediator_amount', l.mediator_amount,
    'status', l.status, 'version', l.version,
    'dues', coalesce((select jsonb_agg(jsonb_build_object('due_date', d.due_date, 'amount', d.amount, 'descr', d.descr, 'pr_name', d.pr_name) order by d.due_no) from loan_dues d where d.loan_id = l.id), '[]'),
    'payouts', coalesce((select jsonb_agg(jsonb_build_object('ledger_id', p.ledger_id, 'amount', p.amount, 'ref', p.ref) order by p.line_no) from loan_payouts p where p.loan_id = l.id), '[]'),
    'shares', coalesce((select jsonb_agg(jsonb_build_object('company_id', c.company_id, 'loan_no', c.loan_no, 'pct', c.share_pct,
                         'loan_amount', c.loan_amount, 'interest', c.interest, 'documents', c.documents,
                         'mediator', case when l.mediator_amount > 0 and (select sum(x.mediator_amount) from loans x where x.parent_id = l.id) = l.mediator_amount
                                          then c.mediator_amount end) order by c.loan_no)
                        from loans c where c.parent_id = l.id), '[]'))
  from loans l where l.id = p_id
$$;

create or replace function save_loan(p_company uuid, p_id uuid, p_loan jsonb, p_version integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_med text; v_medamt numeric; v_medpost boolean; medhead uuid; bmed numeric; medused numeric := 0;
  co record; pty record; lid uuid; ver integer; old_no bigint; lno bigint; old_json jsonb;
  v_date date; v_freq text; v_every integer; v_n integer; v_cash_extra numeric; v_first date; v_amt numeric; v_int numeric; v_doc numeric; v_net numeric; v_nar text;
  heads jsonb; d jsonb; p jsonb; s jsonb; i integer; prev date; tot numeric; tot2 numeric; tot3 numeric; tot4 numeric;
  n_branches integer; n_shares integer; lines jsonb := '[]'; nar text;
  pay_ids uuid[] := '{}'; pay_amts numeric[] := '{}'; used numeric[]; k integer; part numeric; s_net numeric; s_left numeric;
  bco uuid; bamt numeric; bint numeric; bdoc numeric; bpct numeric; s_idx integer; tot5 numeric := 0; n_med integer := 0;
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
    if prev is not null and (d->>'due_date')::date < prev then raise exception 'Due % cannot be dated before due %', i, i - 1; end if;   -- the same date is allowed (migration 128)
    if length(coalesce(d->>'descr', '')) > 100 or length(coalesce(d->>'pr_name', '')) > 60 then raise exception 'Due %: Desc is at most 100 letters, Pr.Name 60', i; end if;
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
      -- (migration 121) the branch's own mediator amount, typed in the Split shares window
      if s ? 'mediator' then
        bmed := coalesce((s->>'mediator')::numeric, 0);
        if bmed < 0 then raise exception 'Share line %: the mediator amount cannot be below zero', i; end if;
        if v_medpost and bmed <> trunc(bmed) then raise exception 'Share line %: whole rupees only', i; end if;
        tot5 := tot5 + bmed; n_med := n_med + 1;
      end if;
    end loop;
    if n_med > 0 and (n_med <> n_shares or tot5 <> v_medamt) then raise exception 'Branch mediator amounts add up to %, not %', tot5, v_medamt; end if;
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
  insert into loan_dues (loan_id, due_no, due_date, amount, descr, pr_name)
    select lid, x.n, (x.d->>'due_date')::date, (x.d->>'amount')::numeric,
           nullif(btrim(regexp_replace(coalesce(x.d->>'descr', ''), '\s+', ' ', 'g')), ''), nullif(btrim(regexp_replace(coalesce(x.d->>'pr_name', ''), '\s+', ' ', 'g')), '')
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
           share_pct = (s->>'pct')::numeric, mediator_amount = coalesce(case when s ? 'mediator' then (s->>'mediator')::numeric end, 0),
           narration = v_nar, version = version + 1, updated_by = auth.uid(), updated_at = now()
     where parent_id = lid and company_id = (s->>'company_id')::uuid;
    if not found then
      insert into loans (company_id, parent_id, party_id, loan_date, frequency, every_days, n_dues, first_due, loan_amount, interest, documents, share_pct, mediator_amount, narration, created_by, updated_by)
        values ((s->>'company_id')::uuid, lid, pty.id, v_date, v_freq, v_every, v_n, v_first, (s->>'loan_amount')::numeric, (s->>'interest')::numeric,
                (s->>'documents')::numeric, (s->>'pct')::numeric, coalesce(case when s ? 'mediator' then (s->>'mediator')::numeric end, 0), v_nar, auth.uid(), auth.uid());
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
        bmed := case when s ? 'mediator' then (s->>'mediator')::numeric when s_idx = n_shares then v_medamt - medused else round(v_medamt * (s->>'pct')::numeric / 100) end;
        medused := medused + bmed;
        insert into _loan_lines values (bco, medhead, bmed, 'Mediator commission ' || v_med || ' - ' || nar),
          (bco, (heads->>'cash')::uuid, -bmed, 'Mediator commission ' || v_med || ' - ' || nar);
      end if;
    end loop;
    -- the Common company itself holds the whole loan (the customer's view); the branches above hold their shares
    -- (who shares the profit or loss). Same lines as an Individual company's loan.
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
  select coalesce(jsonb_agg(jsonb_build_object('company_id', l_co, 'ledger_id', l_ledger, 'amount', l_amount, 'narration', l_nar)), '[]')
    into lines from _loan_lines where l_amount <> 0;
  perform repost_source(p_company, 'loan', lid::text, v_date, lines);
  return loan_json(lid);
end $$;


create or replace function due_pr_names() returns setof text
language sql stable security definer set search_path = public as $$
  select n from (select distinct d.pr_name n from loan_dues d join loans l on l.id = d.loan_id join companies c on c.id = l.company_id
                  where c.workspace_id = (select current_ws()) and d.pr_name is not null) x
   order by n limit 500
$$;
revoke all on function due_pr_names() from public, anon;
grant execute on function due_pr_names() to authenticated;
