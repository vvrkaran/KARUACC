-- 021: Dashboard calendar. One row per cash / bank voucher (= one book on one day) in a period:
-- the date, the book and its kind (Bank or not), the number of lines (entries) and the totals received / paid.
-- Read only; same access rules as the other reports (report_companies). Safe to re-run.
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
    left join voucher_lines l on l.voucher_id = v.id
   where v.company_id in (select * from report_companies(p_company, p_branches))
     and v.vdate between p_from and p_to
   group by v.vdate, v.id, c.code, v.header_ledger_id, hl.name, hl.kind
  having count(l.*) > 0
   order by v.vdate, hl.name;
end $$;
revoke all on function rpt_voucher_days(uuid, date, date, boolean) from public;
grant execute on function rpt_voucher_days(uuid, date, date, boolean) to authenticated;
