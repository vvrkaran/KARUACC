-- 097: App setting `focustop` (owner: "the slim top bar make it a little bit big (give setting) - focused mode"): the size of
-- the top bar while the menu is hidden (focus), s Small / m Medium (default) / l Large (Settings > Screen & print > Screen >
-- "Top bar in focus"). Safe to re-run.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop']
$$;
