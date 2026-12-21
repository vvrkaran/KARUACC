-- Migration 081: the MODE OF EACH COLLECTION and two Collections settings (owner: "Remove A/C selection in Collections -
-- make it an optional setting (Always Cash / Multiple selection). Instead I need a flag Cash / RTGS / Cheque / GPay
-- (simple). It should show totals at the bottom (app setting Line totals, Mode totals)"; chose "Always Cash + Mode flag").
-- 1. collections.pay_mode CASH (default) / RTGS / CHEQUE / GPAY: a LABEL per line for the totals only; it changes no posting
--    (the line still posts to its ledger: the Cash head, or a bank book when "Multiple selection" is on).
-- 2. save_collections (as in migration 077) saves pay_mode (missing = CASH) and logs a changed mode in 'Collection lines'.
-- 3. collection_context (as in migration 051) returns each line's pay_mode.
-- 4. App settings 'collpay' cash (default: no Paid in column, every line to Cash) / multi (Cash or a bank book per line)
--    and 'colltot' line (default: totals per Line) / mode (totals per Mode). Safe to run more than once.

alter table collections add column if not exists pay_mode text not null default 'CASH';
alter table collections drop constraint if exists collections_pay_mode_chk;
alter table collections add constraint collections_pay_mode_chk check (pay_mode in ('CASH', 'RTGS', 'CHEQUE', 'GPAY'));

-- the word shown for a mode in the activity log
create or replace function act_pm(p text) returns text language sql immutable as $$
  select case p when 'CASH' then 'Cash' when 'RTGS' then 'RTGS' when 'CHEQUE' then 'Cheque' when 'GPAY' then 'GPay' else p end
$$;

create or replace function save_collections(p_company uuid, p_date date, p_lines jsonb, p_version integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  co record; heads jsonb; l jsonb; i integer := 0; ln record; ver integer; lines jsonb; nar text; n integer;
  ch record; nch integer; k integer; part numeric; used numeric; affected uuid[];
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to enter collections' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  perform assert_company_feature(p_company, 'collection');
  select * into co from companies where id = p_company and active;
  if p_date is null then raise exception 'Enter the date'; end if;

  select version into ver from collection_days where company_id = p_company and coll_date = p_date for update;
  if coalesce(ver, 0) <> coalesce(p_version, 0) then raise exception 'These collections were changed by someone else. Open the day again and redo your change.'; end if;

  heads := get_heads(array['cash','collections']);
  select array_agg(distinct loan_id) into affected from collections where company_id = p_company and coll_date = p_date;

  -- ----- check every line -----
  if to_regclass('pg_temp._coll') is not null then drop table _coll; end if;   -- an older session copy without pay_mode
  create temp table _coll (n integer, loan uuid, party uuid, amount numeric, ledger uuid, nar text, pm text) on commit drop;
  truncate _coll;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    i := i + 1;
    select lo.*, p.name pname into ln from loans lo join parties p on p.id = lo.party_id
     where lo.id = (l->>'loan_id')::uuid and lo.company_id = p_company and lo.parent_id is null;
    if not found then raise exception 'Line %: choose the loan', i; end if;
    if (l->>'party_id') is not null and (l->>'party_id')::uuid <> ln.party_id then raise exception 'Line %: loan % is not this customer''s loan', i, ln.loan_no; end if;
    if coalesce((l->>'amount')::numeric, 0) <= 0 then raise exception 'Line %: enter the amount', i; end if;
    if (l->>'amount')::numeric <> trunc((l->>'amount')::numeric) then raise exception 'Line %: whole rupees only', i; end if;
    if ln.loan_date > p_date then raise exception 'Line %: loan % is dated %, after this day', i, ln.loan_no, to_char(ln.loan_date, 'DD/MM/YYYY'); end if;
    if (l->>'ledger_id')::uuid is distinct from (heads->>'cash')::uuid
       and not exists (select 1 from ledger_accounts where id = (l->>'ledger_id')::uuid and kind = 'Bank' and active) then
      raise exception 'Line %: choose Cash or a bank book', i;
    end if;
    if upper(coalesce(nullif(l->>'pay_mode', ''), 'CASH')) not in ('CASH', 'RTGS', 'CHEQUE', 'GPAY') then
      raise exception 'Line %: the mode must be Cash, RTGS, Cheque or GPay', i;
    end if;
    insert into _coll values (i, ln.id, ln.party_id, (l->>'amount')::numeric, (l->>'ledger_id')::uuid, nullif(trim(coalesce(l->>'narration', '')), ''),
                              upper(coalesce(nullif(l->>'pay_mode', ''), 'CASH')));
  end loop;
  if i > 500 then raise exception 'More than 500 lines in one day is not allowed'; end if;
  -- (owner, migration 076: a loan MAY collect more than its balance, e.g. while the books are being reconciled;
  --  the screen warns, the loan shows a minus balance and is CLOSED; fix it later)

  -- ----- what changed, line by line (migration 077) -----
  -- the day's lines before this save, numbered per loan; the new lines are matched to them by loan (1st with 1st ...),
  -- so a line moved up or down is not a change, and a line kept (changed or not) keeps who entered it and when
  if to_regclass('pg_temp._cold') is not null then drop table _cold; end if;   -- an older session copy without pay_mode
  create temp table _cold (k integer, loan uuid, amount numeric, ledger uuid, nar text, cby uuid, cat timestamptz, pm text) on commit drop;
  truncate _cold;
  insert into _cold select row_number() over (partition by x.loan_id order by x.line_no), x.loan_id, x.amount, x.ledger_id, x.narration, x.created_by, x.created_at, x.pay_mode
    from collections x where x.company_id = p_company and x.coll_date = p_date;

  -- ----- write the day -----
  delete from collections where company_id = p_company and coll_date = p_date;
  insert into collections (company_id, coll_date, line_no, loan_id, party_id, amount, ledger_id, narration, pay_mode, created_by, created_at)
    select p_company, p_date, c.n, c.loan, c.party, c.amount, c.ledger, c.nar, c.pm,
           case when o.loan is null then auth.uid() else coalesce(o.cby, auth.uid()) end, case when o.loan is null then now() else coalesce(o.cat, now()) end
      from (select z.*, row_number() over (partition by z.loan order by z.n) k from _coll z) c
      left join _cold o on o.loan = c.loan and o.k = c.k;

  -- ----- the activity of each collection (owner: "who entered / changed / deleted each collection", shown in Loan detail):
  -- one activity_log row per line ADDED, CHANGED (amount / paid in / narration: old -> new) or DELETED; ref = the loan,
  -- detail.date = the collection day; lines not changed write nothing. Not during an import.
  if auth.uid() is not null and coalesce(current_setting('app.import', true), '') <> 'on' and coalesce(current_setting('app.loan_import', true), '') <> 'on' then
    insert into activity_log (workspace_id, company_id, user_id, kind, area, ref, title, detail)
    select act_ws_of(p_company), p_company, auth.uid(), q.kind, 'Collection lines', q.loan::text,
           left('Collection ' || act_d(p_date) || ' · ' || coalesce((select p.name from loans lo join parties p on p.id = lo.party_id where lo.id = q.loan), '?')
                || ' · ' || to_char(q.amt, 'FM99,99,99,99,990'), 300),
           jsonb_build_object('date', p_date) || q.d
      from (
        select coalesce(c.loan, o.loan) loan, coalesce(c.amount, o.amount) amt,
               case when o.loan is null then 'add' when c.loan is null then 'delete' else 'change' end kind,
               case when o.loan is null or c.loan is null then
                      jsonb_strip_nulls(jsonb_build_object('amount', coalesce(c.amount, o.amount),
                        'paid in', (select name from ledger_accounts where id = coalesce(c.ledger, o.ledger)), 'narration', coalesce(c.nar, o.nar), 'mode', act_pm(coalesce(c.pm, o.pm))))
                    else jsonb_strip_nulls(jsonb_build_object(
                        'amount', case when o.amount <> c.amount then jsonb_build_array(o.amount, c.amount) end,
                        'paid in', case when o.ledger is distinct from c.ledger then jsonb_build_array((select name from ledger_accounts where id = o.ledger), (select name from ledger_accounts where id = c.ledger)) end,
                        'narration', case when o.nar is distinct from c.nar then jsonb_build_array(o.nar, c.nar) end,
                        'mode', case when o.pm is distinct from c.pm then jsonb_build_array(act_pm(o.pm), act_pm(c.pm)) end)) end d
          from (select z.*, row_number() over (partition by z.loan order by z.n) k from _coll z) c
          full join _cold o on o.loan = c.loan and o.k = c.k
         where o.loan is null or c.loan is null or o.amount <> c.amount or o.ledger is distinct from c.ledger or o.nar is distinct from c.nar or o.pm is distinct from c.pm) q;
  end if;
  select count(*) into n from _coll;
  if n = 0 then
    delete from collection_days where company_id = p_company and coll_date = p_date;
  elsif ver is null then
    insert into collection_days (company_id, coll_date, updated_by) values (p_company, p_date, auth.uid());
  else
    update collection_days set version = version + 1, updated_by = auth.uid(), updated_at = now() where company_id = p_company and coll_date = p_date;
  end if;

  -- loans closed / active again
  affected := coalesce(affected, '{}') || coalesce((select array_agg(distinct loan) from _coll), '{}');
  update loans lo set status = case when loan_collected(lo.id) >= lo.loan_amount then 'CLOSED' else 'ACTIVE' end
   where lo.id = any(affected);
  update loans c set status = h.status from loans h where c.parent_id = h.id and h.id = any(affected);

  -- ----- postings: the day's totals (Cash / bank Dr, Collections Cr), in the company and in each branch by its share -----
  create temp table if not exists _cpost (pco uuid, pledger uuid, pamount numeric) on commit drop;
  truncate _cpost;
  insert into _cpost select p_company, c.ledger, c.amount from _coll c;
  for l in select to_jsonb(c) from _coll c loop
    select count(*) into nch from loans where parent_id = (l->>'loan')::uuid;
    if nch = 0 then continue; end if;
    k := 0; used := 0;
    for ch in select c.company_id, c.loan_amount, h.loan_amount head_amount from loans c join loans h on h.id = c.parent_id
               where c.parent_id = (l->>'loan')::uuid order by c.loan_no loop
      k := k + 1;
      part := case when k = nch then (l->>'amount')::numeric - used else round((l->>'amount')::numeric * ch.loan_amount / ch.head_amount) end;
      used := used + part;
      insert into _cpost values (ch.company_id, (l->>'ledger')::uuid, part);
    end loop;
  end loop;
  nar := 'Collections ' || to_char(p_date, 'DD/MM/YYYY') || ' - ' || n || case when n = 1 then ' receipt' else ' receipts' end;
  select coalesce(jsonb_agg(x), '[]') into lines from (
    select jsonb_build_object('company_id', pco, 'ledger_id', pledger, 'amount', sum(pamount), 'narration', nar) x from _cpost group by pco, pledger
    union all
    select jsonb_build_object('company_id', pco, 'ledger_id', (heads->>'collections')::uuid, 'amount', -sum(pamount), 'narration', nar) from _cpost group by pco) q;
  perform repost_source(p_company, 'collection', p_company::text || '|' || p_date::text, p_date, lines);
  return collection_context(p_company, p_date);
end $$;

create or replace function collection_context(p_company uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ver integer;
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select version into ver from collection_days where company_id = p_company and coll_date = p_date;
  return jsonb_build_object(
    'version', coalesce(ver, 0),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('loan_id', c.loan_id, 'party_id', c.party_id, 'amount', c.amount,
                         'ledger_id', c.ledger_id, 'narration', c.narration, 'pay_mode', c.pay_mode) order by c.line_no)
                       from collections c where c.company_id = p_company and c.coll_date = p_date), '[]'),
    'loans', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'loan_no', l.loan_no, 'party_id', l.party_id, 'loan_date', l.loan_date,
                         'loan_amount', l.loan_amount, 'status', l.status, 'old_no', l.old_no, 'frequency', l.frequency, 'every_days', l.every_days,
                         'paid', (select coalesce(sum(x.amount), 0) from collections x where x.loan_id = l.id and x.coll_date <> p_date)) order by l.loan_date, l.loan_no)
                       from loans l
                       where l.company_id = p_company and l.parent_id is null
                         and (l.status = 'ACTIVE' or exists (select 1 from collections c where c.loan_id = l.id and c.coll_date = p_date))), '[]'),
    'dues', coalesce((select jsonb_agg(jsonb_build_object('loan_id', d.loan_id, 'due_no', d.due_no, 'due_date', d.due_date, 'amount', d.amount)
                                       order by d.loan_id, d.due_no)
                      from loan_dues d
                      where d.loan_id in (select c.loan_id from collections c where c.company_id = p_company and c.coll_date = p_date)), '[]'));
end $$;
grant execute on function collection_context(uuid, date) to authenticated;

create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot']
$$;
