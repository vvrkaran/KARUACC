-- Owner: "Any time I can change COA for a group". A group's chart line (Accounted in) and Should come in may now be changed
-- even when its accounts have entries (an account could already move to another group at any time). The accounts follow
-- (account_groups_after recalculates their nature); every report reads the group's line when it runs, so past periods
-- show under the new line too. Deactivating a group that still has active accounts stays refused.
create or replace function account_groups_rules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.active and not new.active
     and exists (select 1 from ledger_accounts where group_id = new.id and active) then
    raise exception 'Some accounts are in this group. Move or deactivate them first.';
  end if;
  return new;
end $$;
