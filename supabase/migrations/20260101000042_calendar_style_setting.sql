-- App setting 'calstyle': the Dashboard calendar's look (boxes / clean / badges / shaded / ledger), per workspace.
-- Only the list of known setting names changes (set_app_settings and owner_set_app_settings read it).
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle']
$$;
