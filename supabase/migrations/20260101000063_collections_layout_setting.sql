-- App setting 'colllay' (Settings > Collections > Screen, owner: "make it different options in settings"): how the Collections
-- screen looks on a laptop: std / slim / compact / focus (default focus, web/display.js). A known key, so set_app_settings keeps it.
-- Safe to re-run.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay']
$$;
