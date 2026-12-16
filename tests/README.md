# Database tests (optional)
Plain SQL scripts used to check the database rules on a local PostgreSQL 16 (no Supabase needed).
Order: 00_auth_stub.sql (fakes Supabase's auth schema), all supabase/migrations/*.sql, 01_users.sql, 05_sample_data.sql,
then 10_reports.sql / 20_opening_balances.sql / 30_loans.sql / 40_voucher_bills.sql / 50_import.sql / 60_dashboard.sql / 70_ledger_contra.sql / 80_voucher_calendar.sql / 85_calendar_balance.sql / 90_bank_import.sql / 95_ledger_opening.sql / 96_narrations_standing.sql. 97_bank_book_groups.sql, 98_workspaces.sql, 99_workspace_owner.sql, 99_logins.sql, 99_branch_dates.sql, 99_loan_mediator.sql, 99_import_sites.sql and 99_collections.sql need the fresh sample data (run each straight after 05 on a fresh database; 50_import replaces all groups). Each script prints results; look for unexpected ERROR lines.
Ask Claude Code to "set up a local Postgres and run the database tests", and to add tests when a rule changes.
