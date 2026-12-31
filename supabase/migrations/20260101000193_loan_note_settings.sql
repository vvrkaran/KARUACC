-- SLIM LOAN COLUMN SETTINGS (owner, 31/12/2026: "Loan details meant for reducing columns but it grows with symbols etc.
-- Make a setting to show status ... Arrear symbol like"): two new App settings (Settings > Loans), per workspace:
--   lnote  full (standard) / short (no dates) / dues (dues only)  - what the Loan column of the loan reports shows
--   lmark  words (standard) / dot / off                          - the Arrears / NPA tags and "Nd over"
-- LIVE DATA: no rows, columns or settings are changed (both read their standard values until saved).
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop',
               'tbcolor', 'tbhead', 'tbcursor', 'tbtotal', 'tbbar', 'tbframe', 'dcorder', 'bsside', 'plside', 'lang', 'backclr',
               'mkdate', 'mkdup', 'mkover', 'mkbook', 'nrbold', 'nrsize', 'collgap', 'ppdays', 'shortpct', 'shortcap', 'fugrace', 'duewk', 'odword', 'rpdays', 'grw', 'gr10', 'gr14', 'grm',
               'lnote', 'lmark']
$$;
