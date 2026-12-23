-- 103: App setting `tbbar` (owner: "make this line / symbols optional, the user knows how to navigate"): the bar above
-- each report grid, full (default) / slim (title and Find box) / off (Settings > Screen & print > Report tables > Grid bar;
-- web/display.js checks the values). Only the list of known keys changes. Safe to re-run.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop',
               'tbcolor', 'tbhead', 'tbcursor', 'tbtotal', 'tbbar']
$$;
