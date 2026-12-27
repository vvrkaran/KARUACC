-- LOAN LEDGER DATES (owner: "Give generalized heading (Eff. Date / Posting Date) for loan ledger. Also eff. date is the same
-- as posting date for old loans. Check this date."): rpt_loan_detail's loan carries eff_date again. Migration 135 added it,
-- but migration 143 / 144 rewrote the function without it, so Loan detail's rates counted from the loan date and the
-- pop-ups could not show the effective date. (Old loans have eff_date = loan date, migration 135.) Safe to re-run.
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
                               'loan_date', l.loan_date, 'eff_date', l.eff_date, 'frequency', l.frequency, 'every_days', l.every_days, 'n_dues', l.n_dues,
                               'loan_amount', r.loan_amount, 'interest', r.interest, 'documents', r.documents, 'status', l.status, 'narration', l.narration,
                               'mediator_name', nullif(l.mediator_name, ''),
                               'mediator_amount', case when coalesce(l.mediator_amount, 0) <> 0 then case when co <> l.company_id
                                 then coalesce((select b.mediator_amount from loans b where b.parent_id = l.id and b.company_id = co
                                                  and (select sum(x.mediator_amount) from loans x where x.parent_id = l.id) = l.mediator_amount),
                                               round(l.mediator_amount * coalesce(r.f, 1), 2))
                                 else l.mediator_amount end end,
                               'share', case when co <> l.company_id then round(r.f * 100, 2) end,
                               'full_amount', case when co <> l.company_id then l.loan_amount end),
    'dues', coalesce((select jsonb_agg(jsonb_build_object('due_no', a.due_no, 'due_date', a.due_date, 'amount', a.amount, 'paid', a.paid,
                                                         'paid_on', a.paid_on, 'short', a.short) order by a.due_no)
                        from loan_due_alloc(co, greatest(p_ason, l.loan_date), p_loan) a), '[]'),
    'collections', coalesce((select jsonb_agg(jsonb_build_object('coll_date', c.coll_date, 'line_no', c.line_no, 'amount', c.amount, 'book', la.name,
                                                                'mode', coalesce(cc.pay_mode, 'CASH'), 'narration', c.narration, 'posted_on', cc.coll_date,
                                                                'by', coalesce(nullif(au.login_name, ''), nullif(au.mobile, ''), split_part(au.email, '@', 1), nullif(au.name, '')),
                                                                'at', cc.created_at)
                                              order by c.coll_date, c.line_no)
                               from loan_rpt_colls(co, p_ason, p_loan) c left join ledger_accounts la on la.id = c.ledger_id
                               left join collections cc on cc.id = c.id left join app_users au on au.user_id = cc.created_by), '[]'));
end $$;
revoke all on function rpt_loan_detail(uuid, date, uuid) from public;
grant execute on function rpt_loan_detail(uuid, date, uuid) to authenticated;
