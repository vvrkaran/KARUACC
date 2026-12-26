-- FOLLOW-UP ANALYSER (owner: "an expert analyzer algorithm for each loan (with suggested best text); clear status at due; the
-- whole objective is to follow up at the due level: payment stopped, skipped 2 dues, skipped 1 due, skipped partial amount
-- etc. A week (6 days) tolerance can be given. Real dues (not based on the loan due date) to follow up. If any glitches, we
-- can clear them out from this monitoring list"; then "we can follow the dues with the person who is paying at least but
-- behind dues").
--   REAL DUES: per running loan, the dues whose date + GRACE (App setting fugrace, default 6 days) has passed are what the
--   customer should have paid by now; the receipts up to the date are what came. BEHIND = the difference (the money, receipts
--   paying the oldest due first), counted in WHOLE DUES of the loan's usual due amount plus a PART. A due paid within the grace
--   is not behind; a small short within the Small short tolerance (migration 144) is not behind either.
--   STATUS (sev: 1 worst): STOPPED 1 behind and no receipt for two due periods + grace · NOPAY 1 nothing paid since the loan ·
--   BEHIND 2 paying (a receipt within one period + grace) but one or more whole dues behind · SLOW 3 behind, no receipt for
--   one period + grace (not yet two) · PART 4 less than one due behind · LATE 5 not behind, but the last 6 dues were paid on
--   average more than the grace after their date · SMALL 6 only a tolerated small short · AHEAD 8 paid at least one due
--   ahead · OK 9. ENDED (past the last due + grace with a balance) is a flag on any status.
--   The text is made by the screen (web/followup.js) from these figures.
--   CLEAR OUT (glitches): followup_clear(company, loan, code, behind, note) (administrator / manager, a note needed) hides the
--   loan while its status stays the same and it gets no further behind; it comes back by itself when it gets worse.
--   followup_unclear puts it back. Activity log area 'Follow-up'. Table followup_clears (RLS on, no direct access).

create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop',
               'tbcolor', 'tbhead', 'tbcursor', 'tbtotal', 'tbbar', 'tbframe', 'dcorder', 'bsside', 'plside', 'lang', 'backclr',
               'mkdate', 'mkdup', 'mkover', 'mkbook', 'nrbold', 'nrsize', 'collgap', 'ppdays', 'shortpct', 'shortcap', 'fugrace']
$$;

create or replace function fu_grace(p_company uuid) returns integer
language sql stable security definer set search_path = public as $$
  select least(31, greatest(0, coalesce((select case when w.app_settings->>'fugrace' ~ '^[0-9]{1,2}$' then (w.app_settings->>'fugrace')::integer end
                                          from companies c join workspaces w on w.id = c.workspace_id where c.id = p_company), 6)))
$$;
revoke all on function fu_grace(uuid) from public;
revoke all on function fu_grace(uuid) from authenticated;

create table if not exists followup_clears (
  loan_id     uuid primary key references loans(id) on delete cascade,
  company_id  uuid not null references companies(id) on delete cascade,
  code        text not null,
  behind      numeric not null default 0,
  note        text not null,
  cleared_by  uuid,
  cleared_at  timestamptz not null default clock_timestamp()
);
alter table followup_clears enable row level security;
revoke all on followup_clears from anon, authenticated;

create or replace function rpt_followup(p_company uuid, p_ason date)
returns table(loan_id uuid, customer text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, due_amt numeric, code text, sev integer, behind numeric, whole integer, part numeric, since date,
              days_behind integer, last_coll date, days_quiet integer, recent_amt numeric, late_avg integer, ahead_till date,
              next_due date, next_amt numeric, last_due date, ended boolean, balance numeric, short numeric, npa boolean,
              cleared boolean, cl_note text, cl_by text, cl_at timestamptz, cl_code text, grace integer, period integer)
language plpgsql stable security definer set search_path = public as $$
declare gr integer := fu_grace(p_company); nd integer := npa_days(p_company);
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_ason is null then raise exception 'Enter the date'; end if;
  return query
  with a as materialized (select * from loan_due_alloc(p_company, p_ason)),
  cl as materialized (select c.loan_id, c.coll_date, c.amount from loan_rpt_colls(p_company, p_ason) c),
  lo as (select r.id, r.loan_amount, l.loan_date, l.frequency, l.every_days, l.n_dues, l.party_id,
                case when l.frequency = 'MONTHLY' then 30 else greatest(1, coalesce(l.every_days, 7)) end per
           from loan_rpt_loans(p_company) r join loans l on l.id = r.id where l.loan_date <= p_ason),
  cs as (select cl.loan_id, sum(cl.amount) tot, max(cl.coll_date) last from cl group by cl.loan_id),
  ag as (select a.loan_id,
                coalesce(sum(a.amount) filter (where a.due_date <= p_ason - gr), 0) exp_amt,
                coalesce(sum(a.amount) filter (where a.due_date <= p_ason), 0) due_now,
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
  x as (select lo.*, ag.exp_amt, ag.due_now, ag.since, ag.oldest, ag.last_due, ag.due_amt, ag.short, ag.ahead_till, ag.next_due,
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
         case z.cd when 'STOPPED' then 1 when 'NOPAY' then 1 when 'BEHIND' then 2 when 'SLOW' then 3 when 'PART' then 4
                   when 'LATE' then 5 when 'SMALL' then 6 when 'AHEAD' then 8 else 9 end,
         z.bh::numeric, z.wh, coalesce(z.pt, 0)::numeric, z.since, case when z.since is not null then p_ason - z.since end,
         z.last, z.quiet, z.rec::numeric, z.avg_late, z.ahead_till, z.next_due, z.next_amt, z.last_due,
         z.last_due < p_ason - gr, (z.loan_amount - z.tot)::numeric, coalesce(z.short, 0)::numeric,
         coalesce(m.mode = 'NPA', false) or (m.mode is null and z.oldest is not null and p_ason - z.oldest > nd),
         k.loan_id is not null and k.code = z.cd and z.bh <= k.behind,
         k.note, (select coalesce(u.name, u.login_name) from app_users u where u.user_id = k.cleared_by limit 1), k.cleared_at, k.code,
         gr, z.per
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

create or replace function followup_clear(p_company uuid, p_loan uuid, p_code text, p_behind numeric, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare nt text := nullif(btrim(coalesce(p_note, '')), ''); nm text;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can clear a loan from the follow-up list' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if nt is null then raise exception 'Type why it is cleared (a note)'; end if;
  if p_code not in ('STOPPED','NOPAY','BEHIND','SLOW','PART','LATE','SMALL','AHEAD','OK') then raise exception 'Unknown status'; end if;
  select p.name into nm from loans l join parties p on p.id = l.party_id where l.id = p_loan and l.company_id = p_company;
  if nm is null then raise exception 'Loan not found in this company (a branch: clear it in the Common company)'; end if;
  insert into followup_clears (loan_id, company_id, code, behind, note, cleared_by)
  values (p_loan, p_company, p_code, greatest(0, coalesce(p_behind, 0)), left(nt, 300), auth.uid())
  on conflict (loan_id) do update set code = excluded.code, behind = excluded.behind, note = excluded.note,
     cleared_by = excluded.cleared_by, cleared_at = clock_timestamp();
  perform act_put(act_ws_of(p_company), p_company, 'change', 'Follow-up', p_loan::text,
                  nm || ': cleared from the follow-up list (' || lower(p_code) || ')', jsonb_build_object('note', nt, 'behind', p_behind));
end $$;
revoke all on function followup_clear(uuid, uuid, text, numeric, text) from public, anon;
grant execute on function followup_clear(uuid, uuid, text, numeric, text) to authenticated;

create or replace function followup_unclear(p_company uuid, p_loan uuid) returns void
language plpgsql security definer set search_path = public as $$
declare nm text;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can change the follow-up list' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  delete from followup_clears k where k.loan_id = p_loan and k.company_id = p_company;
  if found then
    select p.name into nm from loans l join parties p on p.id = l.party_id where l.id = p_loan;
    perform act_put(act_ws_of(p_company), p_company, 'change', 'Follow-up', p_loan::text, coalesce(nm, '?') || ': back on the follow-up list', null);
  end if;
end $$;
revoke all on function followup_unclear(uuid, uuid) from public, anon;
grant execute on function followup_unclear(uuid, uuid) to authenticated;
