-- =====================================================================
-- Migration 015: Loans (loan entry; collections come in a later migration)
-- Run AFTER 014. Safe to run more than once.
--
-- Decided with the owner:
--   * Due period is chosen per loan: DAILY, WEEKLY or MONTHLY. The dues (instalments) are stored one by one
--     and may be edited; together they must add up to the loan amount.
--   * Interest and document charges are DEDUCTED AT PAYOUT: the borrower gets
--     loan amount - interest - document charges, and repays the loan amount in dues.
--   * The payout may be split between Cash and one or more Bank accounts.
--   * A Common company with branches: the branch percentages are TYPED ON EACH LOAN (total 100).
--     Each branch gets its share in whole rupees (loan, interest, documents); the screen fills them
--     from the % and the user may adjust them; totals that do not match block saving.
--     The whole loan is posted to the branches (the Common company keeps the party and the loan record).
--   * Loan number: one running number for all companies (gaps are fine). The head loan and each branch
--     child loan get their own numbers; children point to the head loan.
--   * A party may have several loans, but only one per loan date (per company).
--   * Amounts are whole rupees.
--
-- Posting (source 'loan', one set per head loan), in each company that takes the loan:
--   Loan account        Dr  loan amount
--   Interest account    Cr  interest
--   Documents account   Cr  document charges
--   Cash / Bank         Cr  amount paid out
-- Every edit stores the loan as it was before in loan_history (the audit trail).
-- =====================================================================

create sequence if not exists loan_no_seq;

create table if not exists loans (
  id          uuid primary key default gen_random_uuid(),
  loan_no     bigint not null default nextval('loan_no_seq') unique,
  company_id  uuid not null references companies(id),
  parent_id   uuid references loans(id) on delete cascade,     -- set on a branch child loan
  party_id    uuid not null references parties(id),
  loan_date   date not null,
  frequency   text not null check (frequency in ('DAILY','WEEKLY','MONTHLY')),
  n_dues      integer not null check (n_dues between 1 and 1000),
  first_due   date not null,
  loan_amount numeric(14,2) not null check (loan_amount > 0),
  interest    numeric(14,2) not null default 0 check (interest >= 0),
  documents   numeric(14,2) not null default 0 check (documents >= 0),
  share_pct   numeric(6,2),                                     -- branch child loans only
  narration   text,
  status      text not null default 'ACTIVE' check (status in ('ACTIVE','CLOSED')),
  version     integer not null default 1,
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id),
  updated_at  timestamptz not null default now()
);
create unique index if not exists loans_party_date_uq on loans (company_id, party_id, loan_date) where parent_id is null;
create unique index if not exists loans_child_uq on loans (parent_id, company_id) where parent_id is not null;
create index if not exists loans_company_date_idx on loans (company_id, loan_date);
create index if not exists loans_party_idx on loans (party_id);

create table if not exists loan_dues (
  loan_id  uuid not null references loans(id) on delete cascade,
  due_no   integer not null,
  due_date date not null,
  amount   numeric(14,2) not null check (amount > 0),
  primary key (loan_id, due_no)
);
create table if not exists loan_payouts (
  loan_id   uuid not null references loans(id) on delete cascade,
  line_no   integer not null,
  ledger_id uuid not null references ledger_accounts(id),
  amount    numeric(14,2) not null check (amount > 0),
  primary key (loan_id, line_no)
);
create table if not exists loan_history (
  id         bigserial primary key,
  loan_id    uuid not null,              -- no foreign key: the history stays when a loan is deleted
  loan_no    bigint not null,
  company_id uuid not null references companies(id),
  action     text not null check (action in ('EDIT','DELETE')),
  before     jsonb not null,
  changed_by uuid references auth.users(id),
  changed_at timestamptz not null default now()
);
create index if not exists loan_history_loan_idx on loan_history (loan_id, changed_at);

alter table loans enable row level security;
alter table loan_dues enable row level security;
alter table loan_payouts enable row level security;
alter table loan_history enable row level security;
drop policy if exists ln_read on loans;
create policy ln_read on loans for select using (can_access_company(company_id));
drop policy if exists ld_read on loan_dues;
create policy ld_read on loan_dues for select using (exists (select 1 from loans l where l.id = loan_id and can_access_company(l.company_id)));
drop policy if exists lp_read on loan_payouts;
create policy lp_read on loan_payouts for select using (exists (select 1 from loans l where l.id = loan_id and can_access_company(l.company_id)));
drop policy if exists lh_read on loan_history;
create policy lh_read on loan_history for select using (can_access_company(company_id));
grant select on loans, loan_dues, loan_payouts, loan_history to authenticated;   -- writes only through save_loan() / delete_loan()

-- ---------- one loan with its dues, payout lines and branch shares (for the screen and the audit trail) ----------
-- (runs with the caller's rights, so on its own it shows only what the caller may read)
create or replace function loan_json(p_id uuid) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', l.id, 'loan_no', l.loan_no, 'company_id', l.company_id, 'party_id', l.party_id, 'loan_date', l.loan_date,
    'frequency', l.frequency, 'n_dues', l.n_dues, 'first_due', l.first_due,
    'loan_amount', l.loan_amount, 'interest', l.interest, 'documents', l.documents, 'narration', l.narration,
    'status', l.status, 'version', l.version,
    'dues', coalesce((select jsonb_agg(jsonb_build_object('due_date', d.due_date, 'amount', d.amount) order by d.due_no) from loan_dues d where d.loan_id = l.id), '[]'),
    'payouts', coalesce((select jsonb_agg(jsonb_build_object('ledger_id', p.ledger_id, 'amount', p.amount) order by p.line_no) from loan_payouts p where p.loan_id = l.id), '[]'),
    'shares', coalesce((select jsonb_agg(jsonb_build_object('company_id', c.company_id, 'loan_no', c.loan_no, 'pct', c.share_pct,
                         'loan_amount', c.loan_amount, 'interest', c.interest, 'documents', c.documents) order by c.loan_no)
                        from loans c where c.parent_id = l.id), '[]'))
  from loans l where l.id = p_id
$$;

create or replace function get_loan(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c uuid;
begin
  select company_id into c from loans where id = p_id and parent_id is null;
  if c is null or not can_access_company(c) then raise exception 'Loan not found'; end if;
  return loan_json(p_id);
end $$;

-- ---------- save (new or edit) ----------
-- p_loan: { party_id, loan_date, frequency, n_dues, first_due, loan_amount, interest, documents, narration,
--           dues: [{due_date, amount}], payouts: [{ledger_id, amount}],
--           shares: [{company_id, pct, loan_amount, interest, documents}]   (Common company with branches only) }
create or replace function save_loan(p_company uuid, p_id uuid, p_loan jsonb, p_version integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  co record; pty record; lid uuid; ver integer; old_no bigint; lno bigint; old_json jsonb;
  v_date date; v_freq text; v_n integer; v_first date; v_amt numeric; v_int numeric; v_doc numeric; v_net numeric; v_nar text;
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
  v_n     := (p_loan->>'n_dues')::integer;
  v_first := (p_loan->>'first_due')::date;
  v_amt   := coalesce((p_loan->>'loan_amount')::numeric, 0);
  v_int   := coalesce((p_loan->>'interest')::numeric, 0);
  v_doc   := coalesce((p_loan->>'documents')::numeric, 0);
  v_nar   := nullif(trim(coalesce(p_loan->>'narration','')), '');
  if v_date is null then raise exception 'Enter the loan date'; end if;
  select * into pty from parties where id = (p_loan->>'party_id')::uuid and company_id = p_company;
  if not found then raise exception 'Choose the party'; end if;
  if v_freq is null or v_freq not in ('DAILY','WEEKLY','MONTHLY') then raise exception 'Choose the due period (daily, weekly or monthly)'; end if;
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
  if v_n is distinct from i then v_n := i; end if;
  if v_first is distinct from (p_loan->'dues'->0->>'due_date')::date then v_first := (p_loan->'dues'->0->>'due_date')::date; end if;
  if tot <> v_amt then raise exception 'The dues add up to %, but the loan amount is %', tot, v_amt; end if;

  -- ----- payout lines: Cash or Bank accounts, adding up to the amount paid -----
  heads := get_heads(array['cash','loan','interest','documents']);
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
    insert into loans (company_id, party_id, loan_date, frequency, n_dues, first_due, loan_amount, interest, documents, narration, created_by, updated_by)
      values (p_company, pty.id, v_date, v_freq, v_n, v_first, v_amt, v_int, v_doc, v_nar, auth.uid(), auth.uid())
      returning id, loan_no into lid, lno;
  else
    select id, version, loan_no into lid, ver, old_no from loans where id = p_id and company_id = p_company and parent_id is null for update;
    if lid is null then raise exception 'Loan not found'; end if;
    if ver <> coalesce(p_version, 0) then raise exception 'This loan was changed by someone else. Open it again and redo your change.'; end if;
    old_json := loan_json(lid);
    insert into loan_history (loan_id, loan_no, company_id, action, before, changed_by) values (lid, old_no, p_company, 'EDIT', old_json, auth.uid());
    update loans set party_id = pty.id, loan_date = v_date, frequency = v_freq, n_dues = v_n, first_due = v_first,
           loan_amount = v_amt, interest = v_int, documents = v_doc, narration = v_nar,
           version = version + 1, updated_by = auth.uid(), updated_at = now()
     where id = lid returning loan_no into lno;
  end if;

  delete from loan_dues where loan_id = lid;
  insert into loan_dues (loan_id, due_no, due_date, amount)
    select lid, x.n, (x.d->>'due_date')::date, (x.d->>'amount')::numeric
    from jsonb_array_elements(p_loan->'dues') with ordinality as x(d, n);
  delete from loan_payouts where loan_id = lid;
  insert into loan_payouts (loan_id, line_no, ledger_id, amount)
    select lid, x.n, (x.p->>'ledger_id')::uuid, (x.p->>'amount')::numeric
    from jsonb_array_elements(p_loan->'payouts') with ordinality as x(p, n);

  -- branch child loans: keep each branch's number when it stays, add new branches, drop removed ones
  delete from loans c where c.parent_id = lid
     and not exists (select 1 from jsonb_array_elements(coalesce(p_loan->'shares','[]'::jsonb)) x where (x.value->>'company_id')::uuid = c.company_id);
  for s in select * from jsonb_array_elements(coalesce(p_loan->'shares','[]'::jsonb)) loop
    update loans set party_id = pty.id, loan_date = v_date, frequency = v_freq, n_dues = v_n, first_due = v_first,
           loan_amount = (s->>'loan_amount')::numeric, interest = (s->>'interest')::numeric, documents = (s->>'documents')::numeric,
           share_pct = (s->>'pct')::numeric, narration = v_nar, version = version + 1, updated_by = auth.uid(), updated_at = now()
     where parent_id = lid and company_id = (s->>'company_id')::uuid;
    if not found then
      insert into loans (company_id, parent_id, party_id, loan_date, frequency, n_dues, first_due, loan_amount, interest, documents, share_pct, narration, created_by, updated_by)
        values ((s->>'company_id')::uuid, lid, pty.id, v_date, v_freq, v_n, v_first, (s->>'loan_amount')::numeric, (s->>'interest')::numeric,
                (s->>'documents')::numeric, (s->>'pct')::numeric, v_nar, auth.uid(), auth.uid());
    end if;
  end loop;

  -- ----- postings -----
  nar := 'Loan ' || lno || ' - ' || pty.name;
  if n_branches = 0 then
    lines := jsonb_build_array(jsonb_build_object('ledger_id', heads->>'loan', 'amount', v_amt, 'narration', nar));
    if v_int > 0 then lines := lines || jsonb_build_object('ledger_id', heads->>'interest', 'amount', -v_int, 'narration', nar); end if;
    if v_doc > 0 then lines := lines || jsonb_build_object('ledger_id', heads->>'documents', 'amount', -v_doc, 'narration', nar); end if;
    for k in 1 .. array_length(pay_ids, 1) loop
      lines := lines || jsonb_build_object('ledger_id', pay_ids[k], 'amount', -pay_amts[k], 'narration', nar);
    end loop;
  else
    -- each branch pays out its own share; every payment account is split in proportion to the branch's amount paid,
    -- in whole rupees; the last account of a branch and the last branch take the rounding so all totals match exactly
    used := array_fill(0::numeric, array[array_length(pay_ids, 1)]);
    s_idx := 0;
    for s in select * from jsonb_array_elements(p_loan->'shares') loop
      s_idx := s_idx + 1;
      bco := (s->>'company_id')::uuid; bamt := (s->>'loan_amount')::numeric; bint := (s->>'interest')::numeric; bdoc := (s->>'documents')::numeric;
      s_net := bamt - bint - bdoc;
      lines := lines || jsonb_build_object('company_id', bco, 'ledger_id', heads->>'loan', 'amount', bamt, 'narration', nar);
      if bint > 0 then lines := lines || jsonb_build_object('company_id', bco, 'ledger_id', heads->>'interest', 'amount', -bint, 'narration', nar); end if;
      if bdoc > 0 then lines := lines || jsonb_build_object('company_id', bco, 'ledger_id', heads->>'documents', 'amount', -bdoc, 'narration', nar); end if;
      s_left := s_net;
      for k in 1 .. array_length(pay_ids, 1) loop
        if s_idx = n_shares then part := pay_amts[k] - used[k];                       -- last branch: what is left of each account
        elsif k = array_length(pay_ids, 1) then part := s_left;                        -- last account of a branch: the rest of its payout
        else part := least(s_left, round(pay_amts[k] * s_net / v_net)); end if;
        if part < 0 then raise exception 'The payment lines cannot be split between the branches. Change the branch amounts or pay from fewer accounts.'; end if;
        used[k] := used[k] + part; s_left := s_left - part;
        if part > 0 then lines := lines || jsonb_build_object('company_id', bco, 'ledger_id', pay_ids[k], 'amount', -part, 'narration', nar); end if;
      end loop;
      if s_left <> 0 then raise exception 'The payment lines cannot be split between the branches. Change the branch amounts or pay from fewer accounts.'; end if;
    end loop;
  end if;
  perform repost_source(p_company, 'loan', lid::text, v_date, lines);
  return loan_json(lid);
end $$;

-- ---------- delete ----------
create or replace function delete_loan(p_id uuid, p_version integer) returns void
language plpgsql security definer set search_path = public as $$
declare l record;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can delete loans' using errcode = '42501'; end if;
  select * into l from loans where id = p_id and parent_id is null for update;
  if not found or not can_access_company(l.company_id) then raise exception 'Loan not found'; end if;
  if l.version <> coalesce(p_version, 0) then raise exception 'This loan was changed by someone else. Open it again first.'; end if;
  insert into loan_history (loan_id, loan_no, company_id, action, before, changed_by) values (l.id, l.loan_no, l.company_id, 'DELETE', loan_json(l.id), auth.uid());
  perform repost_source(l.company_id, 'loan', l.id::text, l.loan_date, '[]'::jsonb);
  delete from loans where id = l.id;
end $$;

grant execute on function get_loan(uuid) to authenticated;
grant execute on function save_loan(uuid,uuid,jsonb,integer) to authenticated;
grant execute on function delete_loan(uuid,integer) to authenticated;
