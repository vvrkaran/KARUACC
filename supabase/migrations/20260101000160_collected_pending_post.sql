-- COLLECTED - PENDING POST (owner, 27/12/2026: "Payment collection in three ways: 1. Direct Collection entry 2. Cheque
-- realized (after cheque presented status earlier) 3. Collected by line person or other source in the area (part or
-- full). Now 2 & 3 also should be treated as collected 'Collected-Pending Post'"; before: "Collected by other companies",
-- "Collected part cash" heard informally, recorded against the due, imported into Collections once confirmed).
--   due_payments gets "collected_by" (who has the money: line person, office, another company ...; free text, at most 60)
--   due_pay_save takes it as a 13th argument; the old 12-argument call (an app not yet updated) keeps the stored value.
--   dues_list returns it in each payment ("by"). The Dues list screen shows a due with a realised cheque / collected cash
--   not yet on a Collections sheet as "Collected - pending post" (part: "Part collected - pending post"); the Collections
--   screen's F7 already loads those payments as lines (migration 142), unchanged.
-- Adds one empty column; no existing row changes. Safe to re-run.

alter table due_payments add column if not exists collected_by text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'due_payments_collected_by_len') then
    alter table due_payments add constraint due_payments_collected_by_len check (length(collected_by) <= 60);
  end if;
end $$;

create or replace function due_pay_save(p_company uuid, p_id uuid, p_loan uuid, p_due_no integer, p_mode text, p_cheque_no text, p_bank text,
                                        p_amount numeric, p_status text, p_date date, p_ledger uuid, p_note text, p_by text)
returns uuid language plpgsql security definer set search_path = public as $$
declare lo record; old due_payments; nid uuid; md text := upper(coalesce(nullif(btrim(p_mode), ''), 'CHEQUE'));
        st text := upper(coalesce(nullif(btrim(p_status), ''), 'EXPECTED')); chq text := nullif(btrim(coalesce(p_cheque_no, '')), '');
        bk text := nullif(btrim(coalesce(p_bank, '')), ''); cb text := nullif(btrim(coalesce(p_by, '')), ''); nt text := nullif(btrim(coalesce(p_note, '')), ''); posted date; det jsonb;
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
  if length(cb) > 60 then raise exception 'Collected by is too long (at most 60 letters)'; end if;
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
           ledger_id = p_ledger, note = nt, collected_by = cb, bounces = bounces + case when st = 'BOUNCED' and old.status <> 'BOUNCED' then 1 else 0 end,
           updated_by = auth.uid(), updated_at = now()
     where id = p_id;
    nid := p_id;
    det := jsonb_strip_nulls(jsonb_build_object('due', p_due_no, 'cheque', chq,
             'amount', case when old.amount <> p_amount then jsonb_build_array(old.amount, p_amount) end,
             'status', case when old.status <> st then jsonb_build_array(old.status, st) end, 'note', nt,
             'by', case when coalesce(old.collected_by, '') <> coalesce(cb, '') then jsonb_build_array(old.collected_by, cb) end));
  else
    insert into due_payments (company_id, loan_id, due_no, mode, cheque_no, bank, amount, status, status_on, ledger_id, note, collected_by, bounces, created_by, updated_by)
    values (p_company, p_loan, p_due_no, md, chq, bk, p_amount, st, case when st = 'EXPECTED' then null else coalesce(p_date, current_date) end, p_ledger, nt, cb,
            case when st = 'BOUNCED' then 1 else 0 end, auth.uid(), auth.uid())
    returning id into nid;
    det := jsonb_strip_nulls(jsonb_build_object('due', p_due_no, 'mode', md, 'cheque', chq, 'amount', p_amount, 'status', st, 'note', nt, 'by', cb));
  end if;
  perform act_put(act_ws_of(p_company), p_company, case when p_id is null then 'add' else 'change' end, 'Dues list', p_loan::text || '/' || p_due_no,
                  lo.name || ' · due ' || p_due_no || ': payment ' || lower(md) || coalesce(' ' || chq, '') || ' ' || to_char(p_amount, 'FM99,99,99,99,990') || ' ' || lower(replace(st, '_', ' ')), det);
  return nid;
end $$;
revoke all on function due_pay_save(uuid, uuid, uuid, integer, text, text, text, numeric, text, date, uuid, text, text) from public, anon;
grant execute on function due_pay_save(uuid, uuid, uuid, integer, text, text, text, numeric, text, date, uuid, text, text) to authenticated;

-- the 12-argument call of an app not yet updated: same as before, the stored "collected by" kept
create or replace function due_pay_save(p_company uuid, p_id uuid, p_loan uuid, p_due_no integer, p_mode text, p_cheque_no text, p_bank text,
                                        p_amount numeric, p_status text, p_date date, p_ledger uuid, p_note text)
returns uuid language sql security definer set search_path = public as $$
  select due_pay_save(p_company, p_id, p_loan, p_due_no, p_mode, p_cheque_no, p_bank, p_amount, p_status, p_date, p_ledger, p_note,
                      (select d.collected_by from due_payments d where d.id = p_id and d.company_id = p_company))
$$;
revoke all on function due_pay_save(uuid, uuid, uuid, integer, text, text, text, numeric, text, date, uuid, text) from public, anon;
grant execute on function due_pay_save(uuid, uuid, uuid, integer, text, text, text, numeric, text, date, uuid, text) to authenticated;

create or replace function dues_list(p_company uuid, p_from date, p_to date)
returns table(loan_id uuid, due_no integer, due_date date, expect_on date, carried boolean, added boolean, amount numeric, to_pay numeric,
              customer text, party_code text, phone text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, state text, paid_week numeric, cheque_no text, cheque_bank text, note text, by_name text, at timestamptz,
              overdue numeric, last_due date, balance numeric, descr text, pr_name text, left_now numeric, nc_on date, pp_count integer, pays jsonb, col_amt numeric, ready_amt numeric, short numeric, by_past boolean)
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
  a as (select * from al where al.paid + al.short < al.amount),
  -- per loan, AS ON NOW: overdue = dues dated before the week still unpaid (so Overdue + To pay = Loan detail's Pending),
  -- the balance, the last due (the closing date)
  lt as (select nw.loan_id, sum(case when nw.due_date < p_from then nw.amount - nw.paid else 0 end) od,
                sum(nw.amount - nw.paid) bal, max(nw.due_date) last,
                sum(nw.short) short from nw group by nw.loan_id),          -- the tolerated short as on now (migration 144)
  m as (select * from due_list_marks k where k.company_id = p_company),
  c as (select a.*, m.added mk_added, m.expect_on mk_on, m.status mk_status, m.cheque_no, m.cheque_bank, m.note, m.updated_by, m.updated_at, m.nc_on, m.pp_count, coalesce(m.by_past, false) mk_by_past,
               coalesce(m.expect_on, a.due_date) show_on
          from a left join m on m.loan_id = a.loan_id and m.due_no = a.due_no),
  pick0 as (select c.* from c
            where (c.show_on between p_from and p_to)                                              -- expected in the week
               or (c.due_date between p_from and p_to and c.mk_on > p_to)                          -- rescheduled after it
               or (c.show_on < p_from and (c.mk_added or c.mk_on is not null) and c.mk_status = 'OPEN')   -- carried
               -- 141: a due marked Not collected stays on every later week until it is paid or postponed
               or (c.show_on < p_from and c.mk_status = 'NOT_COLLECTED' and coalesce(c.nc_on, p_from) <= p_to)),
  -- 156 PROMISE BROKEN: an old due moved in from Past dues leaves the weekly list when it missed 2 weeks (the list's week starts
  -- more than 7 days after its expected date) or was postponed twice; it goes back to Past dues for a new decision
  pick as (select pk.* from pick0 pk
            where not (pk.mk_by_past and coalesce(pk.mk_status, 'OPEN') <> 'CHEQUE' and (p_from > pk.show_on + 7 or coalesce(pk.pp_count, 0) >= 2))),
  -- the payments of the listed dues (migration 142), each with the Collections day it is on (posted_on)
  py as (select q.loan_id, q.due_no,
                jsonb_agg(jsonb_build_object('id', q.id, 'mode', q.mode, 'cheque_no', q.cheque_no, 'bank', q.bank, 'amount', q.amount, 'status', q.status,
                          'status_on', q.status_on, 'ledger_id', q.ledger_id, 'note', q.note, 'bounces', q.bounces, 'posted_on', x.coll_date, 'by', q.collected_by) order by q.created_at) pays,
                sum(case when q.status = 'CLEARED' then q.amount else 0 end) col_amt,
                sum(case when q.status = 'CLEARED' and x.coll_date is null then q.amount else 0 end) ready_amt
           from due_payments q left join collections x on x.due_pay_id = q.id
          where q.company_id = p_company and (q.loan_id, q.due_no) in (select pick.loan_id, pick.due_no from pick)
          group by q.loan_id, q.due_no),
  ph as (select distinct g.loan_id from agent_collections g
          where g.company_id = p_company and g.coll_date between p_from and p_to and g.status in ('WAITING', 'APPROVED')
            and g.loan_id in (select pick.loan_id from pick)),
  -- what the receipts have paid on THIS due as on now (oldest first); a receipt that went to older dues is not counted here
  cv0 as (select pick.*, coalesce(nw.paid, pick.paid) paid_now, coalesce(nw.short, 0) short_now
           from pick left join nw on nw.loan_id = pick.loan_id and nw.due_no = pick.due_no),
  -- THIS WEEK'S RECEIPTS PAY THIS WEEK'S DUES FIRST (migration 146, owner: "current payment going to an old due; in reality
  -- he is paying at least"): the money received in the week covers the week's dues of the loan (oldest of them first);
  -- only the rest goes to the older dues (they show in the Past dues list). The books still pay the oldest due first.
  wk as (select c.loan_id, sum(c.amount) amt from loan_rpt_colls(p_company, greatest(current_date, p_to)) c
          where c.coll_date between p_from and p_to and due_wk(p_company) group by c.loan_id),
  cv as (select cv0.*,
                case when cv0.due_date between p_from and p_to then
                  least(greatest(0, cv0.amount - cv0.paid), greatest(0, coalesce(wk.amt, 0) - coalesce(sum(case when cv0.due_date between p_from and p_to then greatest(0, cv0.amount - cv0.paid) else 0 end)
                        over (partition by cv0.loan_id order by cv0.due_no rows between unbounded preceding and 1 preceding), 0)))
                else 0 end wk_paid
           from cv0 left join wk on wk.loan_id = cv0.loan_id)
  select cv.loan_id, cv.due_no, cv.due_date, cv.mk_on, cv.show_on < p_from, coalesce(cv.mk_added, false), cv.amount, (cv.amount - cv.paid)::numeric,
         p.name, p.code, p.phone, ln.name, l.loan_date, l.frequency, l.every_days, l.n_dues, r.loan_amount,
         -- POSTED (shown "Posted": the week's saved Collections lines cover the due in full) comes FIRST, so a cheque or a
         -- not-collected mark that was then posted reads Posted (owner: "Posted full fills the line")
         case when cv.paid_now + cv.short_now >= cv.amount then 'COLLECTED'
              -- ADJUSTED (switch duewk = week; owner: "make this status different instead of Posted"): the week's money
              -- covers the due here, but the books (oldest first, Loan detail) put it on an older due
              when cv.paid + cv.wk_paid + cv.short_now >= cv.amount then 'ADJUSTED'
              when cv.mk_status = 'NOT_COLLECTED' and coalesce(cv.nc_on, p_from) >= p_from then 'NOT_COLLECTED'   -- marked in this week
              when cv.mk_status = 'CHEQUE' then 'CHEQUE'
              when cv.show_on > p_to then 'POSTPONED'
              when ph.loan_id is not null then 'PHONE'
              when cv.paid_now > cv.paid then 'PART'
              when cv.wk_paid > 0 then 'PART_ADJ'
              else 'OPEN' end,
         greatest(cv.paid_now - cv.paid, cv.wk_paid)::numeric, cv.cheque_no, cv.cheque_bank, cv.note,
         (select coalesce(u.name, u.login_name) from app_users u where u.user_id = cv.updated_by limit 1), cv.updated_at,
         (coalesce(lt.od, 0) + greatest(0, sum(case when cv.due_date between p_from and p_to then cv.wk_paid - (cv.paid_now - cv.paid) else 0 end) over (partition by cv.loan_id)))::numeric, lt.last, coalesce(lt.bal, 0)::numeric, ld.descr, ld.pr_name,
         -- what is still left on the due as on now: a part payment's rest
         greatest(0, cv.amount - greatest(cv.paid_now, cv.paid + cv.wk_paid))::numeric,
         case when cv.mk_status = 'NOT_COLLECTED' then cv.nc_on end, coalesce(cv.pp_count, 0),
         coalesce(py.pays, '[]'::jsonb), coalesce(py.col_amt, 0)::numeric, coalesce(py.ready_amt, 0)::numeric,
         coalesce(lt.short, 0)::numeric, cv.mk_by_past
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

