-- THREE STATES EVERYWHERE: LIVE / ARREARS / NPA (owner, 29/12/2026: "Adapt this logic / categorization in all reports - all
-- filters should be based on this category only"; drop "Old arrears": "Yes"). The states (as Loan health, migration 180):
-- Live = closing date (last due) today or later; Arrears = closing date passed 1 .. NPA days ago (not marked); NPA =
-- closing date passed more than the NPA days ago, or marked NPA. The screens work the state out from the closing date.
--   rpt_followup  no 'OLD' (Old arrears) status any more: such a loan gets its plain status (stopped, paying ...)
--   week_facts    the open and quiet lists carry 'closing' (the last due) for This week's Live / Arrears / NPA tabs
-- Read only: changes no data. LOAD: as before (one more grouping of the dues already read). Safe to re-run.

create or replace function rpt_followup(p_company uuid, p_ason date)
returns table(loan_id uuid, customer text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, due_amt numeric, code text, sev integer, behind numeric, whole integer, part numeric, since date,
              days_behind integer, last_coll date, days_quiet integer, recent_amt numeric, late_avg integer, ahead_till date,
              next_due date, next_amt numeric, last_due date, ended boolean, balance numeric, short numeric, npa boolean,
              cleared boolean, cl_note text, cl_by text, cl_at timestamptz, cl_code text, grace integer, period integer,
              interest numeric, pending numeric)
language plpgsql stable security definer set search_path = public as $$
declare gr integer := fu_grace(p_company); nd integer := npa_days(p_company);
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null then raise exception 'Enter the date'; end if;
  return query
  with a as materialized (select * from loan_due_alloc(p_company, p_ason)),
  cl as materialized (select c.loan_id, c.coll_date, c.amount from loan_rpt_colls(p_company, p_ason) c),
  lo as (select r.id, r.loan_amount, r.interest, l.loan_date, l.frequency, l.every_days, l.n_dues, l.party_id,
                case when l.frequency = 'MONTHLY' then 30 else greatest(1, coalesce(l.every_days, 7)) end per
           from loan_rpt_loans(p_company) r join loans l on l.id = r.id where l.loan_date <= p_ason),
  cs as (select cl.loan_id, sum(cl.amount) tot, max(cl.coll_date) last from cl group by cl.loan_id),
  ag as (select a.loan_id,
                coalesce(sum(a.amount) filter (where a.due_date <= p_ason - gr), 0) exp_amt,
                coalesce(sum(a.amount) filter (where a.due_date <= p_ason), 0) due_now,
                coalesce(sum(greatest(0, a.amount - a.paid - a.short)) filter (where a.due_date <= p_ason), 0) pend,
                min(a.due_date) filter (where a.due_date <= p_ason - gr and a.paid + a.short < a.amount) since,
                min(a.due_date) filter (where a.due_date <= p_ason and a.paid + a.short < a.amount) oldest,
                max(a.due_date) last_due,
                mode() within group (order by a.amount) due_amt,
                sum(a.short) short,
                max(a.due_date) filter (where a.due_date > p_ason and a.paid + a.short >= a.amount) ahead_till,
                min(a.due_date) filter (where a.due_date > p_ason and a.paid + a.short < a.amount) next_due
           from a group by a.loan_id),
  nx as (select distinct on (a.loan_id) a.loan_id, (a.amount - a.paid)::numeric amt
           from a join ag on ag.loan_id = a.loan_id and a.due_date = ag.next_due order by a.loan_id, a.due_no),
  -- how late the last 6 paid dues were paid (days after their date)
  lt as (select y.loan_id, round(avg(y.paid_on - y.due_date))::integer avg_late
           from (select a.loan_id, a.paid_on, a.due_date, row_number() over (partition by a.loan_id order by a.due_no desc) rn
                   from a where a.paid_on is not null and a.due_date <= p_ason) y
          where y.rn <= 6 group by y.loan_id),
  rc as (select cl.loan_id, sum(cl.amount) amt from cl join lo on lo.id = cl.loan_id
          where cl.coll_date > p_ason - (lo.per + gr) group by cl.loan_id),
  x as (select lo.*, ag.exp_amt, ag.due_now, ag.pend, ag.since, ag.oldest, ag.last_due, ag.due_amt, ag.short, ag.ahead_till, ag.next_due,
               coalesce(cs.tot, 0) tot, cs.last, coalesce(rc.amt, 0) rec, lt.avg_late, nx.amt next_amt,
               greatest(0, ag.exp_amt - coalesce(cs.tot, 0)) bh,
               p_ason - coalesce(cs.last, lo.loan_date) quiet
          from lo join ag on ag.loan_id = lo.id
          left join cs on cs.loan_id = lo.id left join rc on rc.loan_id = lo.id
          left join lt on lt.loan_id = lo.id left join nx on nx.loan_id = lo.id
         where lo.loan_amount - coalesce(cs.tot, 0) > 0),
  y as (select x.*, case when x.since is null then 0 else floor(x.bh / nullif(x.due_amt, 0))::integer end wh,
               case when x.since is null then 0 else x.bh - floor(x.bh / nullif(x.due_amt, 0)) * x.due_amt end pt
          from x),
  z as (select y.*,
               case when y.since is not null and y.tot = 0 then 'NOPAY'
                    -- 181: no OLD ARREARS status any more (owner: the states are Live / Arrears / NPA by the closing date;
                    -- such a loan now shows as stopped / paying / slowing like any other)
                    when y.since is not null and y.quiet > 2 * y.per + gr then 'STOPPED'
                    when y.since is not null and y.wh >= 1 and y.quiet <= y.per + gr then 'BEHIND'
                    when y.since is not null and y.wh >= 1 then 'SLOW'
                    when y.since is not null then 'PART'
                    when y.bh > 0 then 'SMALL'
                    when coalesce(y.avg_late, 0) > gr then 'LATE'
                    when y.tot - y.due_now >= y.due_amt and y.due_amt > 0 then 'AHEAD'
                    else 'OK' end cd
          from y)
  select z.id, p.name, p.phone, ln.name, z.loan_date, z.frequency, z.every_days, z.n_dues,
         z.loan_amount, z.due_amt, z.cd,
         case z.cd when 'STOPPED' then 1 when 'NOPAY' then 1 when 'OLD' then 1 when 'BEHIND' then 2 when 'SLOW' then 3 when 'PART' then 4
                   when 'LATE' then 5 when 'SMALL' then 6 when 'AHEAD' then 8 else 9 end,
         z.bh::numeric, z.wh, coalesce(z.pt, 0)::numeric, z.since, case when z.since is not null then p_ason - z.since end,
         z.last, z.quiet, z.rec::numeric, z.avg_late, z.ahead_till, z.next_due, z.next_amt, z.last_due,
         z.last_due < p_ason - gr, (z.loan_amount - z.tot)::numeric, coalesce(z.short, 0)::numeric,
         -- 159: the same rule as loan_npa: a due unpaid and no payment for more than the NPA days (never paid: from the oldest due)
         coalesce(m.mode = 'NPA', false) or coalesce(z.last_due + nd < p_ason, false),   -- 180: marked, or closing date + NPA days passed
         k.loan_id is not null and k.code = z.cd and z.bh <= k.behind,
         k.note, (select coalesce(u.name, u.login_name) from app_users u where u.user_id = k.cleared_by limit 1), k.cleared_at, k.code,
         gr, z.per, coalesce(z.interest, 0)::numeric, z.pend::numeric
    from z
    join loans l on l.id = z.id
    join parties p on p.id = z.party_id
    left join lines ln on ln.id = p.line_id
    left join loan_npa_marks m on m.loan_id = z.id and m.set_at::date <= p_ason
    left join followup_clears k on k.loan_id = z.id
   order by 12, 13 desc, p.name;
end $$;
revoke all on function rpt_followup(uuid, date) from public, anon;
grant execute on function rpt_followup(uuid, date) to authenticated;

create or replace function week_facts(p_company uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; pe date := p_from - 1; td date := greatest(current_date, p_to);
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can see this' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'Choose a week'; end if;
  with
  wo as (select w.loan_id from loan_writeoffs w join loans l on l.id = w.loan_id where l.company_id = p_company and w.wo_date <= td),
  -- 178: loans MARKED NPA (by today; owner: "NPA - which we are not monitoring"; "For second question give 2 tabs: NPA and
  -- Live"): kept in the open list with npa = true (the page shows them on its own tab), left out of every other figure
  np as materialized (select x.loan_id from loan_npa(p_company, td) x where x.npa),   -- 180: marked, or closing date + NPA days passed
  hl as (select l.id, l.loan_amount, l.loan_date, l.party_id, l.frequency, l.every_days, l.n_dues, l.first_due from loans l
          where l.company_id = p_company and l.parent_id is null and l.loan_date <= td and l.id not in (select loan_id from wo)),
  lv as (select hl.id from hl where hl.id not in (select loan_id from np)),
  cs as (select c.loan_id, sum(c.amount) tot, max(c.coll_date) last,
                coalesce(sum(c.amount) filter (where c.coll_date <= pe), 0) tot0,
                coalesce(sum(c.amount) filter (where c.coll_date <= p_to), 0) tot1,
                coalesce(sum(c.amount) filter (where c.coll_date > p_to), 0) aft
           from collections c where c.company_id = p_company and c.coll_date <= td group by c.loan_id),
  -- each allocation worked out ONCE on its own (materialized), then joined: joined inside, the planner ran it far slower
  r1 as materialized (select * from loan_due_alloc(p_company, p_to)),
  rn as materialized (select * from loan_due_alloc(p_company, td)),
  a1 as (select a.* from r1 a join hl on hl.id = a.loan_id where a.due_date <= p_to and a.paid + a.short < a.amount),
  an as (select a.* from rn a join hl on hl.id = a.loan_id where a.due_date <= p_to and a.paid + a.short < a.amount),
  -- 181: the closing date (last due) of each loan, for the Live / Arrears / NPA tabs
  lc as (select a.loan_id, max(a.due_date) last from rn a group by a.loan_id),
  u1 as (select loan_id, min(due_date) oldest, count(*)::int n, sum(amount - paid) amt, (array_agg(amount order by due_no))[1] due_amt from a1 group by loan_id),
  un as (select loan_id, count(*)::int n, sum(amount - paid) amt from an group by loan_id),
  -- a loan that owes something TODAY (a due on or before today not fully paid): only those can be "not paying"
  ow as (select a.loan_id, count(*)::int n, sum(a.amount - a.paid) amt, min(a.due_date) oldest, (array_agg(a.amount order by a.due_no))[1] due_amt from rn a
          where a.due_date <= td and a.paid + a.short < a.amount group by a.loan_id),
  -- 179: the last receipt day's amount, only for the loans of the lists (owner: "since last payment days, due vs paid: '149 days (03/08)', '(1.5L) 2.5L'")
  lpd as (select c.loan_id, c.coll_date, sum(c.amount) amt from collections c where c.company_id = p_company and c.coll_date <= td
                and c.loan_id in (select loan_id from u1 union select loan_id from ow) group by c.loan_id, c.coll_date),
  lpa as (select distinct on (lpd.loan_id) lpd.loan_id, lpd.amt from lpd order by lpd.loan_id, lpd.coll_date desc),
  lx as (select hl.*, p.name pname, nullif(p.phone, '') ph, ln.name lname, coalesce(cs.tot, 0) tot, cs.last, coalesce(cs.tot0, 0) tot0,
                coalesce(cs.tot1, 0) tot1, coalesce(cs.aft, 0) aft, (hl.id in (select loan_id from np)) npa
           from hl join parties p on p.id = hl.party_id left join lines ln on ln.id = p.line_id
           left join cs on cs.loan_id = hl.id)
  , lz as (select lx.*, lpa.amt last_amt from lx left join lpa on lpa.loan_id = lx.id)
  select jsonb_build_object(
    'today', td,
    -- 178 card 1 with receipts to TODAY (owner: "Count receipts to today"): the week's dues and how much of them is paid now
    'due_wk', (select coalesce(sum(a.amount), 0) from rn a join lv on lv.id = a.loan_id where a.due_date between p_from and p_to),
    'paid_now', (select coalesce(sum(a.paid + a.short), 0) from rn a join lv on lv.id = a.loan_id where a.due_date between p_from and p_to),
    'paid_wk', (select coalesce(sum(a.paid + a.short), 0) from r1 a join lv on lv.id = a.loan_id where a.due_date between p_from and p_to),
    'npa_n', (select count(*) from loans l join np on np.loan_id = l.id left join cs on cs.loan_id = l.id
               where l.parent_id is null and l.id not in (select loan_id from wo) and l.loan_amount - coalesce(cs.tot, 0) > 0),
    'npa_bal', (select coalesce(sum(l.loan_amount - coalesce(cs.tot, 0)), 0) from loans l join np on np.loan_id = l.id left join cs on cs.loan_id = l.id
               where l.parent_id is null and l.id not in (select loan_id from wo) and l.loan_amount - coalesce(cs.tot, 0) > 0),
    'open', (select coalesce(jsonb_agg(jsonb_build_object('loan_id', lx.id, 'customer', lx.pname, 'phone', lx.ph, 'line', lx.lname,
                  'loan_date', lx.loan_date, 'loan_amount', lx.loan_amount, 'frequency', lx.frequency, 'every_days', lx.every_days, 'n_dues', lx.n_dues,
                  'oldest', u1.oldest, 'days', p_to - u1.oldest, 'in_week', u1.oldest >= p_from, 'dues_wk', u1.n, 'unpaid_wk', u1.amt,
                  'paid_after', lx.aft, 'dues_now', coalesce(un.n, 0), 'unpaid_now', coalesce(un.amt, 0),
                  'balance', lx.loan_amount - lx.tot, 'last_paid', lx.last, 'last_amt', lx.last_amt, 'due_amt', u1.due_amt, 'closing', lc.last,
                  'npa', coalesce(lx.npa, false)) order by u1.oldest, lx.pname), '[]')
               from u1 join lz lx on lx.id = u1.loan_id left join un on un.loan_id = u1.loan_id left join lc on lc.loan_id = u1.loan_id
              where lx.loan_amount - lx.tot1 > 0),
    'quiet', (select coalesce(jsonb_agg(jsonb_build_object('loan_id', lx.id, 'customer', lx.pname, 'phone', lx.ph, 'line', lx.lname,
                  'loan_date', lx.loan_date, 'loan_amount', lx.loan_amount, 'frequency', lx.frequency, 'every_days', lx.every_days, 'n_dues', lx.n_dues,
                  'last_paid', lx.last, 'days', td - coalesce(lx.last, lx.loan_date), 'balance', lx.loan_amount - lx.tot,
                  'dues_now', ow.n, 'unpaid_now', ow.amt, 'oldest', ow.oldest, 'last_amt', lx.last_amt, 'due_amt', ow.due_amt, 'closing', lc.last,
                  'npa', coalesce(lx.npa, false)) order by coalesce(lx.last, lx.loan_date), lx.pname), '[]')
               from lz lx join ow on ow.loan_id = lx.id left join lc on lc.loan_id = lx.id where not lx.npa and lx.loan_amount - lx.tot > 0 and coalesce(lx.last, lx.loan_date) <= td - 15),
    'closed_n', (select count(*) from lx where not lx.npa and lx.loan_date <= p_to and lx.tot1 >= lx.loan_amount and lx.tot0 < lx.loan_amount),
    'closed_amt', (select coalesce(sum(lx.loan_amount), 0) from lx where not lx.npa and lx.loan_date <= p_to and lx.tot1 >= lx.loan_amount and lx.tot0 < lx.loan_amount),
    'bal_prev', (select coalesce(sum(lx.loan_amount - lx.tot0), 0) from lx where not lx.npa and lx.loan_date <= pe and lx.loan_amount - lx.tot0 > 0),
    'bal_now', (select coalesce(sum(lx.loan_amount - lx.tot1), 0) from lx where not lx.npa and lx.loan_date <= p_to and lx.loan_amount - lx.tot1 > 0)
  ) into r;
  return r;
end $$;
revoke all on function week_facts(uuid, date, date) from public, anon;
grant execute on function week_facts(uuid, date, date) to authenticated;
