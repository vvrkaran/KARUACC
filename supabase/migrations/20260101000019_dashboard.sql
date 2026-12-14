-- 019: Dashboard (Balance Sheet / Working Capital / Profit & Loss -> groups -> accounts -> ledger -> voucher).
-- * rpt_ledger now also returns each line's source_id, so a ledger line can open the entry behind it.
-- * rpt_entry(company, branches, source type, source id): every line of ONE entry (voucher, journal, loan,
--   opening ...) with account names; for a cash / bank voucher also the book and its lines with narration and bill.
-- Read only. Same access rules as the other reports (report_companies). Safe to re-run.

create or replace function rpt_ledger(p_company uuid, p_ledger uuid, p_from date, p_to date, p_branches boolean default false)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ys date; la record; op numeric; rws jsonb; d numeric; c numeric;
begin
  perform 1 from report_companies(p_company, p_branches);
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  select l.id, l.name, l.code, l.nature, g.name as gname into la
    from ledger_accounts l left join account_groups g on g.id = l.group_id where l.id = p_ledger;
  if not found then raise exception 'Account not found'; end if;
  ys := report_year_start(p_company, p_from);

  select coalesce(sum(po.amount), 0) into op
    from report_postings(p_company, p_branches) po
   where po.ledger_id = p_ledger and po.post_date < p_from
     and (la.nature not in ('Income','Expense') or po.post_date >= ys);

  select coalesce(jsonb_agg(jsonb_build_object(
           'date', x.post_date, 'type', x.source_type, 'source_id', x.source_id, 'ref', x.ref, 'company', x.company_code,
           'narration', x.narration, 'dr', case when x.amount > 0 then x.amount else 0 end,
           'cr', case when x.amount < 0 then -x.amount else 0 end) order by x.post_date, x.created_at, x.source_id), '[]'::jsonb),
         coalesce(sum(case when x.amount > 0 then x.amount else 0 end), 0),
         coalesce(sum(case when x.amount < 0 then -x.amount else 0 end), 0)
    into rws, d, c
    from (select po.*,
                 case po.source_type
                   when 'voucher' then 'Voucher - ' || coalesce((select hl.name from vouchers v join ledger_accounts hl on hl.id = v.header_ledger_id where v.id::text = po.source_id), '')
                   when 'journal' then 'Journal ' || coalesce((select j.jno::text from journals j where j.id::text = po.source_id), '')
                   when 'opening' then 'Opening balance'
                   when 'opening_adj' then 'Opening balance adjustment'
                   when 'loan' then 'Loan'
                   when 'collection' then 'Collection'
                   else po.source_type end as ref
            from report_postings(p_company, p_branches) po
           where po.ledger_id = p_ledger and po.post_date between p_from and p_to) x;

  return jsonb_build_object('ledger', jsonb_build_object('id', la.id, 'name', la.name, 'code', la.code, 'nature', la.nature, 'group', la.gname),
                            'opening', op, 'rows', rws, 'dr', d, 'cr', c, 'closing', op + d - c);
end $$;

-- one entry, all its lines
create or replace function rpt_entry(p_company uuid, p_branches boolean, p_source_type text, p_source_id text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare rws jsonb; n integer; v record; vl jsonb; ref text; jn text; ln bigint;
begin
  perform 1 from report_companies(p_company, p_branches);     -- access check
  select coalesce(jsonb_agg(jsonb_build_object(
           'date', po.post_date, 'company', po.company_code, 'ledger_id', po.ledger_id, 'ledger_name', la.name,
           'narration', po.narration, 'dr', case when po.amount > 0 then po.amount else 0 end,
           'cr', case when po.amount < 0 then -po.amount else 0 end)
           order by po.company_code, po.post_date, (po.amount < 0), la.name), '[]'::jsonb), count(*)
    into rws, n
    from (select * from report_postings(p_company, p_branches) x
           where x.source_type = p_source_type and x.source_id = p_source_id limit 1000) po
    join ledger_accounts la on la.id = po.ledger_id;
  if n = 0 then raise exception 'This entry was not found (it may have been changed or deleted)'; end if;

  ref := case p_source_type when 'voucher' then 'Voucher' when 'journal' then 'Journal'
           when 'opening' then 'Opening balance' when 'opening_adj' then 'Opening balance adjustment'
           when 'loan' then 'Loan' when 'collection' then 'Collection' else p_source_type end;

  if p_source_type = 'voucher' then
    select vo.id, vo.company_id, c.code as company_code, vo.vdate, vo.header_ledger_id, hl.name as header_name, hl.kind as header_kind
      into v
      from vouchers vo join ledger_accounts hl on hl.id = vo.header_ledger_id join companies c on c.id = vo.company_id
     where vo.id::text = p_source_id and vo.company_id in (select * from report_companies(p_company, p_branches));
    if found then
      select coalesce(jsonb_agg(jsonb_build_object('line_no', l.line_no, 'direction', l.direction, 'ledger_id', l.ledger_id,
               'ledger_name', la.name, 'amount', l.amount, 'narration', l.narration, 'bill_path', l.bill_path) order by l.line_no), '[]'::jsonb)
        into vl from voucher_lines l join ledger_accounts la on la.id = l.ledger_id where l.voucher_id = v.id;
      return jsonb_build_object('type', p_source_type, 'ref', 'Voucher - ' || v.header_name, 'rows', rws,
        'voucher', jsonb_build_object('company_id', v.company_id, 'company', v.company_code, 'date', v.vdate,
          'book_id', v.header_ledger_id, 'book', v.header_name, 'book_kind', v.header_kind, 'lines', vl));
    end if;
  elsif p_source_type = 'journal' then
    select j.jno, j.narration into ln, jn from journals j where j.id::text = p_source_id;
    if found then ref := 'Journal ' || ln; end if;
  elsif p_source_type = 'loan' then
    select l.loan_no into ln from loans l where l.id::text = p_source_id;
    if found then ref := 'Loan No. ' || ln; end if;
  end if;
  return jsonb_build_object('type', p_source_type, 'ref', ref, 'narration', jn, 'rows', rws);
end $$;

grant execute on function rpt_ledger(uuid, uuid, date, date, boolean) to authenticated;
revoke all on function rpt_entry(uuid, boolean, text, text) from public;
grant execute on function rpt_entry(uuid, boolean, text, text) to authenticated;
