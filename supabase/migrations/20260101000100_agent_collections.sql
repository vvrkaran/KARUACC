-- 100: AGENT COLLECTIONS WITH APPROVAL (owner: "any entries by an agent, regardless of line, should be saved in a temporary
-- space; an alert should come to the Manager / Admin to review and approve; it will be added into the day's Collections
-- screen in the approving order with a flag; the Manager who owns the Collections screen can still modify / delete as usual;
-- once approved the agent can't update / delete"; "separate lines": the same loan may have two receipts on one day, e.g.
-- morning and evening; the app warns, it does not block).
--   agent_collections        the waiting space: one row per receipt typed on the phone (WAITING / APPROVED / REJECTED); no
--                            direct access, only the functions below
--   collections.agent_entry  the approved receipt a Collections line came from (the 📱 flag); a whole-day save keeps it
--                            (save_collections matches the old lines like created_by); collection_context returns 'agent'
--   agent_coll_check / agent_coll_save / agent_coll_delete / agent_coll_list / agent_coll_pending / agent_coll_approve /
--   agent_coll_reject
-- Nothing is posted until approval; approving adds the lines at the END of that day's sheet, in the order approved, through
-- save_collections_day (the same checks, the day's posting, the activity log). Safe to re-run.
create table if not exists agent_collections (
  id          uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_ws() references workspaces(id) on delete cascade,
  company_id  uuid not null references companies(id) on delete cascade,
  loan_id     uuid not null references loans(id) on delete cascade,
  party_id    uuid not null references parties(id) on delete cascade,
  coll_date   date not null,
  amount      numeric(14,2) not null check (amount > 0),
  pay_mode    text not null default 'CASH' check (pay_mode in ('CASH', 'RTGS', 'CHEQUE', 'GPAY')),
  narration   text,
  status      text not null default 'WAITING' check (status in ('WAITING', 'APPROVED', 'REJECTED')),
  entered_by  uuid not null default auth.uid(),
  entered_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  decided_by  uuid,
  decided_at  timestamptz,
  reason      text
);
create index if not exists agent_collections_co_st on agent_collections (company_id, status, coll_date);
create index if not exists agent_collections_by on agent_collections (entered_by, coll_date);
alter table agent_collections enable row level security;
revoke all on agent_collections from anon, authenticated;

alter table collections add column if not exists agent_entry uuid references agent_collections(id) on delete set null;

-- save_collections as in migration 081, keeping collections.agent_entry of the lines kept (like created_by)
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
  if to_regclass('pg_temp._cold') is not null then drop table _cold; end if;   -- an older session copy without pay_mode / aid
  create temp table _cold (k integer, loan uuid, amount numeric, ledger uuid, nar text, cby uuid, cat timestamptz, pm text, aid uuid) on commit drop;
  truncate _cold;
  insert into _cold select row_number() over (partition by x.loan_id order by x.line_no), x.loan_id, x.amount, x.ledger_id, x.narration, x.created_by, x.created_at, x.pay_mode, x.agent_entry
    from collections x where x.company_id = p_company and x.coll_date = p_date;

  -- ----- write the day -----
  delete from collections where company_id = p_company and coll_date = p_date;
  insert into collections (company_id, coll_date, line_no, loan_id, party_id, amount, ledger_id, narration, pay_mode, created_by, created_at, agent_entry)
    select p_company, p_date, c.n, c.loan, c.party, c.amount, c.ledger, c.nar, c.pm,
           case when o.loan is null then auth.uid() else coalesce(o.cby, auth.uid()) end, case when o.loan is null then now() else coalesce(o.cat, now()) end, o.aid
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

-- collection_context as in migration 081, each line also says the agent it came from
create or replace function collection_context(p_company uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ver integer;
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select version into ver from collection_days where company_id = p_company and coll_date = p_date;
  return jsonb_build_object(
    'version', coalesce(ver, 0),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('loan_id', c.loan_id, 'party_id', c.party_id, 'amount', c.amount,
                         'ledger_id', c.ledger_id, 'narration', c.narration, 'pay_mode', c.pay_mode,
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
end $$;
grant execute on function collection_context(uuid, date) to authenticated;

-- the loan as the phone shows it before saving: the due to collect (the first not fully paid), overdue, balance, and the
-- receipts of this loan ALREADY on that day (Collections lines and other agent receipts waiting / approved) for the warning
create or replace function agent_coll_check(p_company uuid, p_loan uuid, p_date date, p_except uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l record; d jsonb; nd jsonb; od numeric := 0; got numeric;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to enter collections' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select * into l from loans where id = p_loan and company_id = p_company and parent_id is null;
  if not found then raise exception 'Loan not found'; end if;
  d := rpt_loan_detail(p_loan, coalesce(p_date, current_date), p_company) -> 'dues';
  select x into nd from jsonb_array_elements(coalesce(d, '[]')) x where (x->>'paid')::numeric < (x->>'amount')::numeric order by (x->>'due_no')::int limit 1;
  select coalesce(sum((x->>'amount')::numeric - (x->>'paid')::numeric), 0) into od from jsonb_array_elements(coalesce(d, '[]')) x
   where (x->>'due_date')::date <= coalesce(p_date, current_date) and (x->>'paid')::numeric < (x->>'amount')::numeric;
  got := loan_collected(p_loan);
  return jsonb_build_object(
    'loan_amount', l.loan_amount, 'balance', l.loan_amount - got, 'n_dues', l.n_dues, 'overdue', od,
    'due_no', nd->>'due_no', 'due_date', nd->>'due_date', 'due', case when nd is null then 0 else (nd->>'amount')::numeric - (nd->>'paid')::numeric end,
    'same', coalesce((select jsonb_agg(q order by q->>'at') from (
        select jsonb_build_object('src', 'sheet', 'amount', c.amount, 'at', c.created_at, 'line_no', c.line_no) q
          from collections c where c.loan_id = p_loan and c.coll_date = p_date and c.company_id = p_company
        union all
        select jsonb_build_object('src', lower(a.status), 'amount', a.amount, 'at', a.entered_at,
                                  'by', (select coalesce(u.name, u.login_name) from app_users u where u.user_id = a.entered_by))
          from agent_collections a where a.loan_id = p_loan and a.coll_date = p_date and a.status = 'WAITING' and a.id is distinct from p_except) s), '[]'));
end $$;

-- save a receipt (new: p_id null; change: only a WAITING one, the agent's own, or any for administrator / manager)
create or replace function agent_coll_save(p_id uuid, p_company uuid, p_loan uuid, p_date date, p_amount numeric, p_mode text, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare l record; mode text := upper(coalesce(nullif(trim(p_mode), ''), 'CASH')); rid uuid;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to enter collections' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  perform assert_company_feature(p_company, 'collection');
  select * into l from loans where id = p_loan and company_id = p_company and parent_id is null;
  if not found then raise exception 'Choose the loan'; end if;
  if p_date is null then raise exception 'Enter the date'; end if;
  if p_date > current_date then raise exception 'A collection cannot be dated after today'; end if;
  if l.loan_date > p_date then raise exception 'This loan is dated %, after the collection date', to_char(l.loan_date, 'DD/MM/YYYY'); end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount'; end if;
  if p_amount <> trunc(p_amount) then raise exception 'Whole rupees only'; end if;
  if mode not in ('CASH', 'RTGS', 'CHEQUE', 'GPAY') then raise exception 'The mode must be Cash, RTGS, Cheque or GPay'; end if;
  if p_id is null then
    insert into agent_collections (workspace_id, company_id, loan_id, party_id, coll_date, amount, pay_mode, narration)
      values (act_ws_of(p_company), p_company, p_loan, l.party_id, p_date, p_amount, mode, nullif(trim(coalesce(p_note, '')), '')) returning id into rid;
  else
    update agent_collections set loan_id = p_loan, party_id = l.party_id, coll_date = p_date, amount = p_amount, pay_mode = mode,
           narration = nullif(trim(coalesce(p_note, '')), ''), updated_at = now()
     where id = p_id and company_id = p_company and status = 'WAITING' and (entered_by = auth.uid() or has_role(array['admin','manager']))
    returning id into rid;
    if rid is null then raise exception 'This collection is already approved or rejected: it cannot be changed here'; end if;
  end if;
  return rid;
end $$;

create or replace function agent_coll_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from agent_collections where id = p_id and status = 'WAITING' and can_access_company(company_id)
     and (entered_by = auth.uid() or has_role(array['admin','manager']));
  if not found then raise exception 'This collection is already approved or rejected: it cannot be deleted here'; end if;
end $$;

-- the list: an agent sees only their own; administrator / manager see everyone's (p_all). p_status null = all.
create or replace function agent_coll_list(p_company uuid, p_from date, p_to date, p_status text default null, p_all boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare boss boolean := has_role(array['admin','manager']);
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to see these collections' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', a.id, 'coll_date', a.coll_date, 'loan_id', a.loan_id, 'party_id', a.party_id, 'customer', p.name, 'name_ta', p.name_ta,
      'line', p.line, 'loan_date', lo.loan_date, 'frequency', lo.frequency, 'every_days', lo.every_days, 'loan_amount', lo.loan_amount,
      'amount', a.amount, 'pay_mode', a.pay_mode, 'narration', a.narration, 'status', a.status,
      'mine', a.entered_by = auth.uid(), 'by', (select coalesce(u.name, u.login_name) from app_users u where u.user_id = a.entered_by),
      'entered_at', a.entered_at, 'decided_at', a.decided_at, 'reason', a.reason,
      'decided_by', (select coalesce(u.name, u.login_name) from app_users u where u.user_id = a.decided_by),
      'same', (select count(*) from collections c where c.loan_id = a.loan_id and c.coll_date = a.coll_date and (c.agent_entry is distinct from a.id))
            + (select count(*) from agent_collections b where b.loan_id = a.loan_id and b.coll_date = a.coll_date and b.id <> a.id and b.status = 'WAITING'))
      order by a.coll_date, a.entered_at)
    from agent_collections a join parties p on p.id = a.party_id join loans lo on lo.id = a.loan_id
   where a.company_id = p_company and a.coll_date between coalesce(p_from, '2000-01-01') and coalesce(p_to, '2999-12-31')
     and (p_status is null or a.status = upper(p_status))
     and (a.entered_by = auth.uid() or (boss and p_all))), '[]');
end $$;

-- the alert: WAITING receipts per company this person may approve (administrator / manager; others: none)
create or replace function agent_coll_pending() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_role(array['admin','manager']) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('company_id', c.id, 'code', c.code, 'name', c.name, 'n', q.n) order by c.code)
    from (select company_id, count(*) n from agent_collections where status = 'WAITING' and workspace_id = current_ws() group by company_id) q
    join companies c on c.id = q.company_id where can_access_company(c.id)), '[]');
end $$;

-- approve: in the order given; per company and day the receipts go to the END of the day's Collections sheet (Cash head),
-- through save_collections_day; the new lines carry agent_entry and who entered them (the agent) and when
create or replace function agent_coll_approve(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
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
                                         'narration', c.narration, 'pay_mode', c.pay_mode) order by c.line_no), '[]')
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
end $$;

create or replace function agent_coll_reject(p_ids uuid[], p_reason text) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can reject collections' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason: the agent sees it'; end if;
  update agent_collections set status = 'REJECTED', reason = left(trim(p_reason), 200), decided_by = auth.uid(), decided_at = now(), updated_at = now()
   where id = any(p_ids) and status = 'WAITING' and can_access_company(company_id);
  get diagnostics n = row_count;
  return n;
end $$;

do $$ declare f text; begin
  foreach f in array array['agent_coll_check(uuid, uuid, date, uuid)', 'agent_coll_save(uuid, uuid, uuid, date, numeric, text, text)', 'agent_coll_delete(uuid)',
    'agent_coll_list(uuid, date, date, text, boolean)', 'agent_coll_pending()', 'agent_coll_approve(uuid[])', 'agent_coll_reject(uuid[], text)'] loop
    execute 'revoke all on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;
