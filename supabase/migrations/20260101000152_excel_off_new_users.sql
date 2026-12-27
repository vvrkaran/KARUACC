-- EXCEL OFF FOR NEW USERS (owner: "Make Excel off by default for new users"): a login made from now on starts with
-- Excel download switched off (Settings > Users: "✕ Excel", tap to allow). Existing logins keep what they have.
-- Administrators and the owner can always export, whatever this column says. Safe to re-run.
alter table app_users alter column can_excel set default false;
