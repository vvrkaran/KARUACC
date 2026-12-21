-- Migration 082: the RECEIPT MODE comes from the old DOS files (owner: "this mode should be imported from old DOS").
-- The old LRECP.PMODE is the row number in the old PMODE.DBF list (in the owner's folders 1 RTGS, 2 a bank account, 3 CASH);
-- the import screen (web/importloans.js) gives each old mode an app Mode (Cash / RTGS / Cheque / GPay) and a Paid in, and
-- import_loans_collections (as in migration 049) now saves pay_mode (migration 081) with each imported collection. Safe to re-run.

-- ---------- 3. collections of one company (a batch, in date order; line numbers follow on after a day's existing lines) ----------
-- rows: [{loan_id, date, amount, ledger_id, pay_mode, narration}] (pay_mode: migration 082; missing = CASH)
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
    if upper(coalesce(nullif(x->>'pay_mode', ''), 'CASH')) not in ('CASH', 'RTGS', 'CHEQUE', 'GPAY') then
      raise exception 'Collection on %: the mode must be Cash, RTGS, Cheque or GPay', x->>'date'; end if;
    select coalesce(max(line_no), 0) + 1 into ln_no from collections where company_id = c.id and coll_date = (x->>'date')::date;
    insert into collections (company_id, coll_date, line_no, loan_id, party_id, amount, ledger_id, pay_mode, narration, imported, created_by)
      values (c.id, (x->>'date')::date, ln_no, ln.id, ln.party_id, (x->>'amount')::numeric, (x->>'ledger_id')::uuid, upper(coalesce(nullif(x->>'pay_mode', ''), 'CASH')),
              nullif(trim(coalesce(x->>'narration', '')), ''), true, auth.uid());
    insert into collection_days (company_id, coll_date, version, imported) values (c.id, (x->>'date')::date, 1, true)
      on conflict (company_id, coll_date) do nothing;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function import_loans_collections(uuid, jsonb) from public;
grant execute on function import_loans_collections(uuid, jsonb) to authenticated;
