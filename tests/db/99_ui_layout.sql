\set ON_ERROR_STOP off
-- Menu & Dashboard layout (migration 045): one layout for all workspaces, only the owner saves it.
-- Run straight after 05_sample_data.sql (made-up data only).
set role authenticated;
set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == nothing saved yet: the standard layout (expect {})
select ui_layout();
\echo == the owner saves; bad groups, bad ids, unknown keys are dropped, repeats kept once (expect menu {"statements": "dev", "loans": "masters"} | order ["reports", "vouchers"] | dash ["cal", "ledgeredit"])
select l->'menu' menu, l->'order' ord, l->'dash' dash, l ? 'bogus' bogus, l ? 'saved_at' has_time
  from owner_set_ui_layout('{"menu":{"statements":"dev","loans":"masters","users":"nowhere","Bad Id":"work"},"order":["reports","vouchers","reports","x y"],"dash":["cal","ledgeredit","cal"],"bogus":1}') l;
\echo == an agent reads the same layout (expect ["cal", "ledgeredit"])
set app.uid = '22222222-2222-2222-2222-222222222222';
select ui_layout()->'dash';
\echo == but cannot change it (expect ERROR Only the owner)
select owner_set_ui_layout('{}');
\echo == the table cannot be read or written directly (expect ERROR permission denied x2)
select * from platform_settings;
update platform_settings set ui_layout = '{}' where id;
\echo == not an object is refused (expect ERROR The layout must be an object)
set app.uid = '11111111-1111-1111-1111-111111111111';
select owner_set_ui_layout('[1]');
\echo == an empty Dashboard list is kept as empty (expect [])
select owner_set_ui_layout('{"dash":[]}')->'dash';
\echo == '{}' goes back to the standard layout (expect f | f | f)
select l ? 'menu', l ? 'order', l ? 'dash' from owner_set_ui_layout('{}') l;
reset role;
