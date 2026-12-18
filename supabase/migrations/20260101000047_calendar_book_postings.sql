-- 047: the calendar's books also count what LOANS, COLLECTIONS and JOURNALS post to a Cash / Bank book
-- (the Cash book screen shows them as "Other entries (loans, collections)"), so a loan day shows the Cash book with
-- its entries, Dr / Cr and the balance at the end of the day. One row per (day, company, book) like rpt_voucher_days,
-- without a voucher; lines = postings to the book. Opening balances are left out. Read only; safe to re-run.
create or replace function rpt_book_other_days(p_company uuid, p_from date, p_to date, p_branches boolean default false)
returns table(vdate date, company_code text, book_id uuid, book_name text, book_kind text,
              lines integer, received numeric, paid numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, p_branches);     -- access check
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 62 then raise exception 'Choose at most two months for the calendar'; end if;
  return query
  select p.post_date, c.code, la.id, la.name, la.kind,
         count(*)::integer,
         coalesce(sum(case when p.amount > 0 then p.amount end), 0)::numeric,
         coalesce(sum(case when p.amount < 0 then -p.amount end), 0)::numeric
    from postings p
    join companies c on c.id = p.company_id
    join ledger_accounts la on la.id = p.ledger_id
   where p.company_id in (select * from report_companies(p_company, p_branches))
     and p.post_date between p_from and p_to
     and p.source_type not in ('voucher', 'opening', 'opening_adj')
     and (la.kind = 'Bank' or exists (select 1 from account_heads ah where ah.head_key = 'cash' and ah.ledger_id = la.id))
   group by p.post_date, c.code, la.id, la.name, la.kind
   order by 1, la.name;
end $$;
revoke all on function rpt_book_other_days(uuid, date, date, boolean) from public;
grant execute on function rpt_book_other_days(uuid, date, date, boolean) to authenticated;
