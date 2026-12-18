-- Collections loads faster (owner: about 60 lines a day, loading was slow and flickered):
-- collection_context also returns the dues of the loans on the day's lines, so the screen needs ONE call
-- (before: the day, then a second request for those dues). Same shape as before plus 'dues', and each loan's old_no
-- (the loan list finds a loan by its old number).
create or replace function collection_context(p_company uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ver integer;
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select version into ver from collection_days where company_id = p_company and coll_date = p_date;
  return jsonb_build_object(
    'version', coalesce(ver, 0),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('loan_id', c.loan_id, 'party_id', c.party_id, 'amount', c.amount,
                         'ledger_id', c.ledger_id, 'narration', c.narration) order by c.line_no)
                       from collections c where c.company_id = p_company and c.coll_date = p_date), '[]'),
    'loans', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'loan_no', l.loan_no, 'party_id', l.party_id, 'loan_date', l.loan_date,
                         'loan_amount', l.loan_amount, 'status', l.status, 'old_no', l.old_no,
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
