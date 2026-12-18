-- COMMON VOUCHER (owner: "common voucher ... enter cashbook -> A/C head -> Click -> will show split of its branches. Post
-- this in all the companies (Common / Branch)"; old DOS: menu "Common Vouchers", LEDGER VTYPE '#' lines in the Common site and
-- VTYPE '+' lines in the branch sites, linked by date + TRNO + SNO).
-- * In a COMMON company's CASH and BANK books EVERY line is split to the branches (owner: "Every line must be split"; the book
--   side is the same book everywhere: Cash, or the same bank account (owner: "apply the same logic for Bank books too"); per split the user picks the branch, the branch's A/C head and the amount; the split total must equal
--   the line). The split is kept on the Common line (voucher_lines.splits = [{company_id, ledger_id, amount}]).
-- * Saving the Common day writes each split as a real line in that BRANCH's same book (Cash or that bank) on the same date
--   (voucher_lines.common_voucher = the Common day, common_line = the Common line's number) and posts that branch day
--   again: Cash / the bank and the chosen head, in the branch's own books. Those lines are read only in the branch (change them in the
--   Common company's Cash / Bank book); a save of the branch day keeps them.
-- * Exceptions to "every line is split": the full import (app.import) and the imported loan / collection lines
--   (old_link) of the Common company, which the branches already hold as their own lines.
-- * Fix for migration 057: removing an imported loan's old lines from a branch day that has other lines too posted that
--   branch day from the Common company, which repost_source refused; it is allowed now while app.branch_voucher is on.
-- Safe to re-run.

alter table voucher_lines add column if not exists splits jsonb;
alter table voucher_lines add column if not exists common_voucher uuid;
alter table voucher_lines add column if not exists common_line integer;
create index if not exists voucher_lines_common_idx on voucher_lines (common_voucher) where common_voucher is not null;

create or replace function repost_source(
  p_work_company uuid, p_source_type text, p_source_id text, p_date date, p_lines jsonb
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record; l jsonb; v_company uuid; v_type text; v_name text; v_parent uuid; n integer := 0; bad record; v_ledger_ok boolean;
begin
  if not has_role(array['admin','manager','agent']) then
    raise exception 'You are not allowed to post entries' using errcode = '42501';
  end if;
  if not can_access_company(p_work_company) then
    raise exception 'You do not have access to this company' using errcode = '42501';
  end if;
  perform assert_company_feature(p_work_company,
          case when p_source_type in ('loan','collection') then p_source_type else 'voucher' end);

  -- (migration 052) a loan edited by save_loan_edit when it is dated before the current financial year: the loan
  -- and its dues change, the books do NOT (owner: "no a/c posting - old financial year"); what it posted before stays
  if p_source_type = 'loan' and coalesce(current_setting('app.loan_nopost', true), '') = 'on' then return 0; end if;

  -- what this source posted before must still be changeable (period lock + financial year status)
  for r in select distinct company_id, post_date from postings
           where source_type = p_source_type and source_id = p_source_id loop
    if p_source_type not in ('opening','opening_adj') then      -- opening balances may be corrected in any year (admin / manager only)
      perform assert_not_locked(r.company_id, r.post_date);
      perform assert_year_postable(r.company_id, r.post_date);
    end if;
  end loop;

  create temp table if not exists _new_lines (company_id uuid, ledger_id uuid, amount numeric(14,2), narration text, fy_id uuid) on commit drop;
  truncate _new_lines;
  for l in select * from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
    select active into v_ledger_ok from ledger_accounts where id = (l->>'ledger_id')::uuid;
    if v_ledger_ok is null or not v_ledger_ok then
      raise exception 'Ledger account % not found or inactive', l->>'ledger_id';
    end if;
    if (l->>'amount')::numeric = 0 then continue; end if;
    v_company := coalesce((l->>'company_id')::uuid, p_work_company);
    select company_type, name, parent_id into v_type, v_name, v_parent from companies where id = v_company and active;
    if v_type is null then raise exception 'Company not found or inactive'; end if;
    -- only loans and collections may post into the branches of the working company
    -- (migration 058) a Cash / Bank book day of a BRANCH rebuilt by the Common company (its common voucher split, or an
    -- imported loan's old lines removed): only while app.branch_voucher is on, only into a branch of the working company
    if p_source_type = 'voucher' and v_company <> p_work_company and coalesce(current_setting('app.branch_voucher', true), '') = 'on'
       and v_parent = p_work_company and v_type = 'BRANCH' then
      null;
    elsif p_source_type not in ('loan','collection') and v_company <> p_work_company then
      raise exception 'A % can only post to the company it is raised in', p_source_type;
    end if;
    if p_source_type in ('loan','collection') and v_company <> p_work_company and v_parent is distinct from p_work_company then
      raise exception '"%" is not the company you are working in or one of its branches, so it cannot take a % posting', v_name, p_source_type;
    end if;
    insert into _new_lines (company_id, ledger_id, amount, narration)
      values (v_company, (l->>'ledger_id')::uuid, (l->>'amount')::numeric, l->>'narration');
  end loop;

  -- opening balances (typed in, corrected, or carried forward) may be out of balance when the books themselves are;
  -- the reports show the difference on its own line. Every other entry must balance.
  if p_source_type not in ('opening','opening_adj') then
    for bad in select company_id, sum(amount) s from _new_lines group by company_id having sum(amount) <> 0 loop
      raise exception 'Entries do not balance (difference %). Debits must equal credits.', bad.s;
    end loop;
  end if;

  for r in select distinct company_id from _new_lines loop
    if p_source_type in ('opening','opening_adj') then
      update _new_lines set fy_id = (select y.id from financial_years y where y.company_id = r.company_id and p_date between y.start_date and y.end_date)
       where company_id = r.company_id;
      if exists (select 1 from _new_lines where company_id = r.company_id and fy_id is null) then
        raise exception 'No financial year covers %', to_char(p_date,'DD/MM/YYYY');
      end if;
    else
      perform assert_not_locked(r.company_id, p_date);
      update _new_lines set fy_id = assert_year_postable(r.company_id, p_date) where company_id = r.company_id;
    end if;
  end loop;

  delete from postings where source_type = p_source_type and source_id = p_source_id;
  insert into postings (company_id, ledger_id, post_date, amount, source_type, source_id, narration, created_by, fy_id)
    select company_id, ledger_id, p_date, amount, p_source_type, p_source_id, narration, auth.uid(), fy_id from _new_lines;
  get diagnostics n = row_count;
  return n;
end $$;


-- the postings of one book day from its lines (in company p_company, which is the day's own company)
create or replace function voucher_plines(p_vid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by k), '[]') from (
    select l.line_no * 2 k, jsonb_build_object('company_id', v.company_id, 'ledger_id', v.header_ledger_id,
             'amount', case when l.direction = 'IN' then l.amount else -l.amount end, 'narration', l.narration) x
      from voucher_lines l join vouchers v on v.id = l.voucher_id where l.voucher_id = p_vid
    union all
    select l.line_no * 2 + 1, jsonb_build_object('company_id', v.company_id, 'ledger_id', l.ledger_id,
             'amount', case when l.direction = 'IN' then -l.amount else l.amount end, 'narration', l.narration)
      from voucher_lines l join vouchers v on v.id = l.voucher_id where l.voucher_id = p_vid) q;
$$;
revoke all on function voucher_plines(uuid) from public;
revoke all on function voucher_plines(uuid) from authenticated;

-- post some book days again (the Common company p_work or its branches); a day left with no lines goes
create or replace function voucher_repost_days(p_work uuid, p_vids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare b record;
begin
  perform set_config('app.branch_voucher', 'on', true);
  for b in select id, vdate from vouchers where id = any(coalesce(p_vids, '{}')) loop
    if not exists (select 1 from voucher_lines where voucher_id = b.id) then
      perform repost_source(p_work, 'voucher', b.id::text, b.vdate, '[]'::jsonb);
      delete from vouchers where id = b.id;
    else
      perform repost_source(p_work, 'voucher', b.id::text, b.vdate, voucher_plines(b.id));
      update vouchers set version = version + 1, updated_by = auth.uid(), updated_at = now() where id = b.id;
    end if;
  end loop;
  perform set_config('app.branch_voucher', '', true);
end $$;
revoke all on function voucher_repost_days(uuid, uuid[]) from public;
revoke all on function voucher_repost_days(uuid, uuid[]) from authenticated;

-- write the branch lines of one Common day again from its splits (call it after the Common lines are saved;
-- with the Common lines already removed it only removes the branch lines)
create or replace function common_sync(p_company uuid, p_vid uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare v vouchers; cl record; s jsonb; bv uuid; nxt integer; aff uuid[]; n integer := 0;
begin
  select coalesce(array_agg(distinct voucher_id), '{}') into aff from voucher_lines where common_voucher = p_vid;
  delete from voucher_lines where common_voucher = p_vid;
  select * into v from vouchers where id = p_vid;
  if v.id is not null then
    for cl in select * from voucher_lines where voucher_id = p_vid and splits is not null order by line_no loop
      for s in select * from jsonb_array_elements(cl.splits) loop
        select id into bv from vouchers where company_id = (s->>'company_id')::uuid and vdate = v.vdate and header_ledger_id = v.header_ledger_id;
        if bv is null then
          insert into vouchers (company_id, vdate, header_ledger_id, mode, created_by, updated_by)
            values ((s->>'company_id')::uuid, v.vdate, v.header_ledger_id, v.mode, auth.uid(), auth.uid()) returning id into bv;
        end if;
        select coalesce(max(line_no), 0) + 1 into nxt from voucher_lines where voucher_id = bv;
        insert into voucher_lines (voucher_id, line_no, direction, ledger_id, amount, narration, common_voucher, common_line)
          values (bv, nxt, cl.direction, (s->>'ledger_id')::uuid, (s->>'amount')::numeric, cl.narration, p_vid, cl.line_no);
        aff := aff || bv; n := n + 1;
      end loop;
    end loop;
  end if;
  perform voucher_repost_days(p_company, aff);
  return n;
end $$;
revoke all on function common_sync(uuid, uuid) from public;
revoke all on function common_sync(uuid, uuid) from authenticated;

-- the split used last time with an account in this Common company (to start a new split from)
create or replace function common_last_split(p_company uuid, p_ledger uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  return (select l.splits from voucher_lines l join vouchers v on v.id = l.voucher_id
           where v.company_id = p_company and l.ledger_id = p_ledger and l.splits is not null
           order by v.vdate desc, l.line_no desc limit 1);
end $$;
revoke all on function common_last_split(uuid, uuid) from public;
grant execute on function common_last_split(uuid, uuid) to authenticated;

create or replace function voucher_context(p_company uuid, p_date date, p_header uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare vid uuid; ver integer; opening numeric := 0; other numeric := 0; lines jsonb := '[]';
begin
  if not can_access_company(p_company) then
    raise exception 'You do not have access to this company' using errcode = '42501';
  end if;
  select id, version into vid, ver from vouchers where company_id = p_company and vdate = p_date and header_ledger_id = p_header;
  select coalesce(sum(amount),0) into opening from postings
    where company_id = p_company and ledger_id = p_header and post_date < p_date;
  select coalesce(sum(amount),0) into other from postings
    where company_id = p_company and ledger_id = p_header and post_date = p_date
      and not (source_type = 'voucher' and source_id = coalesce(vid::text,''));
  if vid is not null then
    select coalesce(jsonb_agg(jsonb_build_object('direction',direction,'ledger_id',ledger_id,'amount',amount,'narration',narration,'bill_path',bill_path,
             'splits', splits, 'common_voucher', common_voucher, 'common_line', common_line, 'old_link', old_link) order by line_no),'[]')
      into lines from voucher_lines where voucher_id = vid;
  end if;
  return jsonb_build_object('voucher_id', vid, 'version', coalesce(ver,0), 'opening', opening, 'other', other, 'lines', lines);
end $$;

create or replace function save_voucher(p_company uuid, p_date date, p_header uuid, p_mode text, p_lines jsonb, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  vid uuid; ver integer; l jsonb; s jsonb; n integer := 0; amt numeric; v_kind text; cashled uuid; v_ok boolean;
  ctype text; need_split boolean; stot numeric; kept integer := 0; ulines jsonb := '[]'; has_split boolean;
begin
  if not has_role(array['admin','manager','agent']) then
    raise exception 'You are not allowed to save vouchers' using errcode = '42501';
  end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  perform assert_company_feature(p_company, 'voucher');

  -- the header account: Cash head, or an active Bank account
  if p_mode = 'CASH' then
    cashled := (get_heads(array['cash'])->>'cash')::uuid;
    if p_header <> cashled then raise exception 'For a Cash voucher the header must be the Cash account head'; end if;
  elsif p_mode = 'BANK' then
    select la.kind, la.active into v_kind, v_ok from ledger_accounts la where la.id = p_header;
    if v_kind is distinct from 'Bank' or not coalesce(v_ok,false) then raise exception 'Choose an active Bank account'; end if;
  else
    raise exception 'Mode must be CASH or BANK';
  end if;
  select company_type into ctype from companies where id = p_company;
  need_split := ctype = 'COMMON' and coalesce(current_setting('app.import', true), '') <> 'on';

  select id, version into vid, ver from vouchers
    where company_id = p_company and vdate = p_date and header_ledger_id = p_header for update;
  if (vid is null and coalesce(p_version,0) <> 0) or (vid is not null and ver <> coalesce(p_version,0)) then
    raise exception 'This voucher was changed by someone else. Reload it and try again.';
  end if;

  -- check the lines typed in this book (a line written by the Common company's split is kept as it is, never sent back)
  for l in select * from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
    if nullif(l->>'common_voucher', '') is not null then continue; end if;
    n := n + 1; ulines := ulines || jsonb_build_array(l);
    amt := (l->>'amount')::numeric;
    if amt is null or amt <= 0 then raise exception 'Line %: enter an amount', n; end if;
    if l->>'direction' not in ('IN','OUT') then raise exception 'Line %: enter the amount under Dr or Cr', n; end if;
    if (l->>'ledger_id') is null then raise exception 'Line %: choose the account (Particulars)', n; end if;
    if nullif(l->>'bill_path','') is not null and left(l->>'bill_path', 37) <> p_company::text || '/' then
      raise exception 'Line %: the attached bill does not belong to this company', n; end if;
    if (l->>'ledger_id')::uuid = p_header then raise exception 'Line %: the account cannot be the same as the cash/bank account', n; end if;
    has_split := jsonb_typeof(l->'splits') = 'array' and jsonb_array_length(l->'splits') > 0;
    if has_split then
      if ctype <> 'COMMON' then raise exception 'Line %: only a Common company''s Cash / Bank book line is split to the branches', n; end if;
      stot := 0;
      for s in select * from jsonb_array_elements(l->'splits') loop
        if not exists (select 1 from companies where id = (s->>'company_id')::uuid and parent_id = p_company and company_type = 'BRANCH' and active) then
          raise exception 'Line %: each split must go to a branch of this company', n; end if;
        if not exists (select 1 from ledger_accounts where id = (s->>'ledger_id')::uuid and active) then
          raise exception 'Line %: choose the A/C head of each branch split', n; end if;
        if (s->>'ledger_id')::uuid = p_header then raise exception 'Line %: a branch split cannot go to the book''s own account', n; end if;
        if coalesce((s->>'amount')::numeric, 0) <= 0 or round((s->>'amount')::numeric, 2) <> (s->>'amount')::numeric then
          raise exception 'Line %: enter the amount of each branch split', n; end if;
        stot := stot + (s->>'amount')::numeric;
      end loop;
      if stot <> amt then raise exception 'Line %: the branch split adds up to %, not the line amount %', n, stot, amt; end if;
    elsif need_split and not (vid is not null and nullif(l->>'old_link', '') is not null and exists (
             select 1 from voucher_lines x where x.voucher_id = vid and x.old_link = l->>'old_link' and x.ledger_id = (l->>'ledger_id')::uuid
                and x.amount = amt and x.direction = l->>'direction')) then
      raise exception 'Line %: split it to the branches (every Common Cash / Bank book line goes to the branches too)', n;
    end if;
  end loop;
  if vid is not null then select count(*) into kept from voucher_lines where voucher_id = vid and common_voucher is not null; end if;

  if n = 0 and kept = 0 then                       -- no lines: delete the voucher
    if vid is not null then
      perform repost_source(p_company, 'voucher', vid::text, p_date, '[]'::jsonb);
      delete from voucher_lines where voucher_id = vid;
      if ctype = 'COMMON' then perform common_sync(p_company, vid); end if;
      delete from vouchers where id = vid;
    end if;
    return voucher_context(p_company, p_date, p_header);
  end if;

  begin
    if vid is null then
      insert into vouchers(company_id, vdate, header_ledger_id, mode, created_by, updated_by)
        values (p_company, p_date, p_header, p_mode, auth.uid(), auth.uid()) returning id into vid;
    else
      update vouchers set version = version + 1, updated_by = auth.uid(), updated_at = now() where id = vid;
    end if;
  exception when unique_violation then
    raise exception 'This voucher was changed by someone else. Reload it and try again.';
  end;

  -- the typed lines first (1..n), then the lines from the Common company
  update voucher_lines set line_no = line_no + 100000 where voucher_id = vid and common_voucher is not null;
  delete from voucher_lines where voucher_id = vid and common_voucher is null;
  n := 0;
  for l in select * from jsonb_array_elements(ulines) loop
    n := n + 1;
    insert into voucher_lines(voucher_id, line_no, direction, ledger_id, amount, narration, bill_path, splits)
      values (vid, n, l->>'direction', (l->>'ledger_id')::uuid, (l->>'amount')::numeric, nullif(trim(coalesce(l->>'narration','')),''), nullif(l->>'bill_path',''),
              case when jsonb_typeof(l->'splits') = 'array' and jsonb_array_length(l->'splits') > 0 then l->'splits' end);
  end loop;
  update voucher_lines x set line_no = n + q.rn
    from (select id, row_number() over (order by line_no) rn from voucher_lines where voucher_id = vid and common_voucher is not null) q
   where x.id = q.id;

  -- post: replaces any earlier postings of this voucher; checks balance, period lock and financial year
  perform repost_source(p_company, 'voucher', vid::text, p_date, voucher_plines(vid));
  if ctype = 'COMMON' then perform common_sync(p_company, vid); end if;
  return voucher_context(p_company, p_date, p_header);
end $$;

-- Reconciliation: a line written by the Common company's split is changed in the Common company's Cash / Bank book only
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
           'splits', vl.splits, 'old_link', vl.old_link) order by vl.line_no)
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

-- migration 057's helper, now posting a branch day through voucher_repost_days (allowed into the branches)
create or replace function drop_import_links(p_work uuid, p_links text[]) returns integer
language plpgsql security definer set search_path = public as $$
declare vo record; n integer := 0; k integer; aff uuid[] := '{}';
begin
  if p_links is null or cardinality(p_links) = 0 then return 0; end if;
  for vo in select distinct v.id
              from vouchers v join voucher_lines l on l.voucher_id = v.id
             where l.old_link = any(p_links)
               and (v.company_id = p_work or v.company_id in (select id from companies where parent_id = p_work)) loop
    delete from voucher_lines where voucher_id = vo.id and old_link = any(p_links);
    get diagnostics k = row_count; n := n + k;
    delete from voucher_link_stash where tx = txid_current() and voucher_id = vo.id and old_link = any(p_links);
    aff := aff || vo.id;
  end loop;
  perform voucher_repost_days(p_work, aff);
  return n;
end $$;
revoke all on function drop_import_links(uuid, text[]) from public;
revoke all on function drop_import_links(uuid, text[]) from authenticated;

-- the accounts import: the old Common voucher lines (VTYPE '#') come with their branch split (VTYPE '+'), which then
-- become the branch lines; other old lines need no split (app.import); a day may already exist (made by a split)
create or replace function import_accounts_vouchers(p_company uuid, p_vouchers jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare v jsonb; n integer := 0; ver integer;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can import' using errcode = '42501'; end if;
  perform set_config('app.import', 'on', true);
  for v in select * from jsonb_array_elements(p_vouchers) loop
    select version into ver from vouchers where company_id = p_company and vdate = (v->>'date')::date and header_ledger_id = (v->>'header')::uuid;
    begin
      perform save_voucher(p_company, (v->>'date')::date, (v->>'header')::uuid, v->>'mode', v->'lines', coalesce(ver, 0));
    exception when others then
      raise exception 'Voucher of % (%): %', to_char((v->>'date')::date, 'DD/MM/YYYY'), v->>'book', sqlerrm;
    end;
    -- save_voucher numbers the typed lines 1..n in the order sent
    update voucher_lines vl set old_link = nullif(v->'lines'->(vl.line_no - 1)->>'old_link', '')
      from vouchers vo
     where vo.id = vl.voucher_id and vo.company_id = p_company and vo.vdate = (v->>'date')::date and vo.header_ledger_id = (v->>'header')::uuid
       and vl.common_voucher is null and nullif(v->'lines'->(vl.line_no - 1)->>'old_link', '') is not null;
    n := n + 1;
  end loop;
  perform set_config('app.import', '', true);
  return n;
end $$;

-- Bank statement import: the day's lines are merged with the new ones and saved through save_voucher. The branch lines
-- written by the Common company stay out of that list (save_voucher keeps them), and the splits and old links of the
-- existing lines go along. In a COMMON company each new line is split like the last line with that A/C head (scaled to
-- its amount, the last branch takes the rounding); a head never split before is refused (split it once in the Bank book).
create or replace function bank_import_post(p_company uuid, p_ledger uuid, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d date; vid uuid; ver integer; merged jsonb; n integer := 0; days integer := 0; x jsonb; ctype text;
  last jsonb; ltot numeric; amt numeric; sp jsonb; s jsonb; i integer; rest numeric; a numeric; newl jsonb;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to import bank statements' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if not exists (select 1 from ledger_accounts where id = p_ledger and kind = 'Bank' and active) then
    raise exception 'Choose an active Bank account'; end if;
  select company_type into ctype from companies where id = p_company;
  for d in select distinct (y->>'date')::date from jsonb_array_elements(p_lines) y order by 1 loop
    select v.id, v.version into vid, ver from vouchers v where v.company_id = p_company and v.vdate = d and v.header_ledger_id = p_ledger;
    -- the lines already in that day's voucher (not the Common company's branch lines), then the new ones
    select coalesce(jsonb_agg(jsonb_build_object('direction', l.direction, 'ledger_id', l.ledger_id, 'amount', l.amount,
                    'narration', l.narration, 'bill_path', l.bill_path, 'splits', l.splits, 'old_link', l.old_link) order by l.line_no), '[]'::jsonb)
      into merged from voucher_lines l where l.voucher_id = vid and l.common_voucher is null;
    for x in select y from jsonb_array_elements(p_lines) y where (y->>'date')::date = d loop
      amt := (x->>'amount')::numeric;
      newl := jsonb_build_object('direction', x->>'direction', 'ledger_id', x->>'ledger_id', 'amount', amt,
                'narration', nullif(left(trim(coalesce(x->>'narration','')), 300), ''));
      if ctype = 'COMMON' and amt > 0 then
        select l.splits into last from voucher_lines l join vouchers v on v.id = l.voucher_id
          where v.company_id = p_company and l.ledger_id = (x->>'ledger_id')::uuid and l.splits is not null
          order by v.vdate desc, l.line_no desc limit 1;
        if last is null then
          raise exception '%: % has never been split to the branches. Enter one such line in the Bank book with its split first, then import.',
            to_char(d, 'DD/MM/YYYY'), coalesce((select name from ledger_accounts where id = (x->>'ledger_id')::uuid), 'This A/C head');
        end if;
        select sum((e->>'amount')::numeric) into ltot from jsonb_array_elements(last) e;
        sp := '[]'; rest := amt; i := 0;
        for s in select * from jsonb_array_elements(last) loop
          i := i + 1;
          a := case when i = jsonb_array_length(last) then rest else round(amt * (s->>'amount')::numeric / ltot, 2) end;
          rest := rest - a;
          if a > 0 then sp := sp || jsonb_build_array(jsonb_build_object('company_id', s->>'company_id', 'ledger_id', s->>'ledger_id', 'amount', a)); end if;
        end loop;
        newl := newl || jsonb_build_object('splits', sp);
      end if;
      merged := merged || jsonb_build_array(newl);
    end loop;
    begin
      perform save_voucher(p_company, d, p_ledger, 'BANK', merged, coalesce(ver, 0));
    exception when others then
      raise exception '%: %', to_char(d, 'DD/MM/YYYY'), sqlerrm;
    end;
    insert into bank_import_lines(company_id, ledger_id, fingerprint, line_date, imported_by)
      select p_company, p_ledger, y->>'fingerprint', d, auth.uid() from jsonb_array_elements(p_lines) y
       where (y->>'date')::date = d and nullif(y->>'fingerprint','') is not null
      on conflict do nothing;
    n := n + (select count(*) from jsonb_array_elements(p_lines) y where (y->>'date')::date = d);
    days := days + 1;
  end loop;
  return jsonb_build_object('lines', n, 'days', days);
end $$;
