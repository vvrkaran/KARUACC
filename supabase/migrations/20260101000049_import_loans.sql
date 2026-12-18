-- 049: IMPORT OF THE OLD DOS LOANS SIDE (Settings > Import (old DOS) > Loans & collections; admin only). Safe to re-run.
-- The .DBF files (LINE, LNMAS, LOAN, LNDUES, LNPAY, LRECP) are read IN THE BROWSER (web/importloans.js); only what is
-- needed is sent here. NOTHING IS POSTED: the old Common site's books (imported by the accounts import) already hold
-- the loans and collections as cash / bank book lines, so posting them again would count them twice.
-- That is also why imported loans and imported collection days are LOCKED in the app (a change would post them):
--   an imported loan cannot be changed through save_loan (its version cannot move); imported collection lines cannot be
--   changed or deleted (save_collections on such a day is refused). New collections on NEW days for an imported loan
--   are normal (they post as usual, the branches get their share through the imported branch share loans).
-- Running the import again first removes everything an earlier loans import brought in (customers are kept and updated).
-- Old numbers are kept: parties.old_code (LNMAS.CODE), parties.old_id (LNMAS.ID), loans.old_no (LOAN.NO).

alter table parties add column if not exists old_code text;
alter table parties add column if not exists old_id text;
alter table loans add column if not exists old_no text;
alter table loans add column if not exists imported boolean not null default false;
alter table collections add column if not exists imported boolean not null default false;
alter table collection_days add column if not exists imported boolean not null default false;
create index if not exists parties_old_code_idx on parties (company_id, old_code) where old_code is not null;
create index if not exists loans_old_no_idx on loans (old_no) where old_no is not null;

-- ---------- locks ----------
create or replace function loans_import_lock() returns trigger
language plpgsql as $$
begin
  if old.imported and new.version is distinct from old.version and coalesce(current_setting('app.loan_import', true), '') <> 'on' then
    raise exception 'Loan % came from the old DOS program. It cannot be changed here: its accounts entries are already in the imported books.', coalesce(old.old_no, old.loan_no::text);
  end if;
  return new;
end $$;
drop trigger if exists loans_import_lock_trg on loans;
create trigger loans_import_lock_trg before update on loans for each row execute function loans_import_lock();

create or replace function collections_import_lock() returns trigger
language plpgsql as $$
begin
  -- pg_trigger_depth() > 1: removed together with its loan (a cascade), which delete_loan / the imports decide
  if old.imported and pg_trigger_depth() = 1 and coalesce(current_setting('app.loan_import', true), '') <> 'on' then
    raise exception 'The collections of % came from the old DOS program and cannot be changed here.', to_char(old.coll_date, 'DD/MM/YYYY');
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists collections_import_lock_trg on collections;
create trigger collections_import_lock_trg before update or delete on collections for each row execute function collections_import_lock();

-- ---------- helpers ----------
-- the workspace's loan company (Individual / Common that gives loans) or an error
create or replace function import_loans_company(p_id uuid) returns companies
language plpgsql stable security definer set search_path = public as $$
declare c companies;
begin
  select * into c from companies where id = p_id and workspace_id = current_ws();
  if not found then raise exception 'Company not found in this workspace'; end if;
  if c.company_type = 'BRANCH' or c.business = 'ACCOUNTS' then raise exception 'Company "%" does not give loans', c.name; end if;
  return c;
end $$;
revoke all on function import_loans_company(uuid) from public;
revoke all on function import_loans_company(uuid) from authenticated;

-- ---------- 1. clear the earlier loans import, then lines and customers ----------
-- p: { confirm: 'IMPORT LOANS', companies: [uuid...] (the loan companies the files go to),
--      lines: [{code, name, desc}], parties: [{old_code, company_id, name, old_id, area, phone, address, line}] }
create or replace function import_loans_start(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  w uuid := current_ws(); x jsonb; c companies; lid uuid; pid uuid; n_new integer := 0; n_upd integer := 0; n_lines integer := 0;
  nxt integer; ids jsonb := '{}'; lines jsonb := '{}'; cos uuid[]; bad text;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  if p->>'confirm' is distinct from 'IMPORT LOANS' then raise exception 'Type IMPORT LOANS to confirm'; end if;
  select array_agg(v::uuid) into cos from jsonb_array_elements_text(coalesce(p->'companies', '[]')) v;
  if cos is null then raise exception 'Choose the company the loans go to'; end if;
  foreach lid in array cos loop perform import_loans_company(lid); end loop;
  -- collections typed in the app on an imported loan have their own accounts entries: removing the loan would leave them behind
  select l.old_no || ' (' || to_char(min(cl.coll_date), 'DD/MM/YYYY') || ')' into bad
    from collections cl join loans l on l.id = cl.loan_id
   where l.imported and not cl.imported and l.company_id in (select id from companies where workspace_id = w)
   group by l.old_no order by l.old_no limit 1;
  if bad is not null then
    raise exception 'Old loan % has collections typed in the app. Delete those collection days first (Work > Collections), then import again.', bad;
  end if;
  perform set_config('app.loan_import', 'on', true);

  -- what an earlier loans import brought in (any company of the workspace)
  delete from loans where imported and parent_id is not null and company_id in (select id from companies where workspace_id = w);
  delete from loans where imported and company_id in (select id from companies where workspace_id = w);
  delete from collection_days d where d.imported and d.company_id in (select id from companies where workspace_id = w)
     and not exists (select 1 from collections x where x.company_id = d.company_id and x.coll_date = d.coll_date);

  -- lines (LINE.DBF): matched by code, then by name
  for x in select * from jsonb_array_elements(coalesce(p->'lines', '[]')) loop
    select id into lid from lines where workspace_id = w and upper(trim(code)) = upper(trim(x->>'code'));
    if lid is null then select id into lid from lines where workspace_id = w and lower(trim(name)) = lower(trim(x->>'name')); end if;
    if lid is null then
      insert into lines (workspace_id, code, name, description) values (w, nullif(trim(x->>'code'), ''), trim(x->>'name'), nullif(trim(coalesce(x->>'desc', '')), ''))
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

-- ---------- 2. loans (a batch): the Common / own loan with its dues, payout and branch share loans ----------
-- each: { old_no, company_id, party_id, loan_date, frequency DAYS|MONTHLY, every_days, loan_amount, interest, documents,
--         mediator_name, mediator_amount, narration, dues: [[date, amount], ...], payouts: [{ledger_code, amount}],
--         shares: [{company_id, old_no, loan_amount, interest, documents}] }   returns { old_no: loan id }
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
      i := i + 1;
      select id into led from ledger_accounts where workspace_id = w and code = s->>'ledger_code';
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

-- ---------- 3. collections of one company (a batch, in date order; line numbers follow on after a day's existing lines) ----------
-- rows: [{loan_id, date, amount, ledger_id, narration}]
create or replace function import_loans_collections(p_company uuid, p_rows jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare w uuid := current_ws(); x jsonb; c companies; ln record; cash uuid; n integer := 0; ln_no integer;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  c := import_loans_company(p_company);
  cash := (get_heads(array['cash'])->>'cash')::uuid;
  for x in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    select id, party_id, loan_date, old_no into ln from loans where id = (x->>'loan_id')::uuid and company_id = c.id and parent_id is null and imported;
    if not found then raise exception 'Collection on %: the loan is not an imported loan of %', x->>'date', c.name; end if;
    if (x->>'amount')::numeric <= 0 then raise exception 'Old loan %: a collection on % has no amount', ln.old_no, x->>'date'; end if;
    if (x->>'ledger_id')::uuid is distinct from cash
       and not exists (select 1 from ledger_accounts where id = (x->>'ledger_id')::uuid and workspace_id = w and kind = 'Bank') then
      raise exception 'Choose Cash or a bank book for the collections'; end if;
    select coalesce(max(line_no), 0) + 1 into ln_no from collections where company_id = c.id and coll_date = (x->>'date')::date;
    insert into collections (company_id, coll_date, line_no, loan_id, party_id, amount, ledger_id, narration, imported, created_by)
      values (c.id, (x->>'date')::date, ln_no, ln.id, ln.party_id, (x->>'amount')::numeric, (x->>'ledger_id')::uuid,
              nullif(trim(coalesce(x->>'narration', '')), ''), true, auth.uid());
    insert into collection_days (company_id, coll_date, version, imported) values (c.id, (x->>'date')::date, 1, true)
      on conflict (company_id, coll_date) do nothing;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- 4. finish: status from what was collected; and the check list (also "Check again") ----------
create or replace function import_loans_verify() returns table(old_no text, loan_no bigint, company_id uuid, party_old_code text, customer text,
  loan_date date, loan_amount numeric, interest numeric, n_dues integer, dues_total numeric, first_due date, last_due date,
  collected numeric, receipts integer, status text, shares integer, shares_total numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  return query
  select l.old_no, l.loan_no, l.company_id, p.old_code, p.name, l.loan_date, l.loan_amount, l.interest, l.n_dues,
         (select coalesce(sum(d.amount), 0) from loan_dues d where d.loan_id = l.id)::numeric,
         (select min(d.due_date) from loan_dues d where d.loan_id = l.id), (select max(d.due_date) from loan_dues d where d.loan_id = l.id),
         (select coalesce(sum(x.amount), 0) from collections x where x.loan_id = l.id)::numeric,
         (select count(*) from collections x where x.loan_id = l.id)::integer, l.status,
         (select count(*) from loans ch where ch.parent_id = l.id)::integer,
         (select coalesce(sum(ch.loan_amount), 0) from loans ch where ch.parent_id = l.id)::numeric
    from loans l join parties p on p.id = l.party_id
   where l.imported and l.parent_id is null and l.company_id in (select id from companies where workspace_id = current_ws())
   order by l.old_no;
end $$;

create or replace function import_loans_finish() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  update loans l set status = case when (select coalesce(sum(x.amount), 0) from collections x where x.loan_id = coalesce(l.parent_id, l.id)) >=
                                        (select h.loan_amount from loans h where h.id = coalesce(l.parent_id, l.id)) then 'CLOSED' else 'ACTIVE' end
   where l.imported and l.company_id in (select id from companies where workspace_id = current_ws());
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function import_loans_start(jsonb) from public;
revoke all on function import_loans_batch(jsonb) from public;
revoke all on function import_loans_collections(uuid, jsonb) from public;
revoke all on function import_loans_verify() from public;
revoke all on function import_loans_finish() from public;
grant execute on function import_loans_start(jsonb) to authenticated;
grant execute on function import_loans_batch(jsonb) to authenticated;
grant execute on function import_loans_collections(uuid, jsonb) to authenticated;
grant execute on function import_loans_verify() to authenticated;
grant execute on function import_loans_finish() to authenticated;

-- ---------- Loan reports show the OLD loan number too (to compare with the old program's reports) ----------
drop function if exists rpt_loan_status(uuid, date);
create or replace function rpt_loan_status(p_company uuid, p_ason date)
returns table(loan_id uuid, loan_no bigint, party_id uuid, customer text, party_code text, line_id uuid, line_name text,
              loan_date date, frequency text, every_days integer, n_dues integer, first_due date, last_due date,
              loan_amount numeric, interest numeric, documents numeric,
              dues_now integer, to_pay numeric, collected numeric, paid_dues integer, pending_dues integer, pending numeric,
              balance numeric, oldest_unpaid date, last_coll date, closed_on date, next_due date, next_amount numeric, receipts integer, old_no text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null then raise exception 'Enter the date'; end if;
  return query
  with a as (select * from loan_due_alloc(p_company, p_ason)),
  ag as (select a.loan_id,
                max(a.due_date) last_due,
                count(*) filter (where a.due_date <= p_ason)::integer dues_now,
                coalesce(sum(a.amount) filter (where a.due_date <= p_ason), 0) to_pay,
                count(*) filter (where a.due_date <= p_ason and a.paid >= a.amount)::integer paid_dues,
                count(*) filter (where a.due_date <= p_ason and a.paid < a.amount)::integer pending_dues,
                coalesce(sum(a.amount - a.paid) filter (where a.due_date <= p_ason), 0) pending,
                min(a.due_date) filter (where a.paid < a.amount and a.due_date <= p_ason) oldest_unpaid,
                min(a.due_date) filter (where a.paid < a.amount and a.due_date > p_ason) next_due
           from a group by a.loan_id),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last_coll, count(*)::integer n
           from collections c join loans l on l.id = c.loan_id
          where l.company_id = p_company and l.parent_id is null and c.coll_date <= p_ason group by c.loan_id)
  select l.id, l.loan_no, l.party_id, p.name, p.code, p.line_id, ln.name,
         l.loan_date, l.frequency, l.every_days, l.n_dues, l.first_due, ag.last_due,
         l.loan_amount, l.interest, l.documents,
         coalesce(ag.dues_now, 0), coalesce(ag.to_pay, 0)::numeric, coalesce(cs.tot, 0)::numeric,
         coalesce(ag.paid_dues, 0), coalesce(ag.pending_dues, 0), coalesce(ag.pending, 0)::numeric,
         (l.loan_amount - coalesce(cs.tot, 0))::numeric, ag.oldest_unpaid, cs.last_coll,
         case when l.loan_amount - coalesce(cs.tot, 0) <= 0 then
           (select min(x.paid_on) from a x where x.loan_id = l.id and x.due_no = (select max(y.due_no) from a y where y.loan_id = l.id)) end,
         ag.next_due,
         (select (x.amount - x.paid)::numeric from a x where x.loan_id = l.id and x.due_date = ag.next_due order by x.due_no limit 1),
         coalesce(cs.n, 0), l.old_no
    from loans l
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join ag on ag.loan_id = l.id
    left join cs on cs.loan_id = l.id
   where l.company_id = p_company and l.parent_id is null and l.loan_date <= p_ason
   order by ln.name nulls last, p.name, l.loan_date, l.loan_no;
end $$;
revoke all on function rpt_loan_status(uuid, date) from public;
grant execute on function rpt_loan_status(uuid, date) to authenticated;
drop function if exists rpt_collections(uuid, date, date);
create or replace function rpt_collections(p_company uuid, p_from date, p_to date)
returns table(coll_date date, line_no integer, loan_id uuid, loan_no bigint, customer text, party_code text, line_name text,
              amount numeric, book text, narration text, old_no text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 400 then raise exception 'Choose at most about a year'; end if;
  return query
  select c.coll_date, c.line_no, l.id, l.loan_no, p.name, p.code, ln.name, c.amount, la.name, c.narration, l.old_no
    from collections c join loans l on l.id = c.loan_id join parties p on p.id = c.party_id
    left join lines ln on ln.id = p.line_id left join ledger_accounts la on la.id = c.ledger_id
   where c.company_id = p_company and c.coll_date between p_from and p_to
   order by c.coll_date, c.line_no;
end $$;
revoke all on function rpt_collections(uuid, date, date) from public;
grant execute on function rpt_collections(uuid, date, date) to authenticated;
create or replace function rpt_loan_detail(p_loan uuid, p_ason date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l record;
begin
  select lo.*, p.name pname, p.code pcode, ln.name lname into l
    from loans lo join parties p on p.id = lo.party_id left join lines ln on ln.id = p.line_id
   where lo.id = p_loan and lo.parent_id is null;
  if not found then raise exception 'Loan not found'; end if;
  perform 1 from report_companies(l.company_id, false);
  return jsonb_build_object(
    'loan', jsonb_build_object('id', l.id, 'loan_no', l.loan_no, 'old_no', l.old_no, 'customer', l.pname, 'party_code', l.pcode, 'line_name', l.lname,
                               'loan_date', l.loan_date, 'frequency', l.frequency, 'every_days', l.every_days, 'n_dues', l.n_dues,
                               'loan_amount', l.loan_amount, 'interest', l.interest, 'documents', l.documents, 'status', l.status, 'narration', l.narration),
    'dues', coalesce((select jsonb_agg(jsonb_build_object('due_no', a.due_no, 'due_date', a.due_date, 'amount', a.amount, 'paid', a.paid,
                                                         'paid_on', a.paid_on) order by a.due_no)
                        from loan_due_alloc(null, greatest(p_ason, l.loan_date), p_loan) a), '[]'),
    'collections', coalesce((select jsonb_agg(jsonb_build_object('coll_date', c.coll_date, 'amount', c.amount, 'book', la.name, 'narration', c.narration)
                                              order by c.coll_date, c.line_no)
                               from collections c left join ledger_accounts la on la.id = c.ledger_id
                              where c.loan_id = p_loan and c.coll_date <= p_ason), '[]'));
end $$;
revoke all on function rpt_loan_detail(uuid, date) from public;
grant execute on function rpt_loan_detail(uuid, date) to authenticated;
