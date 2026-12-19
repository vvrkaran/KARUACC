-- App setting 'screen' (Settings > Screen > Menu and top bar, owner: "apply this setting for all areas - reports / entries /
-- reconciliation etc (hiding menu / slim bar)"): on a laptop / tablet the side menu and the top bar are hidden on EVERY screen
-- ("full", default; ☰ shows them) or always shown ("std"). web/display.js, web/app.js. A known key, so set_app_settings keeps it.
-- Safe to re-run.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen']
$$;
