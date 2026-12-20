-- App setting 'collod' (owner: "in Collection lines, overdue red: make it optional in workspace setting"):
-- Settings > Screen > "Overdue in Collections": red = Show (default) / hide (only the due; the overdue stays in the dues list and Loan reports).
-- web/display.js, web/collections.js. A known key, so set_app_settings keeps it. Safe to re-run.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod']
$$;
