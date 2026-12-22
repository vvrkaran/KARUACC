-- 091: App setting `calopen` (owner: "Calendar -> options like activities only, so it shows only items with activities; one
-- client always enters only on Mondays, 4 days a month"; chose a third view "Active days" with a "Calendar opens on"
-- setting): last (default, the view last used on that device) / month / week / active (Settings > Calendar > Opens on;
-- web/calendar.js). Safe to re-run.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen']
$$;
