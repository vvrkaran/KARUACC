-- 104: Format B for table headings everywhere (owner chose "Format B" of four drawn formats: a light band of the table
-- colour, bold coloured headings, a line of the colour under; "apply in all reports and search boxes"). Headings =
-- Tinted is that format and the default; a workspace that had saved the old light headings (Headings "Light", also set
-- by the earlier Paper ready-made button) goes back to the default. Solid / Dark choices stay. Safe to re-run.
update workspaces set app_settings = app_settings - 'tbhead'
 where app_settings ? 'tbhead' and app_settings->>'tbhead' = 'light';
