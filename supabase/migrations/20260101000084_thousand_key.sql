-- 084: App setting `thou` (owner: "50T instead of 50K, as a workspace setting"): the letter typed after a number in an
-- amount box that means thousand, k (default) / t (Settings > Figures > Thousand key; web/amtwords.js). Safe to re-run.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou']
$$;
