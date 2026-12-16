-- Dr / Cr words default (PR 66) was undone by the first-time copy of an administrator's device settings (PR 67):
-- old devices had saved "en" (Pymt / Rcpt) only because it was the old default. Back to the default Dr / Cr.
-- A workspace that chooses Rcpt / Pymt again afterwards keeps it (this runs once).
update workspaces set app_settings = app_settings - 'words' where app_settings->>'words' = 'en';
