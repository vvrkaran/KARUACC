-- COLLECTED ON, STEP 2 (owner: "start step 2"; plan docs/COLLECTED_ON_PLAN.md): Loan reports > Collections can list the
-- receipts by Collected on (DEFAULT, owner) or by Posting date (the Collections sheet, to tally with the Cash book), and
-- every row also gives its posting date (posted_on). The return type changes, so the function is dropped and made again
-- (it is called only by the app). Called with three arguments it works as before (by collected on).
drop function if exists rpt_collections(uuid, date, date);
drop function if exists rpt_collections(uuid, date, date, text);
CREATE OR REPLACE FUNCTION public.rpt_collections(p_company uuid, p_from date, p_to date, p_by text DEFAULT 'collected'::text)
 RETURNS TABLE(coll_date date, line_no integer, loan_id uuid, loan_no bigint, customer text, party_code text, line_name text, amount numeric, book text, narration text, old_no text, loan_date date, frequency text, every_days integer, loan_amount numeric, n_dues integer, due_no integer, due_date date, overdue numeric, balance numeric, mode text, posted_on date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  perform 1 from report_companies(p_company, false);
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 400 then raise exception 'Choose at most about a year'; end if;
  if coalesce(p_by, 'collected') not in ('collected', 'posted') then raise exception 'By collected or posted date only'; end if;
  return query
  -- p_by 'collected' (DEFAULT): the receipts COLLECTED in the period (coll_date here = collected on, loan_rpt_colls);
  -- 'posted': the receipts of the Collections sheets (posting dates) in the period (collected up to 31 days later)
  with k as (select c.id, c.loan_id, c.party_id, c.coll_date, c.line_no, c.amount, c.ledger_id, c.narration, cp.coll_date posted,
                    coalesce(sum(c.amount) over (partition by c.loan_id order by c.coll_date, c.line_no, c.id
                                                 rows between unbounded preceding and 1 preceding), 0) before
               from loan_rpt_colls(p_company, case when p_by = 'posted' then p_to + 31 else p_to end) c join collections cp on cp.id = c.id),
  s as (select * from k where case when p_by = 'posted' then k.posted between p_from and p_to else k.coll_date >= p_from end),
  d as (select x.loan_id, x.due_no, x.due_date, sum(x.amount) over (partition by x.loan_id order by x.due_no) cum
          from loan_rpt_dues(p_company) x where x.loan_id in (select s.loan_id from s)),
  nd as (select d.loan_id, count(*)::integer n from d group by d.loan_id),
  sx as (select s.id, min(d.due_no) filter (where d.cum > s.before) nxno,           -- the due this receipt pays into
                max(d.cum) filter (where d.due_date <= s.coll_date) upto            -- what was due by the receipt day
           from s join d on d.loan_id = s.loan_id group by s.id),
  rl as (select r.id, r.loan_amount from loan_rpt_loans(p_company) r)
  select s.coll_date, s.line_no, l.id, l.loan_no, p.name, p.code, ln.name, s.amount, la.name, s.narration, l.old_no,
         l.loan_date, l.frequency, l.every_days, rl.loan_amount, nd.n,
         dn.due_no, dn.due_date, greatest(0, coalesce(sx.upto, 0) - s.before)::numeric, (rl.loan_amount - s.before - s.amount)::numeric,
         coalesce(cc.pay_mode, 'CASH')::text, s.posted
    from s join loans l on l.id = s.loan_id join parties p on p.id = s.party_id
    left join lines ln on ln.id = p.line_id left join ledger_accounts la on la.id = s.ledger_id
    left join rl on rl.id = s.loan_id left join nd on nd.loan_id = s.loan_id
    left join sx on sx.id = s.id
    left join collections cc on cc.id = s.id
    left join d dn on dn.loan_id = s.loan_id and dn.due_no = sx.nxno
   order by case when p_by = 'posted' then s.posted else s.coll_date end, s.posted, s.line_no;
end $function$;
grant execute on function rpt_collections(uuid, date, date, text) to authenticated;
