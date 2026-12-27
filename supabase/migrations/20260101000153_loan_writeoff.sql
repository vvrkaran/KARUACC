-- LOAN WRITE-OFF, STILL CLAIMABLE (owner: "a mechanism to do write-off but rarely we should be able to collect";
-- chose the technical write-off: "written off, not waived"). Safe to re-run.
--
-- 1. WRITE-OFF (loan_writeoff, administrator only, a loan of a loan company, not a branch): the loan's balance on the
--    write-off date leaves the books: Loan write-off head Dr / the Loan head Cr, posted as source 'loan' with source id
--    'wo:<loan id>' (a Common company: in full in its own books AND in each branch by the branch's own balance of its
--    share: branch loan amount less its share of the collections, coll_split_parts, so each branch's Loan A/C for the
--    loan goes to 0). The date must be on or after the loan's last collection (later receipts are recoveries) and in an
--    open financial year / unlocked period (repost_source checks it). The loan is marked NPA by hand (loan_npa_marks,
--    note "Written off: <reason>"), so every live report, the Forecast and the Dues list leave it out as they leave out
--    NPA loans; the mark it had before is kept and put back by Undo.
-- 2. THE CLAIM STAYS: the customer still owes the money (the loan's own balance = loan amount - collections is not
--    touched). A receipt dated AFTER the write-off date is typed in Collections as usual and posted to the NEW head
--    "Bad debts recovered" (head key bad_recovered, income) instead of the Loan head (post_collection_day), so the
--    write-off stays as it is and the recovery shows as income; the claim falls by it.
-- 3. UNDO (loan_writeoff_undo, administrator): only while no receipt came after the write-off date; the posting is
--    removed (refused by repost_source in a locked period / finalized year) and the earlier NPA mark comes back.
-- 4. A written-off loan cannot be deleted or have its amount / date / customer changed (undo the write-off first).
-- 5. rpt_writeoffs(company, ason): the Written-off register (a branch: its share); loan_wo_ids(company): the ids only.
-- Every write-off / undo writes a 'Loans' row in the Activity log (a money row: never cleared) and loan_npa_log.

-- the new head
do $$ begin
  alter table account_heads drop constraint if exists account_heads_head_key_check;
  alter table account_heads add constraint account_heads_head_key_check check (head_key in
    ('cash','loan','interest','documents','collections','mediator_commission','pending_loans','loan_writeoff','bad_recovered'));
end $$;

create or replace function head_label(k text) returns text language sql immutable as $$
  select case k when 'cash' then 'Cash account' when 'loan' then 'Loan account' when 'interest' then 'Interest account'
    when 'documents' then 'Document charges' when 'collections' then 'Collections account'
    when 'mediator_commission' then 'Mediator commission' when 'pending_loans' then 'Pending loans A/c'
    when 'loan_writeoff' then 'Loan write-off' when 'bad_recovered' then 'Bad debts recovered' else k end
$$;

create table if not exists loan_writeoffs (
  loan_id    uuid primary key references loans(id),
  company_id uuid not null references companies(id),
  wo_date    date not null,
  amount     numeric(14,2) not null check (amount > 0),
  reason     text not null,
  wo_by      uuid,
  wo_at      timestamptz not null default now(),
  prev_mode  text, prev_note text, prev_by uuid, prev_at timestamptz
);
alter table loan_writeoffs enable row level security;
revoke all on loan_writeoffs from public, anon, authenticated;

-- a written-off loan: no delete, no change of what the write-off was worked out from
create or replace function loans_wo_guard() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from loan_writeoffs w where w.loan_id = coalesce(old.parent_id, old.id)) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  -- an import that clears the loans (app.import / app.loan_import) takes the write-off with it (its postings are cleared too)
  if tg_op = 'DELETE' and (coalesce(current_setting('app.import', true), '') = 'on' or coalesce(current_setting('app.loan_import', true), '') = 'on') then
    delete from loan_writeoffs w where w.loan_id = old.id; return old;
  end if;
  if tg_op = 'DELETE' then raise exception 'This loan is written off. Undo the write-off first (Loan reports > Loan detail).'; end if;
  if new.loan_amount is distinct from old.loan_amount or new.loan_date is distinct from old.loan_date or new.party_id is distinct from old.party_id then
    raise exception 'This loan is written off: its amount, date and customer cannot change. Undo the write-off first.';
  end if;
  return new;
end $$;
drop trigger if exists loans_wo_guard on loans;
create trigger loans_wo_guard before update or delete on loans for each row execute function loans_wo_guard();

create or replace function wo_log(p_loan uuid, p_company uuid, p_kind text, p_title text, p_detail jsonb) returns void
language sql security definer set search_path = public as $$
  insert into activity_log (workspace_id, company_id, user_id, kind, area, ref, title, detail)
  select c.workspace_id, p_company, auth.uid(), p_kind, 'Loans', p_loan::text, p_title, p_detail from companies c where c.id = p_company
$$;
revoke all on function wo_log(uuid, uuid, text, text, jsonb) from public, authenticated;

create or replace function loan_writeoff(p_loan uuid, p_date date, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare lo loans; nm text; coll numeric; last_c date; amt numeric; heads jsonb; nar text; lines jsonb; nt text := nullif(left(trim(coalesce(p_reason, '')), 300), '');
        pm loan_npa_marks;
begin
  if current_role_name() is distinct from 'admin' then raise exception 'Only the administrator can write off a loan' using errcode = '42501'; end if;
  select * into lo from loans where id = p_loan and parent_id is null;
  if not found or not can_access_company(lo.company_id) then raise exception 'Loan not found'; end if;
  perform assert_company_feature(lo.company_id, 'loan');
  if nt is null then raise exception 'Type the reason for the write-off'; end if;
  if p_date is null then raise exception 'Enter the write-off date'; end if;
  if p_date < lo.loan_date then raise exception 'The write-off date is before the loan date'; end if;
  if exists (select 1 from loan_writeoffs w where w.loan_id = p_loan) then raise exception 'This loan is already written off'; end if;
  select coalesce(sum(c.amount), 0), max(c.coll_date) into coll, last_c from collections c where c.loan_id = p_loan;
  if last_c is not null and last_c > p_date then
    raise exception 'The loan has a collection on % after the write-off date. Write it off on or after that day.', to_char(last_c, 'DD/MM/YYYY');
  end if;
  amt := lo.loan_amount - coll;
  if amt <= 0 then raise exception 'Nothing to write off: the loan is fully collected'; end if;
  heads := get_heads(array['loan', 'loan_writeoff']);
  select p.name into nm from parties p where p.id = lo.party_id;
  nar := 'Loan write-off - ' || coalesce(nm, '') || ' - loan of ' || to_char(lo.loan_date, 'DD/MM/YYYY');
  with parts as (
    select lo.company_id co, amt part
    union all
    -- each branch: its share loan less its share of the collections (its own Loan A/C balance for this loan)
    select s.company_id, s.loan_amount - coalesce((select sum(sp.part) from coll_split_parts(null, array[p_loan]) sp where sp.company_id = s.company_id), 0)
      from loans s where s.parent_id = p_loan)
  select coalesce(jsonb_agg(x), '[]') into lines from (
    select jsonb_build_object('company_id', co, 'ledger_id', (heads->>'loan_writeoff')::uuid, 'amount', part, 'narration', nar) x from parts where part <> 0
    union all
    select jsonb_build_object('company_id', co, 'ledger_id', (heads->>'loan')::uuid, 'amount', -part, 'narration', nar) from parts where part <> 0) q;
  perform repost_source(lo.company_id, 'loan', 'wo:' || p_loan::text, p_date, lines);
  select * into pm from loan_npa_marks where loan_id = p_loan;
  insert into loan_writeoffs (loan_id, company_id, wo_date, amount, reason, wo_by, prev_mode, prev_note, prev_by, prev_at)
    values (p_loan, lo.company_id, p_date, amt, nt, auth.uid(), pm.mode, pm.note, pm.set_by, pm.set_at);
  insert into loan_npa_marks (loan_id, mode, note, set_by, set_at) values (p_loan, 'NPA', 'Written off: ' || nt, auth.uid(), p_date::timestamptz)
    on conflict (loan_id) do update set mode = excluded.mode, note = excluded.note, set_by = excluded.set_by, set_at = excluded.set_at;
  insert into loan_npa_log (loan_id, old_mode, new_mode, note, set_by) values (p_loan, pm.mode, 'NPA', 'Written off: ' || nt, auth.uid());
  perform wo_log(p_loan, lo.company_id, 'change', 'Written off · ' || to_char(p_date, 'DD/MM/YYYY') || ' · ' || to_char(amt, 'FM99,99,99,99,990'),
                 jsonb_build_object('write-off', amt, 'date', p_date, 'reason', nt));
  return jsonb_build_object('amount', amt, 'date', p_date);
end $$;
revoke all on function loan_writeoff(uuid, date, text) from public, anon;
grant execute on function loan_writeoff(uuid, date, text) to authenticated;

create or replace function loan_writeoff_undo(p_loan uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare w loan_writeoffs; nt text := nullif(left(trim(coalesce(p_reason, '')), 300), '');
begin
  if current_role_name() is distinct from 'admin' then raise exception 'Only the administrator can undo a write-off' using errcode = '42501'; end if;
  select * into w from loan_writeoffs where loan_id = p_loan;
  if not found or not can_access_company(w.company_id) then raise exception 'This loan is not written off'; end if;
  if nt is null then raise exception 'Type the reason'; end if;
  if exists (select 1 from collections c where c.loan_id = p_loan and c.coll_date > w.wo_date) then
    raise exception 'Money was recovered after the write-off, so it cannot be undone';
  end if;
  perform repost_source(w.company_id, 'loan', 'wo:' || p_loan::text, w.wo_date, '[]'::jsonb);
  delete from loan_writeoffs where loan_id = p_loan;
  if w.prev_mode is null then delete from loan_npa_marks where loan_id = p_loan;
  else update loan_npa_marks set mode = w.prev_mode, note = w.prev_note, set_by = w.prev_by, set_at = w.prev_at where loan_id = p_loan; end if;
  insert into loan_npa_log (loan_id, old_mode, new_mode, note, set_by) values (p_loan, 'NPA', w.prev_mode, 'Write-off undone: ' || nt, auth.uid());
  perform wo_log(p_loan, w.company_id, 'change', 'Write-off undone · ' || to_char(w.amount, 'FM99,99,99,99,990'), jsonb_build_object('reason', nt));
end $$;
revoke all on function loan_writeoff_undo(uuid, text) from public, anon;
grant execute on function loan_writeoff_undo(uuid, text) to authenticated;

-- a collection day: a receipt of a written-off loan dated after the write-off goes to Bad debts recovered
create or replace function post_collection_day(p_company uuid, p_date date) returns void
language plpgsql security definer set search_path = public as $$
declare heads jsonb; n integer; nar text; lines jsonb; ids uuid[]; hs uuid[]; rec boolean;
begin
  select count(*), array_agg(c.id), array_agg(distinct c.loan_id) into n, ids, hs from collections c where c.company_id = p_company and c.coll_date = p_date;
  rec := exists (select 1 from loan_writeoffs w where w.loan_id = any(coalesce(hs, '{}')) and w.wo_date < p_date);
  heads := get_heads(case when rec then array['cash', 'loan', 'bad_recovered'] else array['cash', 'loan'] end);
  nar := 'Collections ' || to_char(p_date, 'DD/MM/YYYY') || ' - ' || n || case when n = 1 then ' receipt' else ' receipts' end;
  with cp as (
    select p_company pco, c.ledger_id pledger, c.amount pamount, c.loan_id ploan from collections c where c.company_id = p_company and c.coll_date = p_date
    union all
    select sp.company_id, c.ledger_id, sp.part, c.loan_id from coll_split_parts(null, hs) sp join collections c on c.id = sp.coll_id where sp.coll_id = any(ids)),
  cq as (select cp.*, case when exists (select 1 from loan_writeoffs w where w.loan_id = cp.ploan and w.wo_date < p_date)
                           then (heads->>'bad_recovered')::uuid else (heads->>'loan')::uuid end pcr from cp)
  select coalesce(jsonb_agg(x), '[]') into lines from (
    select jsonb_build_object('company_id', pco, 'ledger_id', pledger, 'amount', sum(pamount), 'narration', nar) x from cq group by pco, pledger having sum(pamount) <> 0
    union all
    select jsonb_build_object('company_id', pco, 'ledger_id', pcr, 'amount', -sum(pamount), 'narration',
             nar || case when pcr = (heads->>'loan')::uuid then '' else ' (recovered, written-off loans)' end)
      from cq group by pco, pcr having sum(pamount) <> 0) q;
  perform repost_source(p_company, 'collection', p_company::text || '|' || p_date::text, p_date, case when n = 0 then '[]'::jsonb else lines end);
end $$;
revoke all on function post_collection_day(uuid, date) from public;
revoke all on function post_collection_day(uuid, date) from authenticated;

-- a written-off loan stays NPA: Keep live / Automatic are refused until the write-off is undone
create or replace function set_loan_npa(p_loan uuid, p_mode text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare lo record; old text; nt text := nullif(left(trim(coalesce(p_note, '')), 300), '');
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can mark a loan NPA / Live' using errcode = '42501'; end if;
  select * into lo from loans where id = p_loan and parent_id is null;
  if not found or not can_access_company(lo.company_id) then raise exception 'Loan not found'; end if;
  if exists (select 1 from loan_writeoffs w where w.loan_id = p_loan) then raise exception 'This loan is written off. Undo the write-off first.'; end if;
  if p_mode is not null and p_mode not in ('NPA', 'LIVE') then raise exception 'Choose NPA, Keep live or Automatic'; end if;
  if nt is null then raise exception 'Type the reason'; end if;
  select mode into old from loan_npa_marks where loan_id = p_loan;
  if old is not distinct from p_mode then return; end if;
  if p_mode is null then delete from loan_npa_marks where loan_id = p_loan;
  else
    insert into loan_npa_marks (loan_id, mode, note, set_by, set_at) values (p_loan, p_mode, nt, auth.uid(), now())
      on conflict (loan_id) do update set mode = excluded.mode, note = excluded.note, set_by = excluded.set_by, set_at = excluded.set_at;
  end if;
  insert into loan_npa_log (loan_id, old_mode, new_mode, note, set_by) values (p_loan, old, p_mode, nt, auth.uid());
end $$;
revoke all on function set_loan_npa(uuid, text, text) from public;
grant execute on function set_loan_npa(uuid, text, text) to authenticated;

-- the register (a branch: its share of each figure, by branch loan amount / loan amount)
create or replace function rpt_writeoffs(p_company uuid, p_ason date)
returns table(loan_id uuid, customer text, phone text, line_name text, loan_date date, frequency text, every_days integer,
              loan_amount numeric, wo_date date, wo_amount numeric, recovered numeric, claim numeric, receipts integer,
              last_coll date, reason text, wo_by text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);
  return query
  with r as (select x.id, x.loan_amount from loan_rpt_loans(p_company) x),
  w as (select w.*, r.loan_amount ra, r.loan_amount / nullif(l.loan_amount, 0) f from loan_writeoffs w join r on r.id = w.loan_id join loans l on l.id = w.loan_id
         where w.wo_date <= coalesce(p_ason, current_date)),
  c as (select c.loan_id, sum(c.amount) tot, count(*)::integer n, max(c.coll_date) last
          from loan_rpt_colls(p_company, coalesce(p_ason, current_date)) c join w on w.loan_id = c.loan_id and c.coll_date > w.wo_date group by c.loan_id)
  select w.loan_id, p.name, p.phone, ln.name, l.loan_date, l.frequency, l.every_days, w.ra,
         w.wo_date, round(w.amount * w.f)::numeric, coalesce(c.tot, 0)::numeric, greatest(0, round(w.amount * w.f) - coalesce(c.tot, 0))::numeric,
         coalesce(c.n, 0), c.last, w.reason,
         (select coalesce(nullif(u.name, ''), u.login_name) from app_users u where u.user_id = w.wo_by limit 1)
    from w join loans l on l.id = w.loan_id join parties p on p.id = l.party_id left join lines ln on ln.id = p.line_id
    left join c on c.loan_id = w.loan_id
   order by w.wo_date desc, p.name;
end $$;
revoke all on function rpt_writeoffs(uuid, date) from public, anon;
grant execute on function rpt_writeoffs(uuid, date) to authenticated;

create or replace function loan_wo_ids(p_company uuid)
returns table(loan_id uuid, wo_date date)
language plpgsql stable security definer set search_path = public as $$
begin
  perform 1 from report_companies(p_company, false);
  return query select w.loan_id, w.wo_date from loan_writeoffs w where w.loan_id in (select x.id from loan_rpt_loans(p_company) x);
end $$;
revoke all on function loan_wo_ids(uuid) from public, anon;
grant execute on function loan_wo_ids(uuid) to authenticated;
