-- Migration 076: Collections may go OVER a loan's balance (owner: "we should allow this some times due to
-- reconciliation; later we can fix; however the collection should be entered"). save_collections is the same as in
-- migration 034 without the check "no loan may collect more than its loan amount". Such a loan is CLOSED (collected >=
-- loan amount) and shows a minus balance in the reports. Safe to run more than once.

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
  -- (owner, migration 076: a loan MAY collect more than its balance, e.g. while the books are being reconciled;
  --  the screen warns, the loan shows a minus balance and is CLOSED; fix it later)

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

-- the loan guard (migration 034) refused ANY update of a loan whose collections are above its loan amount, so the
-- status change after such a day failed ("the loan amount cannot be less than that"). Now it refuses only LOWERING
-- the loan amount below what was collected; the rest is unchanged.
create or replace function loans_coll_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare paid numeric;
begin
  if new.parent_id is not null then return new; end if;
  paid := loan_collected(new.id);
  if paid = 0 then return new; end if;
  if new.party_id <> old.party_id then raise exception 'Loan % has collections, so its customer cannot be changed', new.loan_no; end if;
  if new.loan_amount < old.loan_amount and new.loan_amount < paid then
    raise exception 'Loan % has collected %, so the loan amount cannot be less than that', new.loan_no, paid;
  end if;
  if new.loan_date > (select min(coll_date) from collections where loan_id = new.id) then
    raise exception 'Loan % has collections from %, so the loan date cannot be after that', new.loan_no, to_char((select min(coll_date) from collections where loan_id = new.id), 'DD/MM/YYYY');
  end if;
  new.status := case when paid >= new.loan_amount then 'CLOSED' else 'ACTIVE' end;
  return new;
end $$;
