-- 020: Ledger report shows, for each line, the OTHER account and the book the voucher was raised under.
-- New keys on every rpt_ledger row (old keys unchanged):
--   vtype : 'cv' cash voucher, 'bv' bank voucher, 'jv' journal, else the source type (loan, opening ...)
--   book  : for a voucher, the cash / bank book (header account) name
--   contra: the other account. In a book's own ledger: the line's account. In any other account's ledger
--           for a voucher: the book. For journals / loans: the account on the other side
--           (or "<first> + N more" when there are several).
--   jno   : journal number
-- Read only. Safe to re-run.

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

  with x as (
    select po.*,
           -- rank among this account's lines in the same voucher with the same amount and narration (to pair them with voucher lines;
           -- such lines differ only in the account, so any order pairs every line once)
           row_number() over (partition by po.source_type, po.source_id, po.company_id, po.amount, coalesce(po.narration,'') order by po.created_at) as rk
      from report_postings(p_company, p_branches) po
     where po.ledger_id = p_ledger and po.post_date between p_from and p_to),
  y as (
    select x.*, v.id as vid, v.header_ledger_id as hid, hl.name as book, hl.kind as bkind, j.jno,
           case
             when v.id is not null and x.ledger_id <> v.header_ledger_id then hl.name
             when v.id is not null then
               (select la2.name from (select vl.ledger_id, row_number() over (order by vl.line_no) as rk
                                        from voucher_lines vl
                                       where vl.voucher_id = v.id
                                         and vl.direction = case when x.amount > 0 then 'IN' else 'OUT' end
                                         and vl.amount = abs(x.amount)
                                         and coalesce(vl.narration,'') = coalesce(x.narration,'')) q
                  join ledger_accounts la2 on la2.id = q.ledger_id where q.rk = x.rk)
             else
               (select case when count(distinct o.ledger_id) = 1 then min(ol.name)
                            when count(distinct o.ledger_id) > 1 then min(ol.name) || ' + ' || (count(distinct o.ledger_id) - 1) || ' more' end
                  from postings o join ledger_accounts ol on ol.id = o.ledger_id
                 where o.company_id = x.company_id and o.source_type = x.source_type and o.source_id = x.source_id
                   and o.ledger_id <> x.ledger_id and sign(o.amount) <> sign(x.amount))
           end as contra
      from x
      left join vouchers v on x.source_type = 'voucher' and v.id::text = x.source_id
      left join ledger_accounts hl on hl.id = v.header_ledger_id
      left join journals j on x.source_type = 'journal' and j.id::text = x.source_id)
  select coalesce(jsonb_agg(jsonb_build_object(
           'date', y.post_date, 'type', y.source_type, 'source_id', y.source_id,
           'ref', case y.source_type
                    when 'voucher' then 'Voucher - ' || coalesce(y.book, '')
                    when 'journal' then 'Journal ' || coalesce(y.jno::text, '')
                    when 'opening' then 'Opening balance'
                    when 'opening_adj' then 'Opening balance adjustment'
                    when 'loan' then 'Loan'
                    when 'collection' then 'Collection'
                    else y.source_type end,
           'vtype', case when y.source_type = 'voucher' then (case when y.bkind = 'Bank' then 'bv' else 'cv' end)
                         when y.source_type = 'journal' then 'jv' else y.source_type end,
           'book', y.book, 'contra', y.contra, 'jno', y.jno,
           'company', y.company_code, 'narration', y.narration,
           'dr', case when y.amount > 0 then y.amount else 0 end,
           'cr', case when y.amount < 0 then -y.amount else 0 end) order by y.post_date, y.created_at, y.source_id, y.rk), '[]'::jsonb),
         coalesce(sum(case when y.amount > 0 then y.amount else 0 end), 0),
         coalesce(sum(case when y.amount < 0 then -y.amount else 0 end), 0)
    into rws, d, c
    from y;

  return jsonb_build_object('ledger', jsonb_build_object('id', la.id, 'name', la.name, 'code', la.code, 'nature', la.nature, 'group', la.gname),
                            'opening', op, 'rows', rws, 'dr', d, 'cr', c, 'closing', op + d - c);
end $$;

grant execute on function rpt_ledger(uuid, uuid, date, date, boolean) to authenticated;
