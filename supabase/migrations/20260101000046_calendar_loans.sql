-- 046: Dashboard calendar shows LOANS and COLLECTIONS per day (they are not Cash / Bank book entries, so
-- rpt_voucher_days does not see them). One row per day that has a loan or a collection:
--   loans / loan_amount  = loans dated that day in the company (a branch: its share loans);
--   receipts             = collection lines that day (a branch: the lines of the Common company's loans it shares);
--   collected            = the day's collection posting in the company's books (Cash / bank Dr), so a branch gets its share.
-- Read only; same access rules as the other reports (report_companies). Safe to re-run.
create or replace function rpt_loan_days(p_company uuid, p_from date, p_to date, p_branches boolean default false)
returns table(day date, loans integer, loan_amount numeric, receipts integer, collected numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, p_branches);     -- access check
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 62 then raise exception 'Choose at most two months for the calendar'; end if;
  return query
  with cos as (select * from report_companies(p_company, p_branches) x(id)),
  ln as (select l.loan_date d, count(*)::integer n, sum(l.loan_amount) a
           from loans l where l.company_id in (select id from cos) and l.loan_date between p_from and p_to group by 1),
  rc as (select c.coll_date d, count(*)::integer n from collections c
          where c.coll_date between p_from and p_to
            and (c.company_id in (select id from cos)
                 or exists (select 1 from loans ch where ch.parent_id = c.loan_id and ch.company_id in (select id from cos)))
          group by 1),
  pc as (select p.post_date d, sum(p.amount) a from postings p
          where p.source_type = 'collection' and p.amount > 0 and p.company_id in (select id from cos)
            and p.post_date between p_from and p_to group by 1),
  ds as (select d from ln union select d from rc union select d from pc)
  select ds.d, coalesce(ln.n, 0), coalesce(ln.a, 0)::numeric, coalesce(rc.n, 0), coalesce(pc.a, 0)::numeric
    from ds left join ln on ln.d = ds.d left join rc on rc.d = ds.d left join pc on pc.d = ds.d
   order by 1;
end $$;
revoke all on function rpt_loan_days(uuid, date, date, boolean) from public;
grant execute on function rpt_loan_days(uuid, date, date, boolean) to authenticated;
