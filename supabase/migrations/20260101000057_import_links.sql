-- FULL IMPORT and the OLD LEDGER LINK (owner: "A/C and Loan Collections are linked based on Vtype, so any change in save should
-- clear existing accounting and post new"; "Except company, delete all data and import afresh with proper links. Once live any
-- loan / collection within the financial year can be edited without any hassle").
--
-- * voucher_lines.old_link: the old LEDGER.DBF link of an imported Cash / Bank book line:
--     'L:<TRNO>'       VTYPE 1 = a loan's lines (TRNO = the old loan number: the Common loan or a branch share loan)
--     'C:<yyyy-mm-dd>' VTYPE 3 = the collection day total of a site (TRNO = ddmmyy)
--   Other VTYPEs carry no link. The link survives a Cash / Bank book save of that day (save_voucher deletes and inserts the
--   lines again: a stash keeps the link of a line that comes back with the same account, side and amount).
-- * Saving an imported loan dated in the current financial year (save_loan_edit) first removes its old lines (its own number
--   and its branch share loans' numbers) in the loan company and its branches, then posts the loan in full as always.
-- * An imported collection day dated in the current financial year may now be changed (save_collections_day): its old
--   'C:' lines in the company and its branches are removed, then the day is saved and posted like any other day.
-- * import_full_start: the Import screen's ONE import (accounts, then loans and collections) first clears ALL data of the
--   workspace except the companies (and users / settings): customers, lines, loans, collections, standing entries too.
-- Safe to re-run.

alter table voucher_lines add column if not exists old_link text;
create index if not exists voucher_lines_old_link_idx on voucher_lines (old_link) where old_link is not null;

-- ---------- keep the link while save_voucher rewrites a day ----------
create table if not exists voucher_link_stash (
  tx bigint not null, voucher_id uuid not null, ledger_id uuid not null, direction text not null, amount numeric not null, old_link text not null
);
create index if not exists voucher_link_stash_idx on voucher_link_stash (tx, voucher_id);
alter table voucher_link_stash enable row level security;      -- no policies: only the triggers below (security definer) use it
revoke all on voucher_link_stash from public, anon, authenticated;

create or replace function voucher_lines_link_out() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into voucher_link_stash values (txid_current(), old.voucher_id, old.ledger_id, old.direction, old.amount, old.old_link);
  return old;
end $$;
drop trigger if exists voucher_lines_link_out_trg on voucher_lines;
create trigger voucher_lines_link_out_trg after delete on voucher_lines for each row when (old.old_link is not null)
  execute function voucher_lines_link_out();

create or replace function voucher_lines_link_in() returns trigger
language plpgsql security definer set search_path = public as $$
declare t bigint := txid_current(); k text;
begin
  if exists (select 1 from voucher_link_stash where tx <> t) then delete from voucher_link_stash where tx <> t; end if;
  if new.old_link is null then
    delete from voucher_link_stash s where s.ctid = (select x.ctid from voucher_link_stash x
       where x.tx = t and x.voucher_id = new.voucher_id and x.ledger_id = new.ledger_id and x.direction = new.direction and x.amount = new.amount limit 1)
      returning s.old_link into k;
    new.old_link := k;
  end if;
  return new;
end $$;
drop trigger if exists voucher_lines_link_in_trg on voucher_lines;
create trigger voucher_lines_link_in_trg before insert on voucher_lines for each row execute function voucher_lines_link_in();

-- ---------- the accounts import keeps the link (each line may carry old_link) ----------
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
    -- save_voucher numbers the lines 1..n in the order sent
    update voucher_lines vl set old_link = nullif(v->'lines'->(vl.line_no - 1)->>'old_link', '')
      from vouchers vo
     where vo.id = vl.voucher_id and vo.company_id = p_company and vo.vdate = (v->>'date')::date and vo.header_ledger_id = (v->>'header')::uuid
       and nullif(v->'lines'->(vl.line_no - 1)->>'old_link', '') is not null;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- remove the old lines of some links in a loan company and its branches, and post those days again ----------
create or replace function drop_import_links(p_work uuid, p_links text[]) returns integer
language plpgsql security definer set search_path = public as $$
declare vo record; pl jsonb; n integer := 0; left_n integer;
begin
  if p_links is null or cardinality(p_links) = 0 then return 0; end if;
  for vo in select distinct v.id, v.company_id, v.vdate, v.header_ledger_id
              from vouchers v join voucher_lines l on l.voucher_id = v.id
             where l.old_link = any(p_links)
               and (v.company_id = p_work or v.company_id in (select id from companies where parent_id = p_work)) loop
    delete from voucher_lines where voucher_id = vo.id and old_link = any(p_links);
    get diagnostics left_n = row_count; n := n + left_n;
    delete from voucher_link_stash where tx = txid_current() and voucher_id = vo.id and old_link = any(p_links);
    select count(*) into left_n from voucher_lines where voucher_id = vo.id;
    if left_n = 0 then
      perform repost_source(p_work, 'voucher', vo.id::text, vo.vdate, '[]'::jsonb);
      delete from vouchers where id = vo.id;
    else
      select coalesce(jsonb_agg(q.x order by q.k), '[]') into pl from (
        select l.line_no * 2 k, jsonb_build_object('company_id', vo.company_id, 'ledger_id', vo.header_ledger_id,
                 'amount', case when l.direction = 'IN' then l.amount else -l.amount end, 'narration', l.narration) x
          from voucher_lines l where l.voucher_id = vo.id
        union all
        select l.line_no * 2 + 1, jsonb_build_object('company_id', vo.company_id, 'ledger_id', l.ledger_id,
                 'amount', case when l.direction = 'IN' then -l.amount else l.amount end, 'narration', l.narration)
          from voucher_lines l where l.voucher_id = vo.id) q;
      perform repost_source(p_work, 'voucher', vo.id::text, vo.vdate, pl);
      update vouchers set version = version + 1, updated_by = auth.uid(), updated_at = now() where id = vo.id;
    end if;
  end loop;
  return n;
end $$;
revoke all on function drop_import_links(uuid, text[]) from public;
revoke all on function drop_import_links(uuid, text[]) from authenticated;

-- ---------- an imported loan saved in the current year: its old lines go, the loan posts in full ----------
create or replace function save_loan_edit(p_company uuid, p_id uuid, p_loan jsonb, p_version integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st date; imp boolean; r jsonb; nopost boolean; links text[]; dropped integer := 0;
begin
  if p_id is null then return save_loan(p_company, null, p_loan, p_version); end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select imported into imp from loans where id = p_id and company_id = p_company and parent_id is null;
  if not found then raise exception 'Loan not found'; end if;
  st := loan_current_year_start(p_company);
  nopost := st is not null and (p_loan->>'loan_date')::date < st;
  if nopost then perform set_config('app.loan_nopost', 'on', true); end if;
  if imp then perform set_config('app.loan_import', 'on', true); end if;   -- lets an imported loan (and its branch share loans) change
  if imp and not nopost then
    if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to post entries' using errcode = '42501'; end if;
    select array_agg('L:' || old_no) into links from loans where (id = p_id or parent_id = p_id) and old_no is not null;
    dropped := drop_import_links(p_company, links);
  end if;
  r := save_loan(p_company, p_id, p_loan, p_version);
  perform set_config('app.loan_nopost', '', true);
  perform set_config('app.loan_import', '', true);
  return r || jsonb_build_object('posted', not nopost, 'old_lines_removed', dropped);
end $$;
grant execute on function save_loan_edit(uuid, uuid, jsonb, integer) to authenticated;

-- ---------- imported collection days: changeable in the current financial year ----------
create or replace function collections_import_lock() returns trigger
language plpgsql as $$
begin
  -- pg_trigger_depth() > 1: removed together with its loan (a cascade), which delete_loan / the imports decide
  if old.imported and pg_trigger_depth() = 1 and coalesce(current_setting('app.loan_import', true), '') <> 'on'
     and coalesce(current_setting('app.coll_edit', true), '') <> 'on' then
    raise exception 'The collections of % came from the old DOS program and cannot be changed here (only days in the current financial year can).', to_char(old.coll_date, 'DD/MM/YYYY');
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create or replace function save_collections_day(p_company uuid, p_date date, p_lines jsonb, p_version integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare imp boolean; st date; r jsonb;
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select exists (select 1 from collections where company_id = p_company and coll_date = p_date and imported)
      or exists (select 1 from collection_days where company_id = p_company and coll_date = p_date and imported) into imp;
  if not imp then return save_collections(p_company, p_date, p_lines, p_version); end if;
  st := loan_current_year_start(p_company);
  if st is not null and p_date < st then
    raise exception 'The collections of % came from the old DOS program and are before the current financial year: they cannot be changed.', to_char(p_date, 'DD/MM/YYYY');
  end if;
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to post entries' using errcode = '42501'; end if;
  perform drop_import_links(p_company, array['C:' || to_char(p_date, 'YYYY-MM-DD')]);
  perform set_config('app.coll_edit', 'on', true);
  r := save_collections(p_company, p_date, p_lines, p_version);
  perform set_config('app.coll_edit', '', true);
  update collection_days set imported = false where company_id = p_company and coll_date = p_date and imported;
  return r;
end $$;
revoke all on function save_collections_day(uuid, date, jsonb, integer) from public;
grant execute on function save_collections_day(uuid, date, jsonb, integer) to authenticated;

-- ---------- the full import: clear every row of the workspace except companies, then the accounts import ----------
create or replace function import_full_start(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w uuid := current_ws();
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  if p->>'confirm' is distinct from 'CLEAR ALL' then raise exception 'Type CLEAR ALL to confirm that all data may be removed'; end if;
  perform set_config('app.loan_import', 'on', true);
  delete from collections where company_id in (select id from companies where workspace_id = w);
  delete from collection_days where company_id in (select id from companies where workspace_id = w);
  delete from postings where company_id in (select id from companies where workspace_id = w);
  delete from loan_payouts where loan_id in (select id from loans where company_id in (select id from companies where workspace_id = w));
  delete from loan_dues where loan_id in (select id from loans where company_id in (select id from companies where workspace_id = w));
  delete from loan_history where company_id in (select id from companies where workspace_id = w);
  delete from loans where parent_id is not null and company_id in (select id from companies where workspace_id = w);
  delete from loans where company_id in (select id from companies where workspace_id = w);
  delete from standing_entries where company_id in (select id from companies where workspace_id = w);
  delete from parties where company_id in (select id from companies where workspace_id = w);
  delete from lines where workspace_id = w;
  return import_accounts_start(p);
end $$;
revoke all on function import_full_start(jsonb) from public;
grant execute on function import_full_start(jsonb) to authenticated;
