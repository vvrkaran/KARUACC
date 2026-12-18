-- 054: (owner) the Dashboard calendar showed "Collections: 39 · 0.00" on days of IMPORTED collections: those days post
-- nothing (the imported old books already hold them), and the calendar summed the postings. rpt_loan_days now adds the
-- imported collection lines' amounts (a branch: its share). Otherwise as migration 046. Safe to re-run.
-- Also the App setting key `units` (Settings > Figures > Show in).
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
  -- imported collection days (migration 049) post nothing (the old books hold them): count their lines' amounts;
  -- a branch gets its share of each shared loan (branch loan amount / loan amount)
  ic as (select c.coll_date d, sum(c.amount) a from collections c
          where c.imported and c.company_id in (select id from cos) and c.coll_date between p_from and p_to group by 1
         union all
         select c.coll_date, sum(round(c.amount * ch.loan_amount / nullif(l.loan_amount, 0))) from collections c
           join loans l on l.id = c.loan_id join loans ch on ch.parent_id = l.id and ch.company_id in (select id from cos)
          where c.imported and c.coll_date between p_from and p_to group by 1),
  ica as (select ic.d, sum(ic.a) a from ic group by 1),
  ds as (select d from ln union select d from rc union select d from pc union select d from ica)
  select ds.d, coalesce(ln.n, 0), coalesce(ln.a, 0)::numeric, coalesce(rc.n, 0), (coalesce(pc.a, 0) + coalesce(ica.a, 0))::numeric
    from ds left join ln on ln.d = ds.d left join rc on rc.d = ds.d left join pc on pc.d = ds.d left join ica on ica.d = ds.d
   order by 1;
end $$;
revoke all on function rpt_loan_days(uuid, date, date, boolean) from public;
grant execute on function rpt_loan_days(uuid, date, date, boolean) to authenticated;

-- Settings > Figures > Show in (owner: "In 1000s, In Lakhs"): App setting key `units` rs / k / l / cr.
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units']
$$;
