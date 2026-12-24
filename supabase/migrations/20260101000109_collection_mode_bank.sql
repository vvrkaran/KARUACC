-- COLLECTION MODE "BANK" (owner: "Loan detail: instead of CASH A/C place the Mode; in the mode list the text Bank instead of
-- Cheque; update all existing collections' mode to Bank (currently all loaded as Cash)").
-- 1. rpt_loan_detail: each collection also gives its Mode (collections.pay_mode: CASH / RTGS / CHEQUE / GPAY; the app now
--    calls CHEQUE "Bank"). Everything else as in migration 085.
-- 2. Every collection whose Mode is Cash becomes Bank (CHEQUE), once. The Mode is a label for the totals only: no posting,
--    no account changes. Collections imported from the old DOS program are locked against changes (migration 057), so the
--    lock is switched off for this one update (app.coll_edit, local to this block). RTGS and GPay are left as they are.
-- 3. act_pm: the activity log says Bank for CHEQUE.

-- the word for a mode in the activity log (migration 081): CHEQUE is now "Bank" (rows written before keep their words)
create or replace function act_pm(p text) returns text language sql immutable as $$
  select case p when 'CASH' then 'Cash' when 'RTGS' then 'RTGS' when 'CHEQUE' then 'Bank' when 'GPAY' then 'GPay' else p end
$$;

create or replace function rpt_loan_detail(p_loan uuid, p_ason date, p_company uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l record; r record; co uuid;
begin
  select lo.*, p.name pname, p.code pcode, ln.name lname into l
    from loans lo join parties p on p.id = lo.party_id left join lines ln on ln.id = p.line_id
   where lo.id = p_loan and lo.parent_id is null;
  if not found then raise exception 'Loan not found'; end if;
  co := coalesce(p_company, l.company_id);
  perform 1 from report_companies(co, false);
  select * into r from loan_rpt_loans(co) x where x.id = p_loan;
  if not found then raise exception 'Loan not found'; end if;
  return jsonb_build_object(
    'loan', jsonb_build_object('id', l.id, 'loan_no', l.loan_no, 'old_no', l.old_no, 'customer', l.pname, 'party_code', l.pcode, 'line_name', l.lname,
                               'loan_date', l.loan_date, 'frequency', l.frequency, 'every_days', l.every_days, 'n_dues', l.n_dues,
                               'loan_amount', r.loan_amount, 'interest', r.interest, 'documents', r.documents, 'status', l.status, 'narration', l.narration,
                               'share', case when co <> l.company_id then round(r.f * 100, 2) end,
                               'full_amount', case when co <> l.company_id then l.loan_amount end),
    'dues', coalesce((select jsonb_agg(jsonb_build_object('due_no', a.due_no, 'due_date', a.due_date, 'amount', a.amount, 'paid', a.paid,
                                                         'paid_on', a.paid_on) order by a.due_no)
                        from loan_due_alloc(co, greatest(p_ason, l.loan_date), p_loan) a), '[]'),
    'collections', coalesce((select jsonb_agg(jsonb_build_object('coll_date', c.coll_date, 'line_no', c.line_no, 'amount', c.amount, 'book', la.name,
                                                                'mode', coalesce(cc.pay_mode, 'CASH'), 'narration', c.narration)
                                              order by c.coll_date, c.line_no)
                               from loan_rpt_colls(co, p_ason, p_loan) c left join ledger_accounts la on la.id = c.ledger_id
                               left join collections cc on cc.id = c.id), '[]'));
end $$;
revoke all on function rpt_loan_detail(uuid, date, uuid) from public;
grant execute on function rpt_loan_detail(uuid, date, uuid) to authenticated;

do $$
begin
  perform set_config('app.coll_edit', 'on', true);
  update collections set pay_mode = 'CHEQUE' where coalesce(pay_mode, 'CASH') = 'CASH';
  perform set_config('app.coll_edit', '', true);
end $$;
