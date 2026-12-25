-- TRIAL BALANCE ORDER (owner: "overall groups order to show in the Trial Balance: how to arrange?"): one list of all the
-- account groups, across the chart lines, used only by the Trial Balance (tb_order; empty = after the ordered ones, in
-- chart order). Set in Settings > Chart of accounts > Trial Balance order. The Balance Sheet / P&L keep their chart lines.
alter table account_groups add column if not exists tb_order integer;

-- number the given groups 1, 2, 3 ... (p_ids empty = clear the order: back to chart order); admin / manager, this workspace
create or replace function set_group_tb_order(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can change the Trial Balance order' using errcode = '42501'; end if;
  update account_groups set tb_order = null where workspace_id = current_ws();
  update account_groups g set tb_order = x.i
    from unnest(coalesce(p_ids, '{}')) with ordinality as x(id, i)
   where g.id = x.id and g.workspace_id = current_ws();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function set_group_tb_order(uuid[]) from public;
grant execute on function set_group_tb_order(uuid[]) to authenticated;
notify pgrst, 'reload schema';
