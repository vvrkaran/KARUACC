-- 094: App settings `railstyle` and `raillbl` (owner chose the SIDE RAIL menu: "I'll go with option C (different color /
-- style options to set in settings)"): the look of the menu rail on laptop / tablet, railstyle dark (default) / light /
-- soft / black, raillbl labels (default: icon and name) / icons (icons only, the name as a tip)
-- (Settings > Screen & print > Menu). Safe to re-run.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl']
$$;
