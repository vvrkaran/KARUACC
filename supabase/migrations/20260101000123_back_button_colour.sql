-- BACK BUTTON COLOUR (owner: "give color for back button color setting; currently it is brown"): App setting `backclr`
-- good (Green, default) / accent (theme colour) / warn (Amber, as before) / ink (Dark); the values are checked by the app
-- (display.js normDisplay). Only the list of known keys changes (same as migration 118 plus 'backclr').
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop',
               'tbcolor', 'tbhead', 'tbcursor', 'tbtotal', 'tbbar', 'tbframe', 'dcorder', 'bsside', 'plside', 'lang', 'backclr']
$$;
