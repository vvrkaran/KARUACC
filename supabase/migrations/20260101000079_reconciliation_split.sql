-- RECONCILIATION AND THE COMMON SPLIT (owner: "Reconciliation -> Common / Branch split voucher functionality is not
-- incorporated"). In a Common company every Cash / Bank book line carries its branch split (migration 058). Reconciliation
-- sent the old split back unchanged, so a changed amount was refused ("the branch split adds up to ...") and a changed A/C
-- head left the branches on the old head; in a branch the lines written by the Common split looked editable.
-- ledger_edit_lines now also returns, for a book line: splits, old_link, header_id (the book's account), common (the line was
-- written by the Common company's split: read only here) and day_unsplit (other lines of that Common day still to be split,
-- which stop the day from being saved). edit_voucher_lines accepts a new split for a line ('splits'); save_voucher checks it.
-- Safe to re-run.
create or replace function ledger_edit_lines(p_company uuid, p_ledger uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ys date; la record; op numeric; rws jsonb;
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if ws_of_ledger(p_ledger) is distinct from current_ws() then raise exception 'Account not found'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  select l.id, l.name, l.kind, l.nature into la from ledger_accounts l where l.id = p_ledger;
  if not found then raise exception 'Account not found'; end if;
  ys := report_year_start(p_company, p_from);

  select coalesce(sum(po.amount), 0) into op
    from report_postings(p_company, false) po
   where po.ledger_id = p_ledger
     and (po.post_date < p_from or (po.post_date = p_from and po.source_type in ('opening','opening_adj')))
     and (la.nature not in ('Income','Expense') or po.post_date >= ys);

  with vrows as (
    -- a book line: in this book's own ledger the head is the line's account; in the head's ledger the book is the other side
    select v.vdate as d, 0 as grp, v.id as voucher_id, v.version, vl.line_no, vl.ledger_id as head_id, hl.name as head,
           bl.name as book, v.mode as vmode, vl.narration, vl.direction, vl.amount as lamt, vl.bill_path,
           vl.splits, vl.old_link, v.header_ledger_id as header_id, (vl.common_voucher is not null) as common,
           (select count(*) from voucher_lines o where o.voucher_id = v.id and o.line_no <> vl.line_no and o.common_voucher is null
               and o.old_link is null and (o.splits is null or jsonb_array_length(o.splits) = 0)
               and exists (select 1 from companies c where c.id = v.company_id and c.company_type = 'COMMON'))::integer as day_unsplit,
           (v.header_ledger_id = p_ledger) as own,
           case when (v.header_ledger_id = p_ledger) = (vl.direction = 'IN') then vl.amount else 0 end as dr,
           case when (v.header_ledger_id = p_ledger) = (vl.direction = 'IN') then 0 else vl.amount end as cr,
           v.created_at as t
      from vouchers v
      join voucher_lines vl on vl.voucher_id = v.id
      join ledger_accounts hl on hl.id = vl.ledger_id
      join ledger_accounts bl on bl.id = v.header_ledger_id
     where v.company_id = p_company and v.vdate between p_from and p_to
       and (v.header_ledger_id = p_ledger or vl.ledger_id = p_ledger)),
  orows as (
    -- everything else on this account (read-only here)
    select po.post_date as d, 1 as grp, po.source_type, po.source_id, po.narration, po.amount, po.created_at as t,
           (select case when count(distinct o.ledger_id) = 1 then min(ol.name)
                        when count(distinct o.ledger_id) > 1 then min(ol.name) || ' + ' || (count(distinct o.ledger_id) - 1) || ' more' end
              from postings o join ledger_accounts ol on ol.id = o.ledger_id
             where o.company_id = po.company_id and o.source_type = po.source_type and o.source_id = po.source_id
               and o.ledger_id <> po.ledger_id and sign(o.amount) <> sign(po.amount)) as contra,
           (select j.jno from journals j where po.source_type = 'journal' and j.id::text = po.source_id) as jno
      from report_postings(p_company, false) po
     where po.ledger_id = p_ledger and po.post_date between p_from and p_to and po.source_type <> 'voucher'
       and not (po.post_date = p_from and po.source_type in ('opening','opening_adj')))
  select coalesce(jsonb_agg(r.j order by r.d, r.grp, r.t, r.ln), '[]'::jsonb) into rws
    from (select d, grp, t, line_no as ln, jsonb_build_object('date', d, 'kind', 'voucher', 'voucher_id', voucher_id, 'version', version,
                 'line_no', line_no, 'head_id', head_id, 'head', head, 'book', book, 'vtype', case when vmode = 'BANK' then 'bv' else 'cv' end,
                 'narration', narration, 'dr', dr, 'cr', cr,
                 'own', own, 'direction', direction, 'amount', lamt, 'bill_path', bill_path,
                 'splits', splits, 'old_link', old_link, 'header_id', header_id, 'common', common, 'day_unsplit', day_unsplit) as j from vrows
          union all
          select d, grp, t, 0, jsonb_build_object('date', d, 'kind', source_type, 'source_id', source_id,
                 'book', case source_type when 'journal' then 'Journal ' || coalesce(jno::text, '') when 'loan' then 'Loan'
                                          when 'collection' then 'Collections' when 'opening' then 'Opening balance'
                                          when 'opening_adj' then 'Opening adjustment' else source_type end,
                 'head', contra, 'narration', narration,
                 'dr', case when amount > 0 then amount else 0 end, 'cr', case when amount < 0 then -amount else 0 end) from orows) r;

  return jsonb_build_object('ledger', jsonb_build_object('id', la.id, 'name', la.name, 'kind', la.kind), 'opening', op, 'rows', rws);
end $$;
revoke execute on function ledger_edit_lines(uuid, uuid, date, date) from public;
grant execute on function ledger_edit_lines(uuid, uuid, date, date) to authenticated;

create or replace function edit_voucher_lines(p_voucher uuid, p_version integer, p_changes jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare v record; lines jsonb; bad integer; nv integer;
begin
  select * into v from vouchers where id = p_voucher;
  if not found then raise exception 'This entry is no longer in the book. Load the ledger again.'; end if;
  if not can_access_company(v.company_id) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if v.version <> coalesce(p_version, 0) then raise exception 'This day''s book was changed by someone else. Load the ledger again.'; end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' then raise exception 'Nothing to change'; end if;
  select count(*) into bad from jsonb_array_elements(p_changes) c
   where not exists (select 1 from voucher_lines vl where vl.voucher_id = v.id and vl.line_no = (c->>'line_no')::int);
  if bad > 0 then raise exception 'A line is no longer in the book. Load the ledger again.'; end if;
  if exists (select 1 from jsonb_array_elements(p_changes) c join voucher_lines vl on vl.voucher_id = v.id and vl.line_no = (c->>'line_no')::int
              where vl.common_voucher is not null) then
    raise exception 'This line comes from the Common company''s Cash / Bank book (its branch split). Change it there.'; end if;
  if exists (select 1 from jsonb_array_elements(p_changes) c where c ? 'splits' and jsonb_typeof(c->'splits') <> 'array') then
    raise exception 'The branch split must be a list'; end if;
  if exists (select 1 from jsonb_array_elements(p_changes) c where c ? 'direction' and c->>'direction' not in ('IN','OUT')) then
    raise exception 'Dr / Cr must be IN or OUT'; end if;
  if exists (select 1 from jsonb_array_elements(p_changes) c where c ? 'amount'
              and (jsonb_typeof(c->'amount') <> 'number' or (c->>'amount')::numeric <= 0 or round((c->>'amount')::numeric, 2) <> (c->>'amount')::numeric)) then
    raise exception 'An amount must be more than 0, with at most 2 decimals'; end if;

  select jsonb_agg(jsonb_build_object(
           'direction', case when c ? 'direction' then c->>'direction' else vl.direction end,
           'ledger_id', coalesce(nullif(c->>'ledger_id', ''), vl.ledger_id::text),
           'amount', case when c ? 'amount' then (c->>'amount')::numeric else vl.amount end,
           'narration', case when c ? 'narration' then c->>'narration' else vl.narration end,
           'bill_path', case when c ? 'bill_path' then nullif(c->>'bill_path', '') else vl.bill_path end,
           'splits', case when c ? 'splits' then c->'splits' else vl.splits end, 'old_link', vl.old_link) order by vl.line_no)
    into lines
    from voucher_lines vl
    left join lateral (select x as c from jsonb_array_elements(p_changes) x where (x->>'line_no')::int = vl.line_no limit 1) ch on true
   where vl.voucher_id = v.id and vl.common_voucher is null;

  perform save_voucher(v.company_id, v.vdate, v.header_ledger_id, v.mode, coalesce(lines, '[]'), v.version);
  select version into nv from vouchers where id = v.id;
  return nv;
end $$;
revoke execute on function edit_voucher_lines(uuid, integer, jsonb) from public;
grant execute on function edit_voucher_lines(uuid, integer, jsonb) to authenticated;
