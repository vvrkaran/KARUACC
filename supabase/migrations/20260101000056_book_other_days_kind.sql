-- 056: (owner) the calendar must NOT show Cash / Bank book entries that come from LOANS or COLLECTIONS (they have their
-- own Loans / Coll. marks), but the book's balance (இருப்பு) still includes them. rpt_book_other_days (047) now says
-- which rows come from loans / collections (`loancoll`), so the calendar leaves those out of the entries count, the
-- books list and the Week view book cards, and still shows the book's இருப்பு on that day. Journals stay as before.
-- The Cash / Bank book screen is unchanged (its one "Other entries (loans, collections)" line keeps the day adding up).
-- Read only; safe to re-run.
drop function if exists rpt_book_other_days(uuid, date, date, boolean);
create or replace function rpt_book_other_days(p_company uuid, p_from date, p_to date, p_branches boolean default false)
returns table(vdate date, company_code text, book_id uuid, book_name text, book_kind text,
              lines integer, received numeric, paid numeric, loancoll boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, p_branches);     -- access check
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 62 then raise exception 'Choose at most two months for the calendar'; end if;
  return query
  select p.post_date, c.code, la.id, la.name, la.kind,
         count(*)::integer,
         coalesce(sum(case when p.amount > 0 then p.amount end), 0)::numeric,
         coalesce(sum(case when p.amount < 0 then -p.amount end), 0)::numeric,
         (p.source_type in ('loan', 'collection'))
    from postings p
    join companies c on c.id = p.company_id
    join ledger_accounts la on la.id = p.ledger_id
   where p.company_id in (select * from report_companies(p_company, p_branches))
     and p.post_date between p_from and p_to
     and p.source_type not in ('voucher', 'opening', 'opening_adj')
     and (la.kind = 'Bank' or exists (select 1 from account_heads ah where ah.head_key = 'cash' and ah.ledger_id = la.id))
   group by p.post_date, c.code, la.id, la.name, la.kind, (p.source_type in ('loan', 'collection'))
   order by 1, la.name;
end $$;
revoke all on function rpt_book_other_days(uuid, date, date, boolean) from public;
grant execute on function rpt_book_other_days(uuid, date, date, boolean) to authenticated;
