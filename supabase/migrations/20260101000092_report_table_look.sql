-- 092: App settings `tblook` and `tbrow` (owner: "any table format designs to set in settings?"): the look of report
-- tables (web/grid.js and every Loan reports table): tblook lines (default) / stripes / boxes / clean, tbrow compact /
-- normal (default) / roomy (Settings > Screen & print > Report tables). Safe to re-run.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow']
$$;
