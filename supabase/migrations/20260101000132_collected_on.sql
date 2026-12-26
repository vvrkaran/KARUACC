-- COLLECTED ON, STEP 1 (owner: plan docs/COLLECTED_ON_PLAN.md; "old collections, update collected on with the posting date.
-- Start step 1"). The screens do not change yet (step 2 adds the column); every figure stays the same, because every
-- collection gets collected_on = its posting date.
-- 1. collections.collected_on (the day the money was received). Old rows: set to coll_date (= the posting date, the
--    sheet's date), once; imported rows are locked against changes (migration 057), so the lock is switched off for
--    this one update (app.coll_edit, local to this transaction), as migrations 109 / 131 did. Then NOT NULL, a check
--    (never before the posting date, at most 31 days after) and an index for reports by collected date.
--    A row inserted without it (the old-DOS import) gets the posting date (trigger collections_collected_default).
-- 2. App setting `collgap` (per workspace, 0 - 31, default 0): how many days AFTER the posting date a collection may
--    be collected (owner: "only 6 days after"). 0 = the same day, as today.
-- 3. save_collections: each line may carry collected_on (missing = the posting date), checked against collgap; kept on
--    the lines; the activity log notes a change of it. collection_context and agent_coll_approve pass it along, so a
--    save of the day never loses it.
-- 4. loan_rpt_colls (the source of every loan report: dues paid on, days late, NPA, rates, collections lists) reads
--    collected_on. The accounts and the sheet stay on coll_date.

alter table collections add column if not exists collected_on date;

do $$
begin
  perform set_config('app.coll_edit', 'on', true);
  update collections set collected_on = coll_date where collected_on is null;
  perform set_config('app.coll_edit', '', true);
end $$;

create or replace function collections_collected_default() returns trigger
language plpgsql as $$
begin
  new.collected_on := coalesce(new.collected_on, new.coll_date);
  return new;
end $$;
drop trigger if exists collections_collected_default_trg on collections;
create trigger collections_collected_default_trg before insert on collections for each row execute function collections_collected_default();

alter table collections alter column collected_on set not null;
alter table collections drop constraint if exists collections_collected_chk;
alter table collections add constraint collections_collected_chk check (collected_on >= coll_date and collected_on <= coll_date + 31);
create index if not exists collections_collected_idx on collections (company_id, collected_on);

-- known App setting keys (migration 129) + collgap
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop',
               'tbcolor', 'tbhead', 'tbcursor', 'tbtotal', 'tbbar', 'tbframe', 'dcorder', 'bsside', 'plside', 'lang', 'backclr',
               'mkdate', 'mkdup', 'mkover', 'mkbook', 'nrbold', 'nrsize', 'collgap']
$$;

CREATE OR REPLACE FUNCTION public.loan_rpt_colls(p_company uuid, p_to date, p_loan uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, loan_id uuid, party_id uuid, coll_date date, line_no integer, amount numeric, ledger_id uuid, narration text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- COLLECTED ON (migration 132): every loan report reads a collection by the day the money came (collected_on), not the
  -- posting date (coll_date = the sheet); the branch split keeps the posting order (coll_split_parts), so the reports'
  -- branch shares and the postings agree
  select c.id, c.loan_id, c.party_id, c.collected_on, c.line_no, c.amount, c.ledger_id, c.narration
    from collections c join loans l on l.id = c.loan_id
   where l.company_id = p_company and l.parent_id is null and c.collected_on <= p_to and (p_loan is null or c.loan_id = p_loan)
  union all
  -- a branch's share of the Common loan's collections: the same split as the postings (coll_split_parts)
  select c.id, c.loan_id, c.party_id, c.collected_on, c.line_no, sp.part, c.ledger_id, c.narration
    from coll_split_parts(p_company, null) sp join collections c on c.id = sp.coll_id
   where c.collected_on <= p_to and (p_loan is null or c.loan_id = p_loan)
$function$;

CREATE OR REPLACE FUNCTION public.save_collections(p_company uuid, p_date date, p_lines jsonb, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  co record; heads jsonb; l jsonb; i integer := 0; ln record; ver integer; lines jsonb; nar text; n integer;
  ch record; nch integer; k integer; part numeric; used numeric; affected uuid[];
  gap integer; cdt date;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to enter collections' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  perform assert_company_feature(p_company, 'collection');
  select * into co from companies where id = p_company and active;
  if p_date is null then raise exception 'Enter the date'; end if;

  select version into ver from collection_days where company_id = p_company and coll_date = p_date for update;
  if coalesce(ver, 0) <> coalesce(p_version, 0) then raise exception 'These collections were changed by someone else. Open the day again and redo your change.'; end if;

  heads := get_heads(array['cash','loan']);
  select array_agg(distinct loan_id) into affected from collections where company_id = p_company and coll_date = p_date;

  -- ----- check every line -----
  -- COLLECTED ON (migration 132): each line's own date; at most `collgap` days AFTER the posting date (the sheet's date),
  -- never before it; App setting collgap (per workspace, 0 - 31, default 0 = the same day)
  select least(31, greatest(0, coalesce((w.app_settings->>'collgap')::int, 0))) into gap
    from companies c join workspaces w on w.id = c.workspace_id where c.id = p_company;
  gap := coalesce(gap, 0);
  if to_regclass('pg_temp._coll') is not null then drop table _coll; end if;   -- an older session copy without pay_mode / co
  create temp table _coll (n integer, loan uuid, party uuid, amount numeric, ledger uuid, nar text, pm text, co date) on commit drop;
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
    cdt := coalesce(nullif(l->>'collected_on', '')::date, p_date);
    if cdt < p_date or cdt > p_date + gap then
      raise exception 'Line %: collected on % is not allowed: %', i, to_char(cdt, 'DD/MM/YYYY'),
        case when gap = 0 then 'it must be the posting date ' || to_char(p_date, 'DD/MM/YYYY')
             else 'it must be from ' || to_char(p_date, 'DD/MM/YYYY') || ' to ' || to_char(p_date + gap, 'DD/MM/YYYY') || ' (posting date + ' || gap || ' days)' end;
    end if;
    insert into _coll values (i, ln.id, ln.party_id, (l->>'amount')::numeric, (l->>'ledger_id')::uuid, nullif(trim(coalesce(l->>'narration', '')), ''),
                              upper(coalesce(nullif(l->>'pay_mode', ''), 'CASH')), cdt);
  end loop;
  if i > 500 then raise exception 'More than 500 lines in one day is not allowed'; end if;
  -- (owner, migration 076: a loan MAY collect more than its balance, e.g. while the books are being reconciled;
  --  the screen warns, the loan shows a minus balance and is CLOSED; fix it later)

  -- ----- what changed, line by line (migration 077) -----
  -- the day's lines before this save, numbered per loan; the new lines are matched to them by loan (1st with 1st ...),
  -- so a line moved up or down is not a change, and a line kept (changed or not) keeps who entered it and when
  if to_regclass('pg_temp._cold') is not null then drop table _cold; end if;   -- an older session copy without pay_mode / aid / co
  create temp table _cold (k integer, loan uuid, amount numeric, ledger uuid, nar text, cby uuid, cat timestamptz, pm text, aid uuid, co date) on commit drop;
  truncate _cold;
  insert into _cold select row_number() over (partition by x.loan_id order by x.line_no), x.loan_id, x.amount, x.ledger_id, x.narration, x.created_by, x.created_at, x.pay_mode, x.agent_entry, x.collected_on
    from collections x where x.company_id = p_company and x.coll_date = p_date;

  -- ----- write the day -----
  delete from collections where company_id = p_company and coll_date = p_date;
  insert into collections (company_id, coll_date, line_no, loan_id, party_id, amount, ledger_id, narration, pay_mode, created_by, created_at, agent_entry, collected_on)
    select p_company, p_date, c.n, c.loan, c.party, c.amount, c.ledger, c.nar, c.pm,
           case when o.loan is null then auth.uid() else coalesce(o.cby, auth.uid()) end, case when o.loan is null then now() else coalesce(o.cat, now()) end, o.aid, c.co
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
                        'paid in', (select name from ledger_accounts where id = coalesce(c.ledger, o.ledger)), 'narration', coalesce(c.nar, o.nar), 'mode', act_pm(coalesce(c.pm, o.pm)),
                        'collected on', case when coalesce(c.co, o.co) <> p_date then act_d(coalesce(c.co, o.co)) end))
                    else jsonb_strip_nulls(jsonb_build_object(
                        'amount', case when o.amount <> c.amount then jsonb_build_array(o.amount, c.amount) end,
                        'paid in', case when o.ledger is distinct from c.ledger then jsonb_build_array((select name from ledger_accounts where id = o.ledger), (select name from ledger_accounts where id = c.ledger)) end,
                        'narration', case when o.nar is distinct from c.nar then jsonb_build_array(o.nar, c.nar) end,
                        'mode', case when o.pm is distinct from c.pm then jsonb_build_array(act_pm(o.pm), act_pm(c.pm)) end,
                        'collected on', case when o.co is distinct from c.co then jsonb_build_array(act_d(o.co), act_d(c.co)) end)) end d
          from (select z.*, row_number() over (partition by z.loan order by z.n) k from _coll z) c
          full join _cold o on o.loan = c.loan and o.k = c.k
         where o.loan is null or c.loan is null or o.amount <> c.amount or o.ledger is distinct from c.ledger or o.nar is distinct from c.nar or o.pm is distinct from c.pm or o.co is distinct from c.co) q;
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

  -- ----- postings: the day's totals in the company and in each branch by its share (post_collection_day, migration 117);
  -- a shared loan's later days too, as a branch's share follows the loan's running total
  perform post_collection_day(p_company, p_date);
  perform post_collection_later(p_company, p_date, affected);
  return collection_context(p_company, p_date);
end $function$;

CREATE OR REPLACE FUNCTION public.collection_context(p_company uuid, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ver integer;
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select version into ver from collection_days where company_id = p_company and coll_date = p_date;
  return jsonb_build_object(
    'version', coalesce(ver, 0),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('loan_id', c.loan_id, 'party_id', c.party_id, 'amount', c.amount,
                         'ledger_id', c.ledger_id, 'narration', c.narration, 'pay_mode', c.pay_mode, 'collected_on', c.collected_on,
                         'agent', (select coalesce(u.name, u.login_name, 'agent') from agent_collections a join app_users u on u.user_id = a.entered_by where a.id = c.agent_entry)) order by c.line_no)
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
end $function$;

CREATE OR REPLACE FUNCTION public.agent_coll_approve(p_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g record; r record; ver integer; lines jsonb; base integer; k integer; cash uuid; n integer := 0;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can approve collections' using errcode = '42501'; end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 then return 0; end if;
  cash := (get_heads(array['cash'])->>'cash')::uuid;
  if cash is null then raise exception 'The Cash account must be set first: Settings > Posting Accounts Assignment'; end if;
  perform 1 from agent_collections where id = any(p_ids) for update;
  for g in select a.company_id, a.coll_date, min(array_position(p_ids, a.id)) o from agent_collections a
            where a.id = any(p_ids) and a.status = 'WAITING' group by a.company_id, a.coll_date order by 3 loop
    if not can_access_company(g.company_id) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
    select version into ver from collection_days where company_id = g.company_id and coll_date = g.coll_date;
    select count(*), coalesce(jsonb_agg(jsonb_build_object('loan_id', c.loan_id, 'party_id', c.party_id, 'amount', c.amount, 'ledger_id', c.ledger_id,
                                         'narration', c.narration, 'pay_mode', c.pay_mode, 'collected_on', c.collected_on) order by c.line_no), '[]')
      into base, lines from collections c where c.company_id = g.company_id and c.coll_date = g.coll_date;
    for r in select * from agent_collections where id = any(p_ids) and status = 'WAITING' and company_id = g.company_id and coll_date = g.coll_date
              order by array_position(p_ids, id) loop
      lines := lines || jsonb_build_array(jsonb_build_object('loan_id', r.loan_id, 'party_id', r.party_id, 'amount', r.amount, 'ledger_id', cash,
                                                             'narration', r.narration, 'pay_mode', r.pay_mode));
    end loop;
    perform save_collections_day(g.company_id, g.coll_date, lines, coalesce(ver, 0));
    k := base;
    for r in select * from agent_collections where id = any(p_ids) and status = 'WAITING' and company_id = g.company_id and coll_date = g.coll_date
              order by array_position(p_ids, id) loop
      k := k + 1;
      update collections set agent_entry = r.id, created_by = r.entered_by, created_at = r.entered_at
       where company_id = g.company_id and coll_date = g.coll_date and line_no = k;
      update agent_collections set status = 'APPROVED', decided_by = auth.uid(), decided_at = now(), updated_at = now() where id = r.id;
      n := n + 1;
    end loop;
  end loop;
  return n;
end $function$;
