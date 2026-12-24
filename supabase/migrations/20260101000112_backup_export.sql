-- BACKUP AS A DOWNLOADABLE FILE (owner: "can we have a setting to take a backup as a downloadable file?"; chose "Build backup
-- button"): Settings > Backup downloads every table of the CURRENT workspace as one file. The app has no master key, so these
-- two functions read for it, for an ADMINISTRATOR only (security definer, has_role admin), and only that workspace's rows:
--   backup_tables()                       the tables in the backup, with their row counts (the screen's list and check)
--   backup_rows(p_table, p_offset, p_limit)  one page of a table's rows (jsonb array), in a fixed order (the primary key)
-- Pages keep each call short (no time-out on a big company). Passwords are not in any public table (they live in Supabase
-- Auth), so they are never in the file. Platform tables (owners, platform settings) are not included.
-- Each backup is written to the Activity log ("Backup downloaded").

create or replace function backup_scope(p_table text) returns text
  language sql immutable set search_path = public as $$
  -- the WHERE of each table, for the workspace in $1 (null = the table is not in the backup)
  select case
    when p_table = 'workspaces' then 'id = $1'
    when p_table in ('account_groups', 'account_heads', 'activity_log', 'agent_collections', 'app_users', 'bank_book_groups',
                     'bank_formats', 'bank_rules', 'companies', 'ledger_accounts', 'lines', 'narration_pins',
                     'statement_analyses', 'tamil_words', 'workspace_access_log', 'workspace_members') then 'workspace_id = $1'
    when p_table in ('bank_import_lines', 'collection_days', 'collections', 'financial_years', 'journals', 'loan_history',
                     'loans', 'parties', 'period_locks', 'postings', 'standing_entries', 'user_companies', 'vouchers')
      then 'company_id in (select id from companies where workspace_id = $1)'
    when p_table in ('loan_dues', 'loan_npa_log', 'loan_npa_marks', 'loan_payouts')
      then 'loan_id in (select l.id from loans l join companies c on c.id = l.company_id where c.workspace_id = $1)'
    when p_table = 'standing_marks'
      then 'standing_id in (select e.id from standing_entries e join companies c on c.id = e.company_id where c.workspace_id = $1)'
    when p_table = 'journal_lines'
      then 'journal_id in (select j.id from journals j join companies c on c.id = j.company_id where c.workspace_id = $1)'
    when p_table in ('voucher_lines', 'voucher_link_stash')
      then 'voucher_id in (select v.id from vouchers v join companies c on c.id = v.company_id where c.workspace_id = $1)'
    when p_table = 'chart_lines' then 'true'   -- the fixed chart (the same for everyone), kept for a complete picture
  end
$$;

create or replace function backup_tables() returns table(tbl text, n bigint)
  language plpgsql volatile security definer set search_path = public as $$
declare ws uuid := current_ws(); t text; w text;
begin
  if not has_role(array['admin']) or ws is null then raise exception 'Only an administrator can take a backup.'; end if;
  -- the Activity log line first, so the counts below include it
  insert into activity_log (workspace_id, user_id, kind, area, title)
  values (ws, auth.uid(), 'add', 'Backup', 'Backup downloaded');
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by c.relname loop
    w := backup_scope(t);
    if w is null then continue; end if;
    tbl := t; execute format('select count(*) from %I where %s', t, w) using ws into n; return next;
  end loop;
end $$;

create or replace function backup_rows(p_table text, p_offset int, p_limit int) returns jsonb
  language plpgsql stable security definer set search_path = public as $$
declare ws uuid := current_ws(); w text := backup_scope(p_table); ord text; r jsonb;
begin
  if not has_role(array['admin']) or ws is null then raise exception 'Only an administrator can take a backup.'; end if;
  if w is null or to_regclass('public.' || quote_ident(p_table)) is null then raise exception 'Not in the backup: %', p_table; end if;
  -- a fixed order: the primary key, else the whole row
  select string_agg(quote_ident(a.attname), ', ' order by array_position(i.indkey, a.attnum)) into ord
    from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
   where i.indrelid = ('public.' || quote_ident(p_table))::regclass and i.indisprimary;
  execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from (select * from %I t where %s order by %s offset %s limit %s) x',
                 p_table, w, coalesce(ord, 't::text'), greatest(p_offset, 0), least(greatest(p_limit, 1), 5000))
    using ws into r;
  return r;
end $$;

revoke all on function backup_scope(text) from public;
revoke all on function backup_tables() from public, anon;
revoke all on function backup_rows(text, int, int) from public, anon;
grant execute on function backup_tables() to authenticated;
grant execute on function backup_rows(text, int, int) to authenticated;

notify pgrst, 'reload schema';
