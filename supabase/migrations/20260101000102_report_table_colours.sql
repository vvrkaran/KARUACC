-- 102: App settings for the colours of report tables (owner: "a nice look for reports combining TBrowse style and a modern
-- look; the header looks light; give me settings separately: colour theme, lines, header colour ..."): `tbcolor` theme
-- (default, the app's colour theme) / blue / teal / green / maroon / purple / brown / slate, `tbhead` light / tint (default)
-- / solid / dark, `tbcursor` frame (default) / bar / cell, `tbtotal` plain (default) / tint / solid (Settings > Screen &
-- print > Report tables; web/display.js checks the values). Only the list of known keys changes. Safe to re-run.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop',
               'tbcolor', 'tbhead', 'tbcursor', 'tbtotal']
$$;
