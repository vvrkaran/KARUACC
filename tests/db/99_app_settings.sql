\set ON_ERROR_STOP off
-- App settings per workspace (migration 035). Run straight after 05_sample_data.sql.
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
\echo == a new workspace has no settings yet (expect {})
select my_workspace()->'settings';
\echo == the administrator saves; unknown keys and non-text values are dropped (expect {"words": "ta", "tbcols": "full"})
select set_app_settings('{"words":"ta","tbcols":"full","bogus":"x","neg":5}');
\echo == a later change merges with the rest (expect {"words": "dc", "tbcols": "full"})
select set_app_settings('{"words":"dc"}');
\echo == my_workspace gives them to the app (expect {"words": "dc", "tbcols": "full"})
select my_workspace()->'settings';
\echo == not an object is refused (expect ERROR Settings must be an object)
select set_app_settings('"x"');
\echo == an agent sees them (expect {"words": "dc", "tbcols": "full"}) but cannot change them (expect ERROR Only the administrator)
set app.uid = '22222222-2222-2222-2222-222222222222';
select my_workspace()->'settings';
select set_app_settings('{"words":"en"}');

\echo == the Cash / Bank book columns setting is kept (migration 038) (expect dos)
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
select set_app_settings('{"bookcols":"dos"}')->>'bookcols' bookcols;

\echo == the Dashboard statements setting is kept (migration 041) (expect hide)
select set_app_settings('{"dashstmts":"hide"}')->>'dashstmts' dashstmts;
\echo == the owner reads and changes another workspace, also after hand-over (expect {} then dc | hide)
create temp table ow as select owner_create_workspace('Test Customer WS') id;
grant select on ow to authenticated;
select owner_app_settings((select id from ow));
reset role; update workspaces set handed_over_at = now() where id = (select id from ow);
set role authenticated; set app.uid = '11111111-1111-1111-1111-111111111111';
select r->>'words' words, r->>'dashstmts' dashstmts from (select owner_set_app_settings((select id from ow), '{"words":"dc","dashstmts":"hide","bogus":"x"}') r) x;
\echo == my own workspace is not touched (expect dos | hide)
select my_workspace()->'settings'->>'bookcols', my_workspace()->'settings'->>'dashstmts';
\echo == someone who is not the owner cannot (expect 2 ERRORs owner)
set app.uid = '22222222-2222-2222-2222-222222222222';
select owner_app_settings((select id from ow));
select owner_set_app_settings((select id from ow), '{"words":"en"}');

\echo == the calendar look setting is kept (migration 042) (expect ledger)
set app.uid = '11111111-1111-1111-1111-111111111111';
select set_app_settings('{"calstyle":"ledger"}')->>'calstyle' calstyle;

\echo == grpdrill (migration 044) is a known setting (expect on), an unknown key is dropped (expect null)
select set_app_settings('{"grpdrill":"on","nosuchkey":"x"}')->>'grpdrill' grpdrill;
select (my_workspace()->'settings')->>'nosuchkey' unknown;
select set_app_settings('{"grpdrill":"off"}')->>'grpdrill' back_off;
