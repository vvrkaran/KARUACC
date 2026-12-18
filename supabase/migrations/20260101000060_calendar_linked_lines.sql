-- 060: the lines the old DOS import brought into a Cash / Bank book for a LOAN or a COLLECTION DAY (voucher_lines.old_link
-- 'L:...' / 'C:...', migration 057) are not entries of that book (owner: "It is coming from Loans/Collections - not native
-- Cash book entries. It should be shown as other entries for the day"). The book screen shows them in "Other entries
-- (loans, collections)"; the calendar now counts them like the app's own loan / collection postings:
--   rpt_voucher_days      leaves them out (a day with only such lines has no book entries)
--   rpt_book_other_days   adds them as loancoll rows (kept out of the entries count, still in the balance)
-- Safe to re-run.

create or replace function rpt_voucher_days(p_company uuid, p_from date, p_to date, p_branches boolean default false)
returns table(vdate date, voucher_id uuid, company_code text, book_id uuid, book_name text, book_kind text,
              lines integer, received numeric, paid numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, p_branches);     -- access check
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 62 then raise exception 'Choose at most two months for the calendar'; end if;
  return query
  select v.vdate, v.id, c.code, v.header_ledger_id, hl.name, hl.kind,
         count(l.*)::integer,
         coalesce(sum(case when l.direction = 'IN' then l.amount end), 0)::numeric,
         coalesce(sum(case when l.direction = 'OUT' then l.amount end), 0)::numeric
    from vouchers v
    join companies c on c.id = v.company_id
    join ledger_accounts hl on hl.id = v.header_ledger_id
    left join voucher_lines l on l.voucher_id = v.id and coalesce(l.old_link, '') !~ '^[LC]:'
   where v.company_id in (select * from report_companies(p_company, p_branches))
     and v.vdate between p_from and p_to
   group by v.vdate, v.id, c.code, v.header_ledger_id, hl.name, hl.kind
  having count(l.*) > 0
   order by v.vdate, hl.name;
end $$;

create or replace function rpt_book_other_days(p_company uuid, p_from date, p_to date, p_branches boolean default false)
returns table(vdate date, company_code text, book_id uuid, book_name text, book_kind text,
              lines integer, received numeric, paid numeric, loancoll boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, p_branches);     -- access check
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 62 then raise exception 'Choose at most two months for the calendar'; end if;
  return query
  select x.d, x.code, x.bid, x.bname, x.bkind, sum(x.n)::integer, sum(x.rec)::numeric, sum(x.pd)::numeric, x.lc
    from (
      -- what loans, collections and journals post to a Cash head / Bank account
      select p.post_date d, c.code, la.id bid, la.name bname, la.kind bkind, count(*) n,
             coalesce(sum(case when p.amount > 0 then p.amount end), 0) rec,
             coalesce(sum(case when p.amount < 0 then -p.amount end), 0) pd,
             (p.source_type in ('loan', 'collection')) lc
        from postings p
        join companies c on c.id = p.company_id
        join ledger_accounts la on la.id = p.ledger_id
       where p.company_id in (select * from report_companies(p_company, p_branches))
         and p.post_date between p_from and p_to
         and p.source_type not in ('voucher', 'opening', 'opening_adj')
         and (la.kind = 'Bank' or exists (select 1 from account_heads ah where ah.head_key = 'cash' and ah.ledger_id = la.id))
       group by 1, 2, 3, 4, 5, 9
      union all
      -- the old DOS import's loan / collection lines in a book
      select v.vdate, c.code, v.header_ledger_id, hl.name, hl.kind, count(*),
             coalesce(sum(case when l.direction = 'IN' then l.amount end), 0),
             coalesce(sum(case when l.direction = 'OUT' then l.amount end), 0),
             true
        from vouchers v
        join voucher_lines l on l.voucher_id = v.id and l.old_link ~ '^[LC]:'
        join companies c on c.id = v.company_id
        join ledger_accounts hl on hl.id = v.header_ledger_id
       where v.company_id in (select * from report_companies(p_company, p_branches))
         and v.vdate between p_from and p_to
       group by 1, 2, 3, 4, 5) x
   group by x.d, x.code, x.bid, x.bname, x.bkind, x.lc
   order by 1, 4;
end $$;
