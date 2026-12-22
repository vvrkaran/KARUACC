-- ONE-TIME FIX (owner: "I need one time fix - mode is Cheque, not Cash, for the existing collections"):
-- in every workspace whose Collections "Paid in" is Always Cash (App setting collpay, missing = cash), IMPORTED collection
-- lines that were saved into a bank book (the import had matched an old receipt mode to a bank book named like it) now
-- point to the workspace's Cash head. Their Mode stays (RTGS / Cheque / GPay); a line in a bank book marked CASH becomes
-- CHEQUE (the owner: the mode is Cheque, not Cash).
-- Imported days post nothing of their own (the old books hold those receipts), so no posting changes.
-- Days typed in the app are not touched here: they are stored as Cash when the day is next saved (collections.js).
-- Safe to re-run: a second run finds nothing to change.
do $$
declare n integer;
begin
  perform set_config('app.coll_edit', 'on', true);   -- lets collections_import_lock through for this fix
  update collections c
     set ledger_id = h.ledger_id,
         pay_mode  = case when upper(coalesce(c.pay_mode, 'CASH')) = 'CASH' then 'CHEQUE' else c.pay_mode end
    from companies co
    join workspaces w on w.id = co.workspace_id
    join account_heads h on h.workspace_id = co.workspace_id and h.head_key = 'cash'
   where co.id = c.company_id
     and c.imported
     and coalesce(w.app_settings->>'collpay', 'cash') <> 'multi'
     and c.ledger_id is distinct from h.ledger_id;
  get diagnostics n = row_count;
  perform set_config('app.coll_edit', '', true);
  raise notice 'Imported collection lines moved to Cash: %', n;
end $$;
