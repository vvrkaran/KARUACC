-- RELOAN: A COLLECTION MODE THAT IS A FLAG (owner, 30/12/2026: "Add a reason in collection like "ReLoan" - It is a flag to
-- show in Loan Health (collections). It is not real repayment/collection - it is re loan taken without paying in full -
-- second loan payout will be less. (No need account related things for this scenario)" -> "Mode").
-- 1. collections.pay_mode may also be RELOAN (the check gets one more word). The Mode stays a LABEL: a ReLoan line saves
--    and posts exactly as any other collection line (no account change).
-- 2. save_collections accepts RELOAN: its live text is patched in place (only the list of allowed modes changes).
-- 3. act_pm: the word "ReLoan" in the activity log.
-- EXISTING DATA: nothing is changed (no row is updated; every existing mode stays valid). Re-run safe.

alter table collections drop constraint if exists collections_pay_mode_chk;
alter table collections add constraint collections_pay_mode_chk check (pay_mode in ('CASH', 'RTGS', 'CHEQUE', 'GPAY', 'RELOAN'));

create or replace function act_pm(p text) returns text language sql immutable as $$
  select case p when 'CASH' then 'Col Ac' when 'RTGS' then 'RTGS' when 'CHEQUE' then 'Bank' when 'GPAY' then 'GPay' when 'RELOAN' then 'ReLoan' else p end
$$;

do $$
declare d text;
begin
  d := pg_get_functiondef('save_collections(uuid,date,jsonb,integer)'::regprocedure);
  if position('''RELOAN''' in d) = 0 then
    d := replace(d, '(''CASH'', ''RTGS'', ''CHEQUE'', ''GPAY'')', '(''CASH'', ''RTGS'', ''CHEQUE'', ''GPAY'', ''RELOAN'')');
    if position('''RELOAN''' in d) = 0 then raise exception 'save_collections: the list of modes was not found'; end if;
    execute d;
  end if;
end $$;
notify pgrst, 'reload schema';
