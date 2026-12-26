-- DUES LIST PAYMENTS: THE PRE-COLLECTION SHEET (owner: "I am visualizing this due list as pre collection filling: add a
-- Col.Amount; one due 1,00,000, two cheques of 50,000: one collected, the other not presented at the client's request, he
-- will pay cash"; "we should enter amounts in the Dues list, in turn it will be posted in Collections"; "both options open:
-- the Dues list amounts can be loaded; the balance cash I may enter directly in the Collection screen"; "in the next line,
-- the same loan").
--   due_payments        the payments expected / received on a due: mode CHEQUE / RTGS / CASH, cheque no, bank, amount (whole
--                       rupees), status EXPECTED / IN_HAND / PRESENTED / CLEARED (= received) / HELD (client asked) /
--                       BOUNCED / RETURNED (to the client), the date of that status, the bank book presented into, a note,
--                       the bounces; NOTHING IS POSTED from here.
--   collections.due_pay_id   a Collections line LOADED from the Dues list (the Collections screen's "Dues this week" strip
--                       loads every Cleared payment not on a sheet yet); save_collections checks it (that loan, Cleared,
--                       the same amount, not on another day) and keeps it; collection_context and agent_coll_approve
--                       carry it, so a day saved again keeps the link. A payment on a saved sheet = posted (posted_on).
--   due_pay_save / due_pay_delete   admin / manager / agent; a posted payment cannot be changed or deleted (delete its line
--                       on the Collections sheet first); every change is in the Activity log ('Dues list').
--   dues_list           also returns pays (the due's payments), col_amt (Cleared total) and ready_amt (Cleared, not posted).
--   dues_list_set       Not collected marked BEFORE the due's week now counts from that week (nc_on = the later of today and
--                       the expected date), so it shows Marked NC in its own week and carried after it.
create table if not exists due_payments (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references companies(id) on delete cascade,
  loan_id     uuid not null references loans(id) on delete cascade,
  due_no      integer not null,
  mode        text not null default 'CHEQUE' check (mode in ('CHEQUE', 'RTGS', 'CASH')),
  cheque_no   text check (length(cheque_no) <= 30),
  bank        text check (length(bank) <= 60),
  amount      numeric not null check (amount > 0 and amount = trunc(amount)),
  status      text not null default 'EXPECTED' check (status in ('EXPECTED', 'IN_HAND', 'PRESENTED', 'CLEARED', 'HELD', 'BOUNCED', 'RETURNED')),
  status_on   date,
  ledger_id   uuid references ledger_accounts(id),
  note        text check (length(note) <= 200),
  bounces     integer not null default 0,
  created_by  uuid,
  created_at  timestamptz not null default clock_timestamp(),
  updated_by  uuid,
  updated_at  timestamptz not null default now()
);
create index if not exists due_payments_loan_idx on due_payments (loan_id, due_no);
create index if not exists due_payments_co_idx on due_payments (company_id, status);
alter table due_payments enable row level security;
revoke all on due_payments from anon, authenticated;

alter table collections add column if not exists due_pay_id uuid references due_payments(id) on delete set null;
create unique index if not exists collections_due_pay_uq on collections (due_pay_id) where due_pay_id is not null;

CREATE OR REPLACE FUNCTION public.save_collections(p_company uuid, p_date date, p_lines jsonb, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  co record; heads jsonb; l jsonb; i integer := 0; ln record; ver integer; lines jsonb; nar text; n integer;
  ch record; nch integer; k integer; part numeric; used numeric; affected uuid[];
  gap integer; cdt date; v_dp uuid; pay record;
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
  create temp table _coll (n integer, loan uuid, party uuid, amount numeric, ledger uuid, nar text, pm text, co date, dp uuid) on commit drop;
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
    -- DUES LIST PAYMENT (migration 142): a line loaded from the Dues list carries its payment; it must be that loan's
    -- payment, Cleared / received, with the same amount, and not already in another day's Collections
    v_dp := nullif(l->>'due_pay_id', '')::uuid;
    if v_dp is not null then
      select * into pay from due_payments where id = v_dp;
      if pay.id is null or pay.loan_id <> ln.id or pay.company_id <> p_company then raise exception 'Line %: this line came from the Dues list for another loan; type it again', i; end if;
      if pay.status <> 'CLEARED' then raise exception 'Line %: on the Dues list this payment is no longer cleared / received', i; end if;
      if pay.amount <> (l->>'amount')::numeric then
        raise exception 'Line %: the amount must stay % as on the Dues list (change it there, or type a new line)', i, to_char(pay.amount, 'FM99,99,99,99,990');
      end if;
      if exists (select 1 from collections x where x.due_pay_id = v_dp and not (x.company_id = p_company and x.coll_date = p_date)) then
        raise exception 'Line %: this Dues list payment is already in the Collections of %', i,
          (select to_char(x.coll_date, 'DD/MM/YYYY') from collections x where x.due_pay_id = v_dp limit 1);
      end if;
    end if;
    insert into _coll values (i, ln.id, ln.party_id, (l->>'amount')::numeric, (l->>'ledger_id')::uuid, nullif(trim(coalesce(l->>'narration', '')), ''),
                              upper(coalesce(nullif(l->>'pay_mode', ''), 'CASH')), cdt, v_dp);
  end loop;
  if i > 500 then raise exception 'More than 500 lines in one day is not allowed'; end if;
  if exists (select 1 from _coll z where z.dp is not null group by z.dp having count(*) > 1) then raise exception 'A Dues list payment is on the sheet twice'; end if;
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
  insert into collections (company_id, coll_date, line_no, loan_id, party_id, amount, ledger_id, narration, pay_mode, created_by, created_at, agent_entry, collected_on, due_pay_id)
    select p_company, p_date, c.n, c.loan, c.party, c.amount, c.ledger, c.nar, c.pm,
           case when o.loan is null then auth.uid() else coalesce(o.cby, auth.uid()) end, case when o.loan is null then now() else coalesce(o.cat, now()) end, o.aid, c.co, c.dp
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
                         'ledger_id', c.ledger_id, 'narration', c.narration, 'pay_mode', c.pay_mode, 'collected_on', c.collected_on, 'due_pay_id', c.due_pay_id,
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
                                         'narration', c.narration, 'pay_mode', c.pay_mode, 'collected_on', c.collected_on, 'due_pay_id', c.due_pay_id) order by c.line_no), '[]')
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

create or replace function dues_list_set(p_company uuid, p_loan uuid, p_due_no integer, p_action text, p_date date default null,
                                         p_cheque_no text default null, p_bank text default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare lo record; dd date; k due_list_marks; nt text := nullif(btrim(coalesce(p_note, '')), ''); chq text := nullif(btrim(coalesce(p_cheque_no, '')), '');
        bk text := nullif(btrim(coalesce(p_bank, '')), ''); what text; det jsonb; lim integer;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change the dues list' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select l.id, l.loan_date, p.name into lo from loans l join parties p on p.id = l.party_id
   where l.id = p_loan and l.company_id = p_company and l.parent_id is null;
  if lo.id is null then raise exception 'Loan not found'; end if;
  select d.due_date into dd from loan_dues d where d.loan_id = p_loan and d.due_no = p_due_no;
  if dd is null then raise exception 'Due % is not on this loan', p_due_no; end if;
  if length(nt) > 200 then raise exception 'The note is longer than 200 letters'; end if;
  select * into k from due_list_marks where loan_id = p_loan and due_no = p_due_no for update;

  if p_action = 'ADD' then
    if p_date is null then raise exception 'Enter the date it is expected'; end if;
    insert into due_list_marks (company_id, loan_id, due_no, added, expect_on, note, updated_by)
    values (p_company, p_loan, p_due_no, true, p_date, nt, auth.uid())
    on conflict (loan_id, due_no) do update set added = true, expect_on = excluded.expect_on, status = 'OPEN', note = coalesce(excluded.note, due_list_marks.note),
      updated_by = auth.uid(), updated_at = now();
    what := 'added'; det := jsonb_build_object('due', p_due_no, 'expected', to_char(p_date, 'DD/MM/YYYY'));
  elsif p_action = 'POSTPONE' then
    if p_date is null then raise exception 'Enter the new date'; end if;
    if p_date < lo.loan_date then raise exception 'The new date is before the loan date'; end if;
    -- 141 POSTPONE RULES (owner chose "note required, agents limited"): a note is needed (what was agreed, who called);
    -- an AGENT may move a due at most N days after its due date (App setting ppdays, default 14; 0 = no limit), a
    -- manager / administrator any date; the times it was postponed are counted (pp_count)
    if nt is null then raise exception 'Type a note: what the customer said and agreed (needed to postpone)'; end if;
    if current_role_name() = 'agent' then
      select case when w.app_settings->>'ppdays' ~ '^[0-9]{1,3}$' then (w.app_settings->>'ppdays')::int else 14 end into lim
        from workspaces w where w.id = act_ws_of(p_company);
      lim := coalesce(lim, 14);
      if lim > 0 and p_date > dd + lim then
        raise exception 'An agent can postpone up to % days after the due date (% → at most %). Ask a manager for a later date.',
          lim, to_char(dd, 'DD/MM/YYYY'), to_char(dd + lim, 'DD/MM/YYYY');
      end if;
    end if;
    insert into due_list_marks (company_id, loan_id, due_no, expect_on, note, updated_by, pp_count)
    values (p_company, p_loan, p_due_no, p_date, nt, auth.uid(), 1)
    on conflict (loan_id, due_no) do update set expect_on = excluded.expect_on, status = 'OPEN', note = coalesce(excluded.note, due_list_marks.note),
      nc_on = null, pp_count = due_list_marks.pp_count + 1, updated_by = auth.uid(), updated_at = now();
    what := 'rescheduled'; det := jsonb_build_object('due', p_due_no, 'note', nt, 'date', jsonb_build_array(to_char(coalesce(k.expect_on, dd), 'DD/MM/YYYY'), to_char(p_date, 'DD/MM/YYYY')));
  elsif p_action in ('NOT_COLLECTED', 'CHEQUE') then
    if p_action = 'CHEQUE' and chq is null then raise exception 'Enter the cheque number'; end if;
    if length(chq) > 30 or length(bk) > 60 then raise exception 'The cheque number or bank is too long'; end if;
    insert into due_list_marks (company_id, loan_id, due_no, status, cheque_no, cheque_bank, note, updated_by, nc_on)
    values (p_company, p_loan, p_due_no, p_action, chq, bk, nt, auth.uid(), case when p_action = 'NOT_COLLECTED' then greatest(current_date, coalesce(k.expect_on, dd)) end)
    on conflict (loan_id, due_no) do update set status = excluded.status, cheque_no = excluded.cheque_no, cheque_bank = excluded.cheque_bank, nc_on = excluded.nc_on,
      note = coalesce(excluded.note, due_list_marks.note), updated_by = auth.uid(), updated_at = now();
    what := case when p_action = 'CHEQUE' then 'cheque collected' else 'not collected' end;
    det := jsonb_strip_nulls(jsonb_build_object('due', p_due_no, 'cheque', chq, 'bank', bk, 'note', nt));
  elsif p_action = 'NOTE' then
    -- a note on the row only (owner: "how to add notes"); the state stays; an empty note clears it
    if k.loan_id is null then
      if nt is null then return; end if;
      insert into due_list_marks (company_id, loan_id, due_no, note, updated_by) values (p_company, p_loan, p_due_no, nt, auth.uid());
    elsif nt is null and k.status = 'OPEN' and not k.added and k.expect_on is null then
      delete from due_list_marks where loan_id = p_loan and due_no = p_due_no;
    else
      update due_list_marks set note = nt, updated_by = auth.uid(), updated_at = now() where loan_id = p_loan and due_no = p_due_no;
    end if;
    what := case when nt is null then 'note cleared' else 'note' end;
    det := jsonb_strip_nulls(jsonb_build_object('due', p_due_no, 'note', jsonb_build_array(k.note, nt)));
  elsif p_action = 'UNDO' then
    if k.loan_id is null then return; end if;
    if k.status <> 'OPEN' then
      update due_list_marks set status = 'OPEN', cheque_no = null, cheque_bank = null, nc_on = null, updated_by = auth.uid(), updated_at = now()
       where loan_id = p_loan and due_no = p_due_no;
      what := 'undo ' || case when k.status = 'CHEQUE' then 'cheque collected' else 'not collected' end;
    else
      delete from due_list_marks where loan_id = p_loan and due_no = p_due_no;
      what := case when k.added then 'taken off the list' else 'reschedule undone' end;
    end if;
    det := jsonb_build_object('due', p_due_no);
  else
    raise exception 'Unknown action %', p_action;
  end if;
  perform act_put(act_ws_of(p_company), p_company, 'change', 'Dues list', p_loan::text || '/' || p_due_no, lo.name || ' · due ' || p_due_no || ': ' || what, det);
end $$;

drop function if exists dues_list(uuid, date, date);
create or replace function dues_list(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, expect_on date, carried boolean, added boolean, amount numeric, to_pay numeric,
              customer text, party_code text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, state text, paid_week numeric, cheque_no text, cheque_bank text, note text, by_name text, at timestamptz,
              overdue numeric, last_due date, balance numeric, descr text, pr_name text, left_now numeric, nc_on date, pp_count integer, pays jsonb, col_amt numeric, ready_amt numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);     -- access check
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 31 then raise exception 'Choose at most a month'; end if;
  return query
  -- al: before the week (which dues are on the list); nw: AS ON NOW (today, or the week's end for a later week), the
  -- receipts paying the OLDEST dues first, exactly as Loan detail and the accounts do
  with al as (select * from loan_due_alloc(p_company, p_from - 1) y),
  nw as (select * from loan_due_alloc(p_company, greatest(current_date, p_to)) y),
  a as (select * from al where al.paid < al.amount),
  -- per loan, AS ON NOW: overdue = dues dated before the week still unpaid (so Overdue + To pay = Loan detail's Pending),
  -- the balance, the last due (the closing date)
  lt as (select nw.loan_id, sum(case when nw.due_date < p_from then nw.amount - nw.paid else 0 end) od,
                sum(nw.amount - nw.paid) bal, max(nw.due_date) last from nw group by nw.loan_id),
  m as (select * from due_list_marks k where k.company_id = p_company),
  c as (select a.*, m.added mk_added, m.expect_on mk_on, m.status mk_status, m.cheque_no, m.cheque_bank, m.note, m.updated_by, m.updated_at, m.nc_on, m.pp_count,
               coalesce(m.expect_on, a.due_date) show_on
          from a left join m on m.loan_id = a.loan_id and m.due_no = a.due_no),
  pick as (select c.* from c
            where (c.show_on between p_from and p_to)                                              -- expected in the week
               or (c.due_date between p_from and p_to and c.mk_on > p_to)                          -- rescheduled after it
               or (c.show_on < p_from and (c.mk_added or c.mk_on is not null) and c.mk_status = 'OPEN')   -- carried
               -- 141: a due marked Not collected stays on every later week until it is paid or postponed
               or (c.show_on < p_from and c.mk_status = 'NOT_COLLECTED' and coalesce(c.nc_on, p_from) <= p_to)),
  -- the payments of the listed dues (migration 142), each with the Collections day it is on (posted_on)
  py as (select q.loan_id, q.due_no,
                jsonb_agg(jsonb_build_object('id', q.id, 'mode', q.mode, 'cheque_no', q.cheque_no, 'bank', q.bank, 'amount', q.amount, 'status', q.status,
                          'status_on', q.status_on, 'ledger_id', q.ledger_id, 'note', q.note, 'bounces', q.bounces, 'posted_on', x.coll_date) order by q.created_at) pays,
                sum(case when q.status = 'CLEARED' then q.amount else 0 end) col_amt,
                sum(case when q.status = 'CLEARED' and x.coll_date is null then q.amount else 0 end) ready_amt
           from due_payments q left join collections x on x.due_pay_id = q.id
          where q.company_id = p_company and (q.loan_id, q.due_no) in (select pick.loan_id, pick.due_no from pick)
          group by q.loan_id, q.due_no),
  ph as (select distinct g.loan_id from agent_collections g
          where g.company_id = p_company and g.coll_date between p_from and p_to and g.status in ('WAITING', 'APPROVED')
            and g.loan_id in (select pick.loan_id from pick)),
  -- what the receipts have paid on THIS due as on now (oldest first); a receipt that went to older dues is not counted here
  cv as (select pick.*, coalesce(nw.paid, pick.paid) paid_now
           from pick left join nw on nw.loan_id = pick.loan_id and nw.due_no = pick.due_no)
  select cv.loan_id, cv.due_no, cv.due_date, cv.mk_on, cv.show_on < p_from, coalesce(cv.mk_added, false), cv.amount, (cv.amount - cv.paid)::numeric,
         p.name, p.code, p.phone, ln.name, l.loan_date, l.frequency, l.every_days, l.n_dues, r.loan_amount,
         -- POSTED (shown "Posted": the week's saved Collections lines cover the due in full) comes FIRST, so a cheque or a
         -- not-collected mark that was then posted reads Posted (owner: "Posted full fills the line")
         case when cv.paid_now >= cv.amount then 'COLLECTED'
              when cv.mk_status = 'NOT_COLLECTED' and coalesce(cv.nc_on, p_from) >= p_from then 'NOT_COLLECTED'   -- marked in this week
              when cv.mk_status = 'CHEQUE' then 'CHEQUE'
              when cv.show_on > p_to then 'POSTPONED'
              when ph.loan_id is not null then 'PHONE'
              when cv.paid_now > cv.paid then 'PART'
              else 'OPEN' end,
         (cv.paid_now - cv.paid)::numeric, cv.cheque_no, cv.cheque_bank, cv.note,
         (select coalesce(u.name, u.login_name) from app_users u where u.user_id = cv.updated_by limit 1), cv.updated_at,
         coalesce(lt.od, 0)::numeric, lt.last, coalesce(lt.bal, 0)::numeric, ld.descr, ld.pr_name,
         -- what is still left on the due as on now: a part payment's rest
         greatest(0, cv.amount - cv.paid_now)::numeric,
         case when cv.mk_status = 'NOT_COLLECTED' then cv.nc_on end, coalesce(cv.pp_count, 0),
         coalesce(py.pays, '[]'::jsonb), coalesce(py.col_amt, 0)::numeric, coalesce(py.ready_amt, 0)::numeric
    from cv join loans l on l.id = cv.loan_id
    join loan_rpt_loans(p_company) r on r.id = l.id
    join parties p on p.id = l.party_id
    left join lines ln on ln.id = p.line_id
    left join ph on ph.loan_id = cv.loan_id
    left join lt on lt.loan_id = cv.loan_id
    left join py on py.loan_id = cv.loan_id and py.due_no = cv.due_no
    left join loan_dues ld on ld.loan_id = cv.loan_id and ld.due_no = cv.due_no
   order by cv.show_on, ln.name nulls last, p.name, l.loan_date, cv.due_no;
end $$;

revoke execute on function dues_list(uuid, date, date) from public;
grant execute on function dues_list(uuid, date, date) to authenticated;

-- add or change one payment of a due (p_id null = a new one); returns its id
create or replace function due_pay_save(p_company uuid, p_id uuid, p_loan uuid, p_due_no integer, p_mode text, p_cheque_no text, p_bank text,
                                        p_amount numeric, p_status text, p_date date, p_ledger uuid, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare lo record; old due_payments; nid uuid; md text := upper(coalesce(nullif(btrim(p_mode), ''), 'CHEQUE'));
        st text := upper(coalesce(nullif(btrim(p_status), ''), 'EXPECTED')); chq text := nullif(btrim(coalesce(p_cheque_no, '')), '');
        bk text := nullif(btrim(coalesce(p_bank, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), ''); posted date; det jsonb;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change the dues list' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select l.id, p.name into lo from loans l join parties p on p.id = l.party_id where l.id = p_loan and l.company_id = p_company and l.parent_id is null;
  if lo.id is null then raise exception 'Loan not found'; end if;
  if not exists (select 1 from loan_dues d where d.loan_id = p_loan and d.due_no = p_due_no) then raise exception 'Due % is not on this loan', p_due_no; end if;
  if md not in ('CHEQUE', 'RTGS', 'CASH') then raise exception 'The mode must be Cheque, RTGS or Cash'; end if;
  if st not in ('EXPECTED', 'IN_HAND', 'PRESENTED', 'CLEARED', 'HELD', 'BOUNCED', 'RETURNED') then raise exception 'Unknown status %', st; end if;
  if md <> 'CHEQUE' and st in ('IN_HAND', 'PRESENTED', 'HELD', 'BOUNCED', 'RETURNED') then raise exception 'Only a cheque can be in hand, presented, held, bounced or returned'; end if;
  if coalesce(p_amount, 0) <= 0 or p_amount <> trunc(p_amount) then raise exception 'Type the amount in whole rupees'; end if;
  if length(chq) > 30 or length(bk) > 60 or length(nt) > 200 then raise exception 'The cheque number, bank or note is too long'; end if;
  if st = 'HELD' and nt is null then raise exception 'Type a note: why the cheque is held and what the customer promised'; end if;
  if p_ledger is not null and not exists (select 1 from ledger_accounts where id = p_ledger and kind = 'Bank' and active) then raise exception 'Choose a bank book'; end if;
  if p_id is not null then
    select * into old from due_payments where id = p_id and company_id = p_company for update;
    if old.id is null then raise exception 'Payment not found'; end if;
    select x.coll_date into posted from collections x where x.due_pay_id = p_id limit 1;
    if posted is not null and (old.amount <> p_amount or old.status <> st or old.mode <> md) then
      raise exception 'This payment is in the Collections of %: delete that line on the Collections sheet first', to_char(posted, 'DD/MM/YYYY');
    end if;
    update due_payments set mode = md, cheque_no = chq, bank = bk, amount = p_amount, status = st,
           status_on = case when st = 'EXPECTED' then null when st = old.status and p_date is null then old.status_on else coalesce(p_date, current_date) end,
           ledger_id = p_ledger, note = nt, bounces = bounces + case when st = 'BOUNCED' and old.status <> 'BOUNCED' then 1 else 0 end,
           updated_by = auth.uid(), updated_at = now()
     where id = p_id;
    nid := p_id;
    det := jsonb_strip_nulls(jsonb_build_object('due', p_due_no, 'cheque', chq,
             'amount', case when old.amount <> p_amount then jsonb_build_array(old.amount, p_amount) end,
             'status', case when old.status <> st then jsonb_build_array(old.status, st) end, 'note', nt));
  else
    insert into due_payments (company_id, loan_id, due_no, mode, cheque_no, bank, amount, status, status_on, ledger_id, note, bounces, created_by, updated_by)
    values (p_company, p_loan, p_due_no, md, chq, bk, p_amount, st, case when st = 'EXPECTED' then null else coalesce(p_date, current_date) end, p_ledger, nt,
            case when st = 'BOUNCED' then 1 else 0 end, auth.uid(), auth.uid())
    returning id into nid;
    det := jsonb_strip_nulls(jsonb_build_object('due', p_due_no, 'mode', md, 'cheque', chq, 'amount', p_amount, 'status', st, 'note', nt));
  end if;
  perform act_put(act_ws_of(p_company), p_company, case when p_id is null then 'add' else 'change' end, 'Dues list', p_loan::text || '/' || p_due_no,
                  lo.name || ' · due ' || p_due_no || ': payment ' || lower(md) || coalesce(' ' || chq, '') || ' ' || to_char(p_amount, 'FM99,99,99,99,990') || ' ' || lower(replace(st, '_', ' ')), det);
  return nid;
end $$;
revoke all on function due_pay_save(uuid, uuid, uuid, integer, text, text, text, numeric, text, date, uuid, text) from public, anon;
grant execute on function due_pay_save(uuid, uuid, uuid, integer, text, text, text, numeric, text, date, uuid, text) to authenticated;

create or replace function due_pay_delete(p_company uuid, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare old due_payments; posted date; nm text;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change the dues list' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select * into old from due_payments where id = p_id and company_id = p_company for update;
  if old.id is null then return; end if;
  select x.coll_date into posted from collections x where x.due_pay_id = p_id limit 1;
  if posted is not null then raise exception 'This payment is in the Collections of %: delete that line on the Collections sheet first', to_char(posted, 'DD/MM/YYYY'); end if;
  delete from due_payments where id = p_id;
  select p.name into nm from loans l join parties p on p.id = l.party_id where l.id = old.loan_id;
  perform act_put(act_ws_of(p_company), p_company, 'delete', 'Dues list', old.loan_id::text || '/' || old.due_no,
                  coalesce(nm, '?') || ' · due ' || old.due_no || ': payment ' || lower(old.mode) || coalesce(' ' || old.cheque_no, '') || ' ' || to_char(old.amount, 'FM99,99,99,99,990') || ' removed',
                  jsonb_strip_nulls(jsonb_build_object('due', old.due_no, 'cheque', old.cheque_no, 'amount', old.amount, 'status', old.status)));
end $$;
revoke all on function due_pay_delete(uuid, uuid) from public, anon;
grant execute on function due_pay_delete(uuid, uuid) to authenticated;
