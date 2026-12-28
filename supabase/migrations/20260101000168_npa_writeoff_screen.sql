-- NPA & WRITE-OFF SCREEN (owner, 28/12/2026: "the client agreed to manually mark NPA, so NPA will be a permanent flag for
-- queries. Provide an option to mark NPA and Write off in one screen: select all, then Mark NPA; there itself write off by
-- multiselect. Write-off condition: it should first be marked NPA").
--   npa_wo_list      the company's loans for the screen: active / marked NPA / written off, with the closing date (last
--                    due), collected, last paid, balance, the NPA mark and the write-off; "suggest" = active, not marked
--                    NPA, closing date or last payment more than the NPA days before the as-on date (a hint to mark)
--   set_loan_npa_many  set_loan_npa for many loans, one note; each loan on its own (a refused one does not stop the rest)
--   loan_writeoff    now refuses a loan that is not marked NPA (it no longer marks it NPA by itself; the rest unchanged)
-- LIVE DATA: adds functions and changes one check; no rows, columns or settings are changed.


create or replace function npa_wo_list(p_company uuid, p_ason date)
returns table(loan_id uuid, customer text, line_name text, loan_date date, frequency text, every_days integer, n_dues integer,
              loan_amount numeric, closing date, collected numeric, last_paid date, balance numeric, status text,
              npa_mode text, npa_note text, npa_at timestamptz, npa_by text, wo_date date, wo_amount numeric, suggest boolean)
language plpgsql stable security definer set search_path = public as $$
declare a date := coalesce(p_ason, current_date); nd integer;
begin
  perform 1 from report_companies(p_company, false);     -- access check
  nd := npa_days(p_company);
  return query
  with c as (select x.loan_id, sum(x.amount) tot, max(x.coll_date) last from collections x
              where x.company_id = p_company and x.coll_date <= a group by x.loan_id),
  l as (select lo.* from loans lo where lo.company_id = p_company and lo.parent_id is null and lo.loan_date <= a)
  select l.id, p.name::text, ln.name::text, l.loan_date, l.frequency, l.every_days, l.n_dues, l.loan_amount,
         (select d.due_date from loan_dues d where d.loan_id = l.id order by d.due_no desc limit 1),
         coalesce(c.tot, 0)::numeric, c.last, (l.loan_amount - coalesce(c.tot, 0))::numeric, l.status,
         m.mode, m.note, m.set_at, (select coalesce(nullif(u.name, ''), u.login_name) from app_users u where u.user_id = m.set_by limit 1)::text,
         w.wo_date, w.amount,
         (l.status = 'ACTIVE' and l.loan_amount - coalesce(c.tot, 0) > 0 and w.loan_id is null and m.mode is distinct from 'NPA'
          and ((select d.due_date from loan_dues d where d.loan_id = l.id order by d.due_no desc limit 1) < a - nd
               or coalesce(c.last, l.loan_date) < a - nd))
    from l join parties p on p.id = l.party_id left join lines ln on ln.id = p.line_id
    left join c on c.loan_id = l.id left join loan_npa_marks m on m.loan_id = l.id left join loan_writeoffs w on w.loan_id = l.id
   where (l.status = 'ACTIVE' and l.loan_amount - coalesce(c.tot, 0) > 0) or m.mode = 'NPA' or w.loan_id is not null   -- not fully paid, or NPA / written off
   order by p.name, l.loan_date;
end $$;
revoke all on function npa_wo_list(uuid, date) from public, anon;
grant execute on function npa_wo_list(uuid, date) to authenticated;

create or replace function set_loan_npa_many(p_loans uuid[], p_mode text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare id uuid; bad jsonb := '[]'; ok integer := 0;
begin
  if not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can mark a loan NPA / Live' using errcode = '42501'; end if;
  if nullif(trim(coalesce(p_note, '')), '') is null then raise exception 'Type the reason'; end if;
  if coalesce(array_length(p_loans, 1), 0) = 0 then raise exception 'Choose at least one loan'; end if;
  if array_length(p_loans, 1) > 2000 then raise exception 'At most 2,000 loans at a time'; end if;
  foreach id in array p_loans loop
    begin
      perform set_loan_npa(id, p_mode, p_note); ok := ok + 1;
    exception when others then bad := bad || jsonb_build_object('loan_id', id, 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('ok', ok, 'failed', bad);
end $$;
revoke all on function set_loan_npa_many(uuid[], text, text) from public, anon;
grant execute on function set_loan_npa_many(uuid[], text, text) to authenticated;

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
  -- 168: a loan is written off only after it was marked NPA (owner, 28/12/2026)
  if not exists (select 1 from loan_npa_marks m where m.loan_id = p_loan and m.mode = 'NPA') then
    raise exception 'Mark the loan NPA first (Loan reports > NPA & Write-off)'; end if;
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
