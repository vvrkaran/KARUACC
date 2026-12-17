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
