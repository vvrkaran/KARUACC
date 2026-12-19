-- Owner: "anywhere imported or view only - not editable - remove. It should be editable as long as it follows the rules."
-- and: "I deleted a loan with post dated collection details. It allowed without even any alert".
-- 1. delete_loan: a loan imported from the old DOS program can be deleted like any loan (the same rules: admin / manager,
--    no collections, the financial year must allow it). Its old Cash / Bank book lines ('L:<old no>' of the loan and of
--    its branch share loans, in the loan company and its branches) go with it, as when it is changed (save_loan_edit).
--    The "has collections" refusal now says how many, how much and the last date (post-dated ones included), no number.
-- 2. save_collections_day: an imported collection day BEFORE the current financial year can be changed too, like a day of
--    the current year (its old 'C:<date>' book lines go and the day posts afresh); the financial year status and the
--    period lock still decide (repost_source checks them), as for any day.
-- Safe to re-run (create or replace only).

create or replace function delete_loan(p_id uuid, p_version integer) returns void
language plpgsql security definer set search_path = public as $$
declare l record; n integer; amt numeric; last date; links text[];
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can delete loans' using errcode = '42501'; end if;
  select * into l from loans where id = p_id and parent_id is null for update;
  if not found or not can_access_company(l.company_id) then raise exception 'Loan not found'; end if;
  if l.version <> coalesce(p_version, 0) then raise exception 'This loan was changed by someone else. Open it again first.'; end if;
  select count(*), coalesce(sum(amount), 0), max(coll_date) into n, amt, last from collections where loan_id = l.id;
  if n > 0 then
    raise exception '%', format('This loan has %s collection(s) of %s in all, the last on %s%s. Remove them in Collections first.',
      n, to_char(amt, 'FM99999999990'), to_char(last, 'DD/MM/YYYY'), case when last > current_date then ' (post-dated)' else '' end);
  end if;
  insert into loan_history (loan_id, loan_no, company_id, action, before, changed_by) values (l.id, l.loan_no, l.company_id, 'DELETE', loan_json(l.id), auth.uid());
  if l.imported then
    select array_agg('L:' || old_no) into links from loans where (id = l.id or parent_id = l.id) and old_no is not null;
    perform drop_import_links(l.company_id, links);
  end if;
  perform repost_source(l.company_id, 'loan', l.id::text, l.loan_date, '[]'::jsonb);
  perform set_config('app.loan_import', 'on', true);     -- the import locks step aside for this delete only
  delete from loans where id = l.id;
  perform set_config('app.loan_import', '', true);
end $$;
grant execute on function delete_loan(uuid, integer) to authenticated;

create or replace function save_collections_day(p_company uuid, p_date date, p_lines jsonb, p_version integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare imp boolean; r jsonb;
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select exists (select 1 from collections where company_id = p_company and coll_date = p_date and imported)
      or exists (select 1 from collection_days where company_id = p_company and coll_date = p_date and imported) into imp;
  if not imp then return save_collections(p_company, p_date, p_lines, p_version); end if;
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to post entries' using errcode = '42501'; end if;
  perform drop_import_links(p_company, array['C:' || to_char(p_date, 'YYYY-MM-DD')]);
  perform set_config('app.coll_edit', 'on', true);
  r := save_collections(p_company, p_date, p_lines, p_version);
  perform set_config('app.coll_edit', '', true);
  update collection_days set imported = false where company_id = p_company and coll_date = p_date and imported;
  return r;
end $$;
grant execute on function save_collections_day(uuid, date, jsonb, integer) to authenticated;
