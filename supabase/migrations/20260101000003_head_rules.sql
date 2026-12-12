-- =====================================================================
-- Migration 003: account-head rules (the old stdac.fmt "standard A/Cs")
-- Run AFTER 002. Safe to run more than once.
--
-- How the old program used the 8 heads (from the Clipper source):
--   Loan entry save  : Loan account (loan amount), Interest account, Document charges,
--                      each against the Cash account.
--   Collection save  : Collections account against the Cash account (date total).
--   Vouchers / Cash book: Cash account.
--   Mediator commission, Pending loans A/c, Loan write-off: stored, but no posting uses them today.
-- =====================================================================

-- 1. Which heads does each kind of save need?
create or replace function required_heads(p_purpose text) returns text[]
language sql immutable as $$
  select case p_purpose
    when 'voucher'    then array['cash']
    when 'loan'       then array['cash','loan','interest','documents']
    when 'collection' then array['cash','collections']
    else array[]::text[] end
$$;

-- 2. Fetch the ledger account for each head, or stop with a clear message.
--    Future Loan / Collection / Voucher save functions call this first.
--    Returns e.g. {"cash":"<ledger id>","loan":"<ledger id>",...}
create or replace function get_heads(p_company uuid, p_keys text[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare k text; out jsonb := '{}'; lid uuid; missing text[] := '{}'; cname text;
begin
  for k in select unnest(p_keys) loop
    select ledger_id into lid from company_heads where company_id = p_company and head_key = k;
    if lid is null then
      missing := missing || (case k
        when 'cash' then 'Cash account'
        when 'loan' then 'Loan account'
        when 'interest' then 'Interest account'
        when 'documents' then 'Document charges'
        when 'collections' then 'Collections account'
        when 'mediator_commission' then 'Mediator commission'
        when 'pending_loans' then 'Pending loans A/c'
        when 'loan_writeoff' then 'Loan write-off'
        else k end);
    else
      out := out || jsonb_build_object(k, lid);
    end if;
  end loop;
  if array_length(missing,1) > 0 then
    select name into cname from companies where id = p_company;
    raise exception 'Account heads not set for %: %. Set them in Account heads first.', cname, array_to_string(missing, ', ');
  end if;
  return out;
end $$;
grant execute on function required_heads(text) to authenticated;
grant execute on function get_heads(uuid,text[]) to authenticated;

-- 3. A head must point to an active ledger account of the same company
create or replace function company_heads_validate() returns trigger
language plpgsql as $$
declare lc uuid; la boolean; t text;
begin
  select company_id, active into lc, la from ledger_accounts where id = new.ledger_id;
  if lc is distinct from new.company_id then
    raise exception 'The account must belong to the same company';
  end if;
  if not la then raise exception 'The account is inactive'; end if;
  select company_type into t from companies where id = new.company_id;
  if t = 'BRANCH' and new.head_key <> 'cash' then
    raise exception 'A branch company only needs the Cash account head';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- 4. A "standard" account cannot be made inactive while it is used as a head
--    (same rule as the old "This is standard A/C. Cant Delete")
create or replace function ledger_protect_heads() returns trigger
language plpgsql as $$
declare hk text;
begin
  if old.active and not new.active then
    select head_key into hk from company_heads where ledger_id = old.id limit 1;
    if hk is not null then
      raise exception 'This account is used as a standard head (%). Choose another account for that head first.',
        case hk when 'cash' then 'Cash account' when 'loan' then 'Loan account' when 'interest' then 'Interest account'
                when 'documents' then 'Document charges' when 'collections' then 'Collections account'
                when 'mediator_commission' then 'Mediator commission' when 'pending_loans' then 'Pending loans A/c'
                else 'Loan write-off' end;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ledger_protect_heads_trg on ledger_accounts;
create trigger ledger_protect_heads_trg before update on ledger_accounts
  for each row execute function ledger_protect_heads();
