-- DUES MASTER LIST: THREE QUEUES, OUTCOMES WITH REVIEW DATES, BULK ACTION (owner: "Build the dues master list three queues";
-- the plan agreed from the sample client file: one weekly list of nearly every loan is useless, so the Past dues list is sorted
-- into queues by the screen (web/dueslist.js): A Reminder (live, 1 due behind, up to 14 days), B Chase (live, 2+ dues behind
-- or over 14 days late), C Recovery (NPA, or no receipt for 90+ days), plus Small balance (under 10,000, no receipt 180 days)
-- and Slow payers (dues ended, paid within 60 days); this migration adds what has to be STORED):
--   OUTCOME (replaces Remove): a decision on a loan with a REVIEW DATE: LEGAL Legal / SETTLE Settlement offer / WO_CAND
--   Write-off candidate / SETTLED_OUT Settled outside (entry pending) / WRONG_DATA Wrong data (check against DOS) / WATCH Not
--   worth watching weekly. The loan is PARKED (off the queues) until its review date comes (on or before the week's end),
--   or it pays after the decision, or its past dues grow beyond what they were. An older REMOVED mark still works as before.
--   due_past_mark(company, loans[], pasts[], action PROMISE / NOTE / OUTCOME / UNDO, outcome, date, note): one call for ONE
--   or MANY loans (tick several, one note for all); OUTCOME administrator / manager, the rest also an agent; a note always
--   (not for UNDO); one Activity log row per loan (area 'Dues list'). Safe to re-run.

alter table due_past_marks add column if not exists outcome text;
alter table due_past_marks add column if not exists review_on date;
do $$ begin
  alter table due_past_marks drop constraint if exists due_past_marks_status_check;
  alter table due_past_marks add constraint due_past_marks_status_check check (status in ('REMOVED', 'PROMISED', 'NOTE', 'OUTCOME'));
  alter table due_past_marks drop constraint if exists due_past_marks_outcome_check;
  alter table due_past_marks add constraint due_past_marks_outcome_check check (outcome is null or outcome in ('LEGAL', 'SETTLE', 'WO_CAND', 'SETTLED_OUT', 'WRONG_DATA', 'WATCH'));
end $$;

create or replace function due_outcome_label(k text) returns text
language sql immutable as $$
  select case k when 'LEGAL' then 'Legal' when 'SETTLE' then 'Settlement offer' when 'WO_CAND' then 'Write-off candidate'
                when 'SETTLED_OUT' then 'Settled outside (entry pending)' when 'WRONG_DATA' then 'Wrong data (check against DOS)'
                when 'WATCH' then 'Not worth watching weekly' else k end
$$;

-- the list: as migration 146, plus outcome / review_on / mark_at and "removed" = parked
drop function if exists dues_list_past(uuid, date, date);
create or replace function dues_list_past(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, customer text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, due_amt numeric, past_amt numeric, whole integer, part numeric, since date, past_n integer,
              last_coll date, wk_due numeric, wk_paid numeric, balance numeric, last_due date,
              mark text, mark_on date, mark_note text, mark_by text, mark_at timestamptz, removed boolean,
              outcome text, review_on date, back_why text)
language plpgsql stable security definer set search_path = public as $$
declare gr integer := fu_grace(p_company); wkf boolean := due_wk(p_company); cut date; pct numeric; cap numeric;
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  cut := p_from - 1 - gr;                                   -- a due on or before this date is a PAST due for the week
  select coalesce(t.pct, 0), coalesce(t.cap, 0) into pct, cap from loan_tol(p_company) t;
  return query
  with lo as (select r.id, r.loan_amount, l.loan_date, l.frequency, l.every_days, l.n_dues, l.party_id
                from loan_rpt_loans(p_company) r join loans l on l.id = r.id where l.loan_date <= p_to),
  d as (select x.loan_id, x.due_no, x.due_date, x.amount from loan_rpt_dues(p_company, null) x where x.loan_id in (select lo.id from lo)),
  c as (select x.loan_id, x.coll_date, x.amount from loan_rpt_colls(p_company, greatest(current_date, p_to)) x),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last,
                coalesce(sum(c.amount) filter (where c.coll_date < p_from), 0) r_before,
                coalesce(sum(c.amount) filter (where c.coll_date between p_from and p_to), 0) r_wk,
                coalesce(sum(c.amount) filter (where c.coll_date > p_to), 0) r_after
           from c group by c.loan_id),
  ds as (select d.loan_id, mode() within group (order by d.amount) due_amt, max(d.due_date) last_due,
                coalesce(sum(d.amount) filter (where d.due_date <= cut), 0) d_old,
                coalesce(sum(d.amount) filter (where d.due_date between p_from and p_to), 0) d_wk
           from d group by d.loan_id),
  x as (select lo.*, ds.due_amt, ds.last_due, ds.d_old, ds.d_wk, coalesce(cs.tot, 0) tot, cs.last,
               coalesce(cs.r_wk, 0) r_wk,
               case when wkf then coalesce(cs.r_before, 0) + greatest(0, coalesce(cs.r_wk, 0) - ds.d_wk) + coalesce(cs.r_after, 0) else coalesce(cs.tot, 0) end cover
          from lo join ds on ds.loan_id = lo.id left join cs on cs.loan_id = lo.id
         where lo.loan_amount - coalesce(cs.tot, 0) > 0),
  y as (select x.*, greatest(0, x.d_old - x.cover) past,
               case when pct > 0 then round(least(x.due_amt * pct / 100, cap), 2) else 0 end tol
          from x),
  od as (select q.loan_id, min(q.due_date) since, count(*)::integer n
           from (select d.loan_id, d.due_date, sum(d.amount) over (partition by d.loan_id order by d.due_no) cum
                   from d where d.due_date <= cut) q join y on y.id = q.loan_id
          where q.cum > y.cover group by q.loan_id),
  m as (select k.* from due_past_marks k where k.company_id = p_company),
  z as (select y.*, m.status, m.expect_on, m.note, m.set_by, m.set_at, m.past_amt m_past, m.outcome, m.review_on,
               -- an OUTCOME brings the loan back: its review date is in the week (or passed), it paid after the decision, it got worse
               case when m.status <> 'OUTCOME' then null
                    when m.review_on <= p_to then 'review'
                    when y.last > (m.set_at at time zone 'Asia/Kolkata')::date then 'paid'
                    when y.past > m.past_amt then 'worse' end back_why
          from y left join m on m.loan_id = y.id)
  select z.id, p.name, p.phone, ln.name, z.loan_date, z.frequency, z.every_days, z.n_dues, z.loan_amount, z.due_amt,
         z.past::numeric, floor(z.past / nullif(z.due_amt, 0))::integer, (z.past - floor(z.past / nullif(z.due_amt, 0)) * z.due_amt)::numeric,
         od.since, coalesce(od.n, 0), z.last, z.d_wk::numeric, least(z.r_wk, z.d_wk)::numeric, (z.loan_amount - z.tot)::numeric, z.last_due,
         z.status, z.expect_on, z.note, (select coalesce(u.name, u.login_name) from app_users u where u.user_id = z.set_by limit 1), z.set_at,
         (z.status = 'REMOVED' and z.past <= z.m_past) or (z.status = 'OUTCOME' and z.back_why is null),
         z.outcome, z.review_on, z.back_why
    from z
    join parties p on p.id = z.party_id
    left join lines ln on ln.id = p.line_id
    left join od on od.loan_id = z.id
   where z.past > z.tol
   order by od.since, p.name;
end $$;
revoke all on function dues_list_past(uuid, date, date) from public, anon;
grant execute on function dues_list_past(uuid, date, date) to authenticated;

-- one or many loans at once
create or replace function due_past_mark(p_company uuid, p_loans uuid[], p_pasts numeric[], p_action text, p_outcome text,
                                         p_date date, p_note text) returns integer
language plpgsql security definer set search_path = public as $$
declare nt text := nullif(btrim(coalesce(p_note, '')), ''); i integer; nm text; n integer := 0; ln uuid; pa numeric; what text;
begin
  if p_action = 'OUTCOME' then
    if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can record an outcome' using errcode = '42501'; end if;
  elsif not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change the dues list' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_action not in ('PROMISE', 'NOTE', 'OUTCOME', 'UNDO') then raise exception 'Unknown action'; end if;
  if coalesce(array_length(p_loans, 1), 0) = 0 then raise exception 'Choose at least one loan'; end if;
  if array_length(p_loans, 1) > 500 then raise exception 'At most 500 loans at a time'; end if;
  if p_action <> 'UNDO' and nt is null then raise exception 'Type a note'; end if;
  if p_action = 'PROMISE' and p_date is null then raise exception 'Enter the date promised'; end if;
  if p_action = 'OUTCOME' then
    if p_outcome is null or p_outcome not in ('LEGAL', 'SETTLE', 'WO_CAND', 'SETTLED_OUT', 'WRONG_DATA', 'WATCH') then raise exception 'Choose the outcome'; end if;
    if p_date is null then raise exception 'Enter the review date'; end if;
    if p_date <= current_date then raise exception 'The review date must be after today'; end if;
    if p_date > current_date + 730 then raise exception 'The review date can be at most 2 years ahead'; end if;
  end if;
  for i in 1 .. array_length(p_loans, 1) loop
    ln := p_loans[i]; pa := greatest(0, coalesce(p_pasts[i], 0));
    select p.name into nm from loans l join parties p on p.id = l.party_id where l.id = ln and l.company_id = p_company;
    if nm is null then raise exception 'Loan not found in this company (a branch: change it in the Common company)'; end if;
    if p_action = 'UNDO' then
      delete from due_past_marks k where k.loan_id = ln and k.company_id = p_company;
      what := 'past dues mark undone';
    else
      insert into due_past_marks (loan_id, company_id, status, expect_on, note, past_amt, set_by, outcome, review_on)
      values (ln, p_company, case p_action when 'PROMISE' then 'PROMISED' when 'OUTCOME' then 'OUTCOME' else 'NOTE' end,
              case when p_action = 'PROMISE' then p_date end, left(nt, 300), pa, auth.uid(),
              case when p_action = 'OUTCOME' then p_outcome end, case when p_action = 'OUTCOME' then p_date end)
      on conflict (loan_id) do update set status = excluded.status, expect_on = excluded.expect_on, note = excluded.note,
         past_amt = excluded.past_amt, set_by = excluded.set_by, set_at = clock_timestamp(), outcome = excluded.outcome, review_on = excluded.review_on;
      what := case p_action when 'PROMISE' then 'past dues promised for ' || to_char(p_date, 'DD/MM/YYYY')
                            when 'OUTCOME' then 'outcome ' || due_outcome_label(p_outcome) || ', review on ' || to_char(p_date, 'DD/MM/YYYY')
                            else 'past dues note' end;
    end if;
    perform act_put(act_ws_of(p_company), p_company, 'change', 'Dues list', ln::text, nm || ': ' || what,
                    case when p_action = 'UNDO' then null else jsonb_build_object('note', nt, 'past', pa, 'loans', array_length(p_loans, 1)) end);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function due_past_mark(uuid, uuid[], numeric[], text, text, date, text) from public, anon;
grant execute on function due_past_mark(uuid, uuid[], numeric[], text, text, date, text) to authenticated;
