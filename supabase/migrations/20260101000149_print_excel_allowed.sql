-- PRINT / EXCEL ALLOWED PER LOGIN (owner: "Make setting = Print / Excel allowed at user level"): two ticks per login on
-- Settings > Users, saved straight into app_users by the administrator (the update policy is admin only, as for role /
-- active). The app hides the Print / Excel buttons when off; an administrator and the owner are always allowed.
-- Safe to re-run.
alter table app_users add column if not exists can_print boolean not null default true;
alter table app_users add column if not exists can_excel boolean not null default true;
grant update (can_print, can_excel) on app_users to authenticated;
