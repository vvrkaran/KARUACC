-- TAMIL NAME FOR ACCOUNTS (owner, 30/12/2026, on the Tanglish typing in the Customers' Tamil name: "Keep this in A/C Master
-- also"): a Tamil name for each account in A/C Master, like the customers' (parties.name_ta). ADDS ONE EMPTY COLUMN ONLY:
-- no existing row, column or setting is changed; every account starts with no Tamil name.
alter table ledger_accounts add column if not exists name_ta text;
notify pgrst, 'reload schema';
