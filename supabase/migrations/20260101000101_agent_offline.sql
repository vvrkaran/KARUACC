-- 101: AGENT COLLECTIONS OFFLINE (owner: "Offline phone entry"; web/agentcoll.js). A receipt typed with no signal waits ON THE
-- PHONE and is sent by itself when the signal is back. Each receipt carries an id made on the phone (client_id): sending it
-- twice (the answer lost on the way, two tries) gives back the receipt already saved, never a second one. entered_at is the
-- time typed on the phone (never later than now). A date one day after the server's today is accepted (India is ahead of the
-- server's clock just after midnight). Safe to re-run.
alter table agent_collections add column if not exists client_id uuid;
create unique index if not exists agent_collections_client on agent_collections (entered_by, client_id) where client_id is not null;

-- the 7-argument version of migration 100 is replaced by this one (the app sends p_client, null when not known)
drop function if exists agent_coll_save(uuid, uuid, uuid, date, numeric, text, text);
create or replace function agent_coll_save(p_id uuid, p_company uuid, p_loan uuid, p_date date, p_amount numeric, p_mode text, p_note text,
                                           p_client uuid, p_at timestamptz default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare l record; v_at timestamptz := least(coalesce(p_at, now()), now()); mode text := upper(coalesce(nullif(trim(p_mode), ''), 'CASH')); rid uuid;
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to enter collections' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  perform assert_company_feature(p_company, 'collection');
  select * into l from loans where id = p_loan and company_id = p_company and parent_id is null;
  if not found then raise exception 'Choose the loan'; end if;
  if p_date is null then raise exception 'Enter the date'; end if;
  if p_date > current_date + 1 then raise exception 'A collection cannot be dated after today'; end if;
  if l.loan_date > p_date then raise exception 'This loan is dated %, after the collection date', to_char(l.loan_date, 'DD/MM/YYYY'); end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount'; end if;
  if p_amount <> trunc(p_amount) then raise exception 'Whole rupees only'; end if;
  if mode not in ('CASH', 'RTGS', 'CHEQUE', 'GPAY') then raise exception 'The mode must be Cash, RTGS, Cheque or GPay'; end if;
  -- sent again (the answer was lost on the way, or the phone tried twice): the receipt already here, nothing new
  if p_id is null and p_client is not null then
    select id into rid from agent_collections where entered_by = auth.uid() and client_id = p_client;
    if rid is not null then return rid; end if;
  end if;
  if p_id is null then
    insert into agent_collections (workspace_id, company_id, loan_id, party_id, coll_date, amount, pay_mode, narration, client_id, entered_at)
      values (act_ws_of(p_company), p_company, p_loan, l.party_id, p_date, p_amount, mode, nullif(trim(coalesce(p_note, '')), ''), p_client, v_at) returning id into rid;
  else
    update agent_collections set loan_id = p_loan, party_id = l.party_id, coll_date = p_date, amount = p_amount, pay_mode = mode,
           narration = nullif(trim(coalesce(p_note, '')), ''), updated_at = now()
     where id = p_id and company_id = p_company and status = 'WAITING' and (entered_by = auth.uid() or has_role(array['admin','manager']))
    returning id into rid;
    if rid is null then raise exception 'This collection is already approved or rejected: it cannot be changed here'; end if;
  end if;
  return rid;
end $$;


revoke all on function agent_coll_save(uuid, uuid, uuid, date, numeric, text, text, uuid, timestamptz) from public, anon;
grant execute on function agent_coll_save(uuid, uuid, uuid, date, numeric, text, text, uuid, timestamptz) to authenticated;

-- the phone's copy for working with no signal: every RUNNING loan of the company -> the same figures as agent_coll_check
-- (the first due not fully paid: its number, date and what is left of it; overdue; balance), as on p_date. One call.
create or replace function agent_coll_pack(p_company uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to enter collections' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  return coalesce((
    with lo as (select id, loan_amount, n_dues from loans where company_id = p_company and parent_id is null and status = 'ACTIVE'),
         d as (select * from loan_due_alloc(p_company, coalesce(p_date, current_date)) x where x.loan_id in (select id from lo)),
         nd as (select distinct on (loan_id) loan_id, due_no, due_date, amount - paid due from d where paid < amount order by loan_id, due_no),
         od as (select loan_id, sum(amount - paid) od from d where due_date <= coalesce(p_date, current_date) and paid < amount group by loan_id),
         c as (select loan_id, sum(amount) s from collections where company_id = p_company and loan_id in (select id from lo) group by loan_id)
    select jsonb_object_agg(lo.id, jsonb_build_object('n_dues', lo.n_dues, 'due_no', nd.due_no, 'due_date', nd.due_date, 'due', coalesce(nd.due, 0),
             'overdue', coalesce(od.od, 0), 'balance', lo.loan_amount - coalesce(c.s, 0)))
      from lo left join nd on nd.loan_id = lo.id left join od on od.loan_id = lo.id left join c on c.loan_id = lo.id), '{}'::jsonb);
end $$;
revoke all on function agent_coll_pack(uuid, date) from public, anon;
grant execute on function agent_coll_pack(uuid, date) to authenticated;
