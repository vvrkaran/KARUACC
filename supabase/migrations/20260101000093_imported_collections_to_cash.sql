-- ONE-TIME FIX FOR IMPORTED COLLECTIONS (owner: "In the import -> account postings always cash. In Old DOS if its mode
-- cash -> collection mode flag = Cash; if its mode Bank -> collection mode flag = Cheque"; the import, importloans.js,
-- now does exactly this). The collections imported earlier are brought in line, in every workspace:
--   Paid in: every imported line points to the workspace's Cash head (the import had put bank-mode receipts into a bank
--            book, e.g. one named RTGS);
--   Mode:    a line that came from a bank mode becomes CHEQUE: it was in a bank book, or its mode is RTGS / GPay (a cash
--            mode was always imported as CASH into Cash, so those stay CASH).
-- Imported days post nothing of their own (the old books hold those receipts), so no posting changes.
-- Days typed in the app are not touched. Safe to re-run: a second run finds nothing to change.
do $$
declare n integer;
begin
  perform set_config('app.coll_edit', 'on', true);   -- lets collections_import_lock through for this fix
  update collections c
     set pay_mode  = case when c.ledger_id is distinct from h.ledger_id or upper(coalesce(c.pay_mode, 'CASH')) in ('RTGS', 'GPAY')
                          then 'CHEQUE' else c.pay_mode end,
         ledger_id = h.ledger_id
    from companies co
    join account_heads h on h.workspace_id = co.workspace_id and h.head_key = 'cash'
   where co.id = c.company_id
     and c.imported
     and (c.ledger_id is distinct from h.ledger_id or upper(coalesce(c.pay_mode, 'CASH')) in ('RTGS', 'GPAY'));
  get diagnostics n = row_count;
  perform set_config('app.coll_edit', '', true);
  raise notice 'Imported collection lines fixed: %', n;
end $$;
