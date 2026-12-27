-- CHEQUE STEPS ON THE DUES LIST (owner, 27/12/2026: "it should take it from Due->Desc field, Pr.Name -> indicates under
-- which name it is presented. Steps will be lines with cheque available with company, Cheques -> presented => then
-- Collected or Bounced. Rest, it will be open for 2 options -> Collected or Part collected"; "Regardless treat Desc as
-- Cheque no. Typing in alert cheque no. will also to be updated back in Due line of Loan entry"; "filling Cheque no and
-- Pr.Name should update Loan entry too").
--   due_line_info  writes the cheque no (loan_dues.descr, the Desc column of Loan entry > Dues) and the name it is
--                  presented under (loan_dues.pr_name) of ONE due from the Dues list; null = leave as it is, '' = clear;
--                  an Activity log 'Loans' row with the old and new values
-- Functions only; changes only the due line the user saves. Safe to re-run.

create or replace function due_line_info(p_company uuid, p_loan uuid, p_due_no integer, p_descr text, p_pr_name text) returns void
language plpgsql security definer set search_path = public as $$
declare lo record; d loan_dues; ds text; pr text;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to change the dues list' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select l.id, l.company_id, l.loan_date, p.name into lo from loans l join parties p on p.id = l.party_id where l.id = p_loan and l.company_id = p_company and l.parent_id is null;
  if lo.id is null then raise exception 'Loan not found'; end if;
  select * into d from loan_dues where loan_id = p_loan and due_no = p_due_no;
  if not found then raise exception 'Due % is not on this loan', p_due_no; end if;
  ds := case when p_descr is null then d.descr else nullif(btrim(regexp_replace(p_descr, '\s+', ' ', 'g')), '') end;
  pr := case when p_pr_name is null then d.pr_name else nullif(btrim(regexp_replace(p_pr_name, '\s+', ' ', 'g')), '') end;
  if length(coalesce(ds, '')) > 100 or length(coalesce(pr, '')) > 60 then raise exception 'Cheque no (Desc) is at most 100 letters, Pr.Name at most 60'; end if;
  if ds is not distinct from d.descr and pr is not distinct from d.pr_name then return; end if;
  update loan_dues set descr = ds, pr_name = pr where loan_id = p_loan and due_no = p_due_no;
  perform act_put(act_ws_of(lo.company_id), lo.company_id, 'change', 'Loans', p_loan::text,
                  coalesce(lo.name, 'Loan') || ' · loan of ' || to_char(lo.loan_date, 'DD/MM/YYYY') || ' · due ' || p_due_no || ': cheque no / Pr.Name from the Dues list',
                  jsonb_strip_nulls(jsonb_build_object(
                    'desc', case when ds is distinct from d.descr then jsonb_build_array(d.descr, ds) end,
                    'pr_name', case when pr is distinct from d.pr_name then jsonb_build_array(d.pr_name, pr) end)));
end $$;
revoke all on function due_line_info(uuid, uuid, integer, text, text) from public, anon;
grant execute on function due_line_info(uuid, uuid, integer, text, text) to authenticated;
