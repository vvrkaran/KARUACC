-- MODE: ONLY "Bank" AND "Col Ac" (owner: "In the mode, default is Bank. Remove all other options. I need only Bank, Col Ac";
-- "Col Ac" = the Cash mode renamed; "old RTGS / GPay -> Bank").
-- 1. The words: CASH is now called "Col Ac" (the code stays CASH, CHEQUE stays "Bank"). The screens offer only these two.
-- 2. Every collection (and phone receipt) with mode RTGS or GPay becomes Bank (CHEQUE), once. The Mode is a label for the
--    totals only: no posting and no account changes. Imported collections are locked against changes (migration 057), so
--    the lock is switched off for this one update (app.coll_edit, local to this transaction), as migration 109 did.
--    Re-run safe: a second run finds nothing to change.

create or replace function act_pm(p text) returns text language sql immutable as $$
  select case p when 'CASH' then 'Col Ac' when 'RTGS' then 'RTGS' when 'CHEQUE' then 'Bank' when 'GPAY' then 'GPay' else p end
$$;

do $$
begin
  perform set_config('app.coll_edit', 'on', true);
  update collections set pay_mode = 'CHEQUE' where pay_mode in ('RTGS', 'GPAY');
  perform set_config('app.coll_edit', '', true);
  update agent_collections set pay_mode = 'CHEQUE' where pay_mode in ('RTGS', 'GPAY');
end $$;
