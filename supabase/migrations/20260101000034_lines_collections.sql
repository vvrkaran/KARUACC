-- =====================================================================
-- Migration 034: Line master and Collections. Run AFTER 033. Safe to run more than once.
--
-- LINE MASTER (like the old LINE.DBF: code, name, description; no site, so it is shared by the whole workspace):
--   a way to group customers (a collection route / area). Later it may be used for other purposes.
--   Customers get line_id; the old free-text parties.line is turned into Line master rows and is kept filled
--   with the line's name (so older screens and the picker keep showing it).
--
-- COLLECTIONS (Work > Collections; admin / manager / agent):
--   one sheet per company per day, laid out like the cash book: each line = customer, loan, amount, how it came in
--   (Cash, or a bank book) and a narration. Dues are paid OLDEST FIRST (nothing is stored per due: the dues are
--   worked out from the total collected). A loan cannot collect more than its loan amount; it is CLOSED when the
--   collected total reaches the loan amount (and active again if a collection is removed).
--   Posting (source 'collection', one per company and day; the DAILY TOTAL, as the Collections head says):
--     Cash / each bank book   Dr   that day's receipts in it
--     Collections account     Cr   the day's total
--   A Common company: posted IN FULL in its own books and in each branch by the branch's share of each loan
--   (branch loan amount / loan amount, whole rupees, the last branch takes the rounding), like the loans (033).
-- A loan with collections cannot be deleted, cannot change its customer and cannot go below what was collected.
-- =====================================================================

-- ---------- Line master ----------
create table if not exists lines (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default ws_default() references workspaces(id),
  code         text,
  name         text not null,
  description  text,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
create unique index if not exists lines_ws_name_uq on lines (workspace_id, lower(trim(name)));
create unique index if not exists lines_ws_code_uq on lines (workspace_id, upper(trim(code))) where nullif(trim(code), '') is not null;
alter table lines enable row level security;
drop policy if exists lines_read on lines;
create policy lines_read on lines for select using (has_role(array['admin','manager','agent','viewer']));
drop policy if exists lines_ins on lines;
create policy lines_ins on lines for insert with check (has_role(array['admin','manager']));
drop policy if exists lines_upd on lines;
create policy lines_upd on lines for update using (has_role(array['admin','manager'])) with check (has_role(array['admin','manager']));
drop policy if exists lines_ws on lines;
create policy lines_ws on lines as restrictive for all using (workspace_id = (select current_ws())) with check (workspace_id = (select current_ws()));
grant select, insert, update on lines to authenticated;

create or replace function lines_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.name := trim(new.name);
  new.code := nullif(upper(trim(coalesce(new.code, ''))), '');
  if new.name = '' then raise exception 'Enter the line name'; end if;
  if tg_op = 'UPDATE' then
    if new.workspace_id is distinct from old.workspace_id then raise exception 'A record cannot be moved to another workspace' using errcode = '42501'; end if;
  end if;
  return new;
end $$;
drop trigger if exists lines_guard_trg on lines;
create trigger lines_guard_trg before insert or update on lines for each row execute function lines_guard();
-- a renamed line: its customers show the new name (after the update, so the customers' trigger reads the new name)
create or replace function lines_renamed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update parties set line = new.name where line_id = new.id;
  return null;
end $$;
drop trigger if exists lines_renamed_trg on lines;
create trigger lines_renamed_trg after update of name on lines for each row when (new.name is distinct from old.name) execute function lines_renamed();

alter table parties add column if not exists line_id uuid references lines(id);
create index if not exists parties_line_idx on parties (line_id);

-- the typed lines of existing customers become Line master rows (once; re-running finds them already there)
insert into lines (workspace_id, name)
select distinct on (c.workspace_id, lower(trim(p.line))) c.workspace_id, trim(p.line)
  from parties p join companies c on c.id = p.company_id
 where nullif(trim(coalesce(p.line, '')), '') is not null
   and not exists (select 1 from lines l where l.workspace_id = c.workspace_id and lower(trim(l.name)) = lower(trim(p.line)));
update parties p set line_id = l.id
  from companies c, lines l
 where c.id = p.company_id and l.workspace_id = c.workspace_id and lower(trim(l.name)) = lower(trim(p.line))
   and p.line_id is null and nullif(trim(coalesce(p.line, '')), '') is not null;

-- a customer's line: same workspace; parties.line keeps the line's name
create or replace function parties_line() returns trigger
language plpgsql security definer set search_path = public as $$
declare nm text; w uuid;
begin
  if new.line_id is null then new.line := null; return new; end if;
  select name, workspace_id into nm, w from lines where id = new.line_id;
  if w is distinct from ws_of_company(new.company_id) then raise exception 'That belongs to another workspace' using errcode = '42501'; end if;
  new.line := nm;
  return new;
end $$;
drop trigger if exists parties_line_trg on parties;
create trigger parties_line_trg before insert or update of line_id, line, company_id on parties for each row execute function parties_line();

-- ---------- Collections ----------
create table if not exists collections (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  coll_date  date not null,
  line_no    integer not null,
  loan_id    uuid not null references loans(id) on delete cascade,   -- the loan (never a branch child loan); delete_loan refuses while collections exist
  party_id   uuid not null references parties(id),
  amount     numeric(14,2) not null check (amount > 0),
  ledger_id  uuid not null references ledger_accounts(id),           -- the Cash head or a bank book
  narration  text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (company_id, coll_date, line_no)
);
create index if not exists collections_loan_idx on collections (loan_id);
create index if not exists collections_day_idx on collections (company_id, coll_date);
create table if not exists collection_days (
  company_id uuid not null references companies(id),
  coll_date  date not null,
  version    integer not null default 1,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (company_id, coll_date)
);
alter table collections enable row level security;
alter table collection_days enable row level security;
drop policy if exists coll_read on collections;
create policy coll_read on collections for select using (can_access_company(company_id));
drop policy if exists colld_read on collection_days;
create policy colld_read on collection_days for select using (can_access_company(company_id));
grant select on collections, collection_days to authenticated;     -- writes only through save_collections()

-- what a loan has collected (all days, or all days except one)
create or replace function loan_collected(p_loan uuid, p_except_date date default null) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0) from collections where loan_id = p_loan and (p_except_date is null or coll_date <> p_except_date)
$$;

-- ---------- one day's sheet, with the loans that can be collected ----------
-- loans: every ACTIVE loan of the company plus the loans already on this day's sheet;
-- paid = collected on OTHER days (the screen adds this day's lines itself)
create or replace function collection_context(p_company uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ver integer;
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select version into ver from collection_days where company_id = p_company and coll_date = p_date;
  return jsonb_build_object(
    'version', coalesce(ver, 0),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('loan_id', c.loan_id, 'party_id', c.party_id, 'amount', c.amount,
                         'ledger_id', c.ledger_id, 'narration', c.narration) order by c.line_no)
                       from collections c where c.company_id = p_company and c.coll_date = p_date), '[]'),
    'loans', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'loan_no', l.loan_no, 'party_id', l.party_id, 'loan_date', l.loan_date,
                         'loan_amount', l.loan_amount, 'status', l.status,
                         'paid', (select coalesce(sum(x.amount), 0) from collections x where x.loan_id = l.id and x.coll_date <> p_date)) order by l.loan_date, l.loan_no)
                       from loans l
                       where l.company_id = p_company and l.parent_id is null
                         and (l.status = 'ACTIVE' or exists (select 1 from collections c where c.loan_id = l.id and c.coll_date = p_date))), '[]'));
end $$;

-- ---------- save one day's sheet (all lines replaced; an empty list deletes the day) ----------
create or replace function save_collections(p_company uuid, p_date date, p_lines jsonb, p_version integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  co record; heads jsonb; l jsonb; i integer := 0; ln record; ver integer; lines jsonb; nar text; n integer;
  ch record; nch integer; k integer; part numeric; used numeric; affected uuid[];
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to enter collections' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  perform assert_company_feature(p_company, 'collection');
  select * into co from companies where id = p_company and active;
  if p_date is null then raise exception 'Enter the date'; end if;

  select version into ver from collection_days where company_id = p_company and coll_date = p_date for update;
  if coalesce(ver, 0) <> coalesce(p_version, 0) then raise exception 'These collections were changed by someone else. Open the day again and redo your change.'; end if;

  heads := get_heads(array['cash','collections']);
  select array_agg(distinct loan_id) into affected from collections where company_id = p_company and coll_date = p_date;

  -- ----- check every line -----
  create temp table if not exists _coll (n integer, loan uuid, party uuid, amount numeric, ledger uuid, nar text) on commit drop;
  truncate _coll;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    i := i + 1;
    select lo.*, p.name pname into ln from loans lo join parties p on p.id = lo.party_id
     where lo.id = (l->>'loan_id')::uuid and lo.company_id = p_company and lo.parent_id is null;
    if not found then raise exception 'Line %: choose the loan', i; end if;
    if (l->>'party_id') is not null and (l->>'party_id')::uuid <> ln.party_id then raise exception 'Line %: loan % is not this customer''s loan', i, ln.loan_no; end if;
    if coalesce((l->>'amount')::numeric, 0) <= 0 then raise exception 'Line %: enter the amount', i; end if;
    if (l->>'amount')::numeric <> trunc((l->>'amount')::numeric) then raise exception 'Line %: whole rupees only', i; end if;
    if ln.loan_date > p_date then raise exception 'Line %: loan % is dated %, after this day', i, ln.loan_no, to_char(ln.loan_date, 'DD/MM/YYYY'); end if;
    if (l->>'ledger_id')::uuid is distinct from (heads->>'cash')::uuid
       and not exists (select 1 from ledger_accounts where id = (l->>'ledger_id')::uuid and kind = 'Bank' and active) then
      raise exception 'Line %: choose Cash or a bank book', i;
    end if;
    insert into _coll values (i, ln.id, ln.party_id, (l->>'amount')::numeric, (l->>'ledger_id')::uuid, nullif(trim(coalesce(l->>'narration', '')), ''));
  end loop;
  if i > 500 then raise exception 'More than 500 lines in one day is not allowed'; end if;
  -- no loan may collect more than its loan amount
  for ln in select c.loan, sum(c.amount) today, lo.loan_no, lo.loan_amount, p.name pname
              from _coll c join loans lo on lo.id = c.loan join parties p on p.id = lo.party_id group by c.loan, lo.loan_no, lo.loan_amount, p.name loop
    if loan_collected(ln.loan, p_date) + ln.today > ln.loan_amount then
      raise exception 'Loan % (%): % collected in all, more than the loan amount % (balance before this day %)', ln.loan_no, ln.pname,
        loan_collected(ln.loan, p_date) + ln.today, ln.loan_amount, ln.loan_amount - loan_collected(ln.loan, p_date);
    end if;
  end loop;

  -- ----- write the day -----
  delete from collections where company_id = p_company and coll_date = p_date;
  insert into collections (company_id, coll_date, line_no, loan_id, party_id, amount, ledger_id, narration, created_by)
    select p_company, p_date, c.n, c.loan, c.party, c.amount, c.ledger, c.nar, auth.uid() from _coll c;
  select count(*) into n from _coll;
  if n = 0 then
    delete from collection_days where company_id = p_company and coll_date = p_date;
  elsif ver is null then
    insert into collection_days (company_id, coll_date, updated_by) values (p_company, p_date, auth.uid());
  else
    update collection_days set version = version + 1, updated_by = auth.uid(), updated_at = now() where company_id = p_company and coll_date = p_date;
  end if;

  -- loans closed / active again
  affected := coalesce(affected, '{}') || coalesce((select array_agg(distinct loan) from _coll), '{}');
  update loans lo set status = case when loan_collected(lo.id) >= lo.loan_amount then 'CLOSED' else 'ACTIVE' end
   where lo.id = any(affected);
  update loans c set status = h.status from loans h where c.parent_id = h.id and h.id = any(affected);

  -- ----- postings: the day's totals (Cash / bank Dr, Collections Cr), in the company and in each branch by its share -----
  create temp table if not exists _cpost (pco uuid, pledger uuid, pamount numeric) on commit drop;
  truncate _cpost;
  insert into _cpost select p_company, c.ledger, c.amount from _coll c;
  for l in select to_jsonb(c) from _coll c loop
    select count(*) into nch from loans where parent_id = (l->>'loan')::uuid;
    if nch = 0 then continue; end if;
    k := 0; used := 0;
    for ch in select c.company_id, c.loan_amount, h.loan_amount head_amount from loans c join loans h on h.id = c.parent_id
               where c.parent_id = (l->>'loan')::uuid order by c.loan_no loop
      k := k + 1;
      part := case when k = nch then (l->>'amount')::numeric - used else round((l->>'amount')::numeric * ch.loan_amount / ch.head_amount) end;
      used := used + part;
      insert into _cpost values (ch.company_id, (l->>'ledger')::uuid, part);
    end loop;
  end loop;
  nar := 'Collections ' || to_char(p_date, 'DD/MM/YYYY') || ' - ' || n || case when n = 1 then ' receipt' else ' receipts' end;
  select coalesce(jsonb_agg(x), '[]') into lines from (
    select jsonb_build_object('company_id', pco, 'ledger_id', pledger, 'amount', sum(pamount), 'narration', nar) x from _cpost group by pco, pledger
    union all
    select jsonb_build_object('company_id', pco, 'ledger_id', (heads->>'collections')::uuid, 'amount', -sum(pamount), 'narration', nar) from _cpost group by pco) q;
  perform repost_source(p_company, 'collection', p_company::text || '|' || p_date::text, p_date, lines);
  return collection_context(p_company, p_date);
end $$;

-- ---------- a loan with collections ----------
create or replace function loans_coll_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare paid numeric;
begin
  if new.parent_id is not null then return new; end if;
  paid := loan_collected(new.id);
  if paid = 0 then return new; end if;
  if new.party_id <> old.party_id then raise exception 'Loan % has collections, so its customer cannot be changed', new.loan_no; end if;
  if new.loan_amount < paid then raise exception 'Loan % has collected %, so the loan amount cannot be less than that', new.loan_no, paid; end if;
  if new.loan_date > (select min(coll_date) from collections where loan_id = new.id) then
    raise exception 'Loan % has collections from %, so the loan date cannot be after that', new.loan_no, to_char((select min(coll_date) from collections where loan_id = new.id), 'DD/MM/YYYY');
  end if;
  new.status := case when paid >= new.loan_amount then 'CLOSED' else 'ACTIVE' end;
  return new;
end $$;
drop trigger if exists loans_coll_guard_trg on loans;
create trigger loans_coll_guard_trg before update on loans for each row execute function loans_coll_guard();

create or replace function delete_loan(p_id uuid, p_version integer) returns void
language plpgsql security definer set search_path = public as $$
declare l record;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can delete loans' using errcode = '42501'; end if;
  select * into l from loans where id = p_id and parent_id is null for update;
  if not found or not can_access_company(l.company_id) then raise exception 'Loan not found'; end if;
  if l.version <> coalesce(p_version, 0) then raise exception 'This loan was changed by someone else. Open it again first.'; end if;
  if exists (select 1 from collections where loan_id = l.id) then
    raise exception 'Loan % has collections. Remove them in Collections first.', l.loan_no;
  end if;
  insert into loan_history (loan_id, loan_no, company_id, action, before, changed_by) values (l.id, l.loan_no, l.company_id, 'DELETE', loan_json(l.id), auth.uid());
  perform repost_source(l.company_id, 'loan', l.id::text, l.loan_date, '[]'::jsonb);
  delete from loans where id = l.id;
end $$;

revoke execute on function loan_collected(uuid, date) from public;   -- used inside the functions above only
grant execute on function collection_context(uuid, date) to authenticated;
grant execute on function save_collections(uuid, date, jsonb, integer) to authenticated;
grant execute on function delete_loan(uuid, integer) to authenticated;
