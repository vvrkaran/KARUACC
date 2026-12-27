-- FOLLOW-UP FOR THE LOANS ON SCREEN (owner, 28/12/2026: "Dues list: no flickering, no performance impact"): the Dues list
-- read rpt_followup for EVERY loan of the company; over 1000 loans the app reads it in pages of 1000 (fetchAllRows), and
-- the database works out the whole report again for every page. This gives the same rows for only the loans asked
-- (the ones on the Dues list), so it is one page and one run. Same access check (rpt_followup's own). New function only;
-- no data changes. Safe to re-run.
create or replace function rpt_followup_for(p_company uuid, p_ason date, p_loans uuid[])
returns table(loan_id uuid, customer text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, due_amt numeric, code text, sev integer, behind numeric, whole integer, part numeric, since date,
              days_behind integer, last_coll date, days_quiet integer, recent_amt numeric, late_avg integer, ahead_till date,
              next_due date, next_amt numeric, last_due date, ended boolean, balance numeric, short numeric, npa boolean,
              cleared boolean, cl_note text, cl_by text, cl_at timestamptz, cl_code text, grace integer, period integer,
              interest numeric, pending numeric)
language sql stable security invoker set search_path = public as $$
  select f.* from rpt_followup(p_company, p_ason) f where f.loan_id = any(coalesce(p_loans, '{}'::uuid[]))
$$;
revoke all on function rpt_followup_for(uuid, date, uuid[]) from public, anon;
grant execute on function rpt_followup_for(uuid, date, uuid[]) to authenticated;
