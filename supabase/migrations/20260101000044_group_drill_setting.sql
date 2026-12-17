-- App setting 'grpdrill': in a ledger (Dashboard), may a line of a GROUP entry (a loan, journal, collection ... several
-- accounts tied together, shown as "Head + 3 more") be tapped to open the whole entry? "off" (default: no drill-down,
-- so an accidental tap does nothing) / "on". Per workspace. Only the list of known setting names changes.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill']
$$;
