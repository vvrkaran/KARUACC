-- App setting 'font' (owner chose a WORKSPACE font: dev = the device's own, inter, roboto, noto; screen and print).
-- App settings 'prsize' and 'prweight' (owner: "font settings as workspace settings"; chose "print text size and weight"):
-- Settings > Print: printed reports' text size (Small / Normal / Large / Extra large) and weight (Normal / Dark) for the
-- whole workspace, whatever text size each device uses on screen. web/display.js, web/styles.css. Known keys, so
-- set_app_settings keeps them. Safe to re-run.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font']
$$;
