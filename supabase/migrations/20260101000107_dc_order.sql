-- 107: App setting `dcorder` (owner: "a setting: in Ledger / Trial Balance / Common trial balance பற்று / வரவு or வரவு / பற்று"):
-- the order of the two amount columns, dr (வரவு / Dr first, default) / cr (பற்று / Cr first) (Settings > Dashboard & reports >
-- Ledger and statements > Dr / Cr columns; web/display.js checks the values). Only the list of known keys changes. Safe to re-run.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop',
               'tbcolor', 'tbhead', 'tbcursor', 'tbtotal', 'tbbar', 'tbframe', 'dcorder']
$$;
