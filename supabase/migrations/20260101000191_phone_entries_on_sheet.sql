-- PHONE ENTRIES POSTED FROM THE COLLECTIONS SHEET, NO APPROVAL STEP (owner, 30/12/2026: "Make this due load list - with two
-- buttons 1. Due date falling loans 2. Collected using temporary collection screen"; "I am making approval not required
-- instead can select from here to post - can make like Mobile entry (if it is posted, then mark it as posted : even direct
-- entry to be checked)").
-- 1. phone_entries_for_sheet(company, from, to): the phone (temporary collection screen) entries of those days with their
--    state: waiting, or posted (the sheet date and line it is on). Rejected entries are left out.
-- 2. save_collections_ae(company, date, lines, version) = save_collections_day, then each line that carries "agent_entry"
--    (a phone entry put on the sheet, or a direct line the office marked as that phone entry) is linked to it: the line
--    keeps who entered it on the phone and when: the phone entry is POSTED (its status is not changed). A phone entry whose
--    line is deleted from the day is simply not posted any more.
-- THREE STEPS (owner, 30/12/2026: "Manual Agent entry (Collected) -> Approvals (Approved)(optional) -> Collection entry
-- Sheet (Posted)"): status WAITING = Collected, APPROVED = Approved (checked; optional), and POSTED = on a Collections line
-- (collections.agent_entry), whatever the status. So:
-- 3. agent_coll_approve only marks Collected entries Approved (it no longer posts them; posting is from the sheet).
-- 4. A posted entry cannot be changed, deleted or rejected on the phone / Approve screen (delete its sheet line first);
--    the approval alert and the Approve list leave posted entries out; agent_coll_list gives "posted".
-- EXISTING DATA: no row, column or setting is changed (entries approved earlier were posted then: they show Posted).
-- The phone functions are patched in place (only the quoted words change). Re-run safe.

create or replace function phone_entries_for_sheet(p_company uuid, p_from date, p_to date)
returns table (id uuid, coll_date date, loan_id uuid, party_id uuid, customer text, amount numeric, pay_mode text, narration text,
               entered_by text, entered_at timestamptz, status text, posted_date date, posted_line integer)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to enter collections' using errcode = '42501'; end if;
  return query
    select a.id, a.coll_date, a.loan_id, a.party_id, p.name::text, a.amount, a.pay_mode, a.narration,
           coalesce(nullif(u.name, ''), u.login_name, 'agent')::text, a.entered_at, a.status, c.coll_date, c.line_no
      from agent_collections a
      join parties p on p.id = a.party_id
      left join app_users u on u.user_id = a.entered_by
      left join lateral (select x.coll_date, x.line_no from collections x where x.agent_entry = a.id order by x.coll_date, x.line_no limit 1) c on true
     where a.company_id = p_company and a.coll_date between p_from and p_to and a.status <> 'REJECTED'
     order by a.coll_date, a.entered_at;
end $$;
revoke all on function phone_entries_for_sheet(uuid, date, date) from public, anon;
grant execute on function phone_entries_for_sheet(uuid, date, date) to authenticated;

create or replace function save_collections_ae(p_company uuid, p_date date, p_lines jsonb, p_version integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l jsonb; i integer; ae uuid; a agent_collections; nm text;
begin
  perform save_collections_day(p_company, p_date, p_lines, p_version);   -- every check and the posting, as before
  for l, i in select e, n::integer from jsonb_array_elements(coalesce(p_lines, '[]')) with ordinality as t(e, n) loop
    ae := nullif(l->>'agent_entry', '')::uuid;
    continue when ae is null;
    select * into a from agent_collections where id = ae and company_id = p_company for update;
    if a.id is null then raise exception 'Line %: the phone entry was not found', i; end if;
    if a.status = 'REJECTED' then raise exception 'Line %: that phone entry was rejected', i; end if;
    if a.loan_id <> (l->>'loan_id')::uuid then raise exception 'Line %: the phone entry is for another loan', i; end if;
    if exists (select 1 from collections where agent_entry = ae and not (company_id = p_company and coll_date = p_date)) then
      raise exception 'Line %: that phone entry is already posted on another day', i; end if;
    update collections set agent_entry = null where company_id = p_company and coll_date = p_date and agent_entry = ae and line_no <> i;
    update collections set agent_entry = ae, created_by = a.entered_by, created_at = a.entered_at
     where company_id = p_company and coll_date = p_date and line_no = i;
  end loop;
  return collection_context(p_company, p_date);
end $$;
revoke all on function save_collections_ae(uuid, date, jsonb, integer) from public, anon;
grant execute on function save_collections_ae(uuid, date, jsonb, integer) to authenticated;
-- approve = checked only (optional step); posting is from the sheet
create or replace function agent_coll_approve(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not has_role(array['admin','manager']) then raise exception 'Only the administrator or a manager can approve collections' using errcode = '42501'; end if;
  update agent_collections a set status = 'APPROVED', decided_by = auth.uid(), decided_at = now(), updated_at = now()
   where a.id = any(coalesce(p_ids, '{}')) and a.status = 'WAITING' and can_access_company(a.company_id);
  get diagnostics n = row_count;
  return n;
end $$;

-- the small word changes in the phone functions (posted = on a sheet line)
create or replace function pg_temp.fx_patch(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn::regprocedure);
begin
  if position(p_new in d) > 0 then return; end if;
  if position(p_old in d) = 0 then raise exception '%: the text to change was not found', p_fn; end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.fx_patch('agent_coll_save(uuid,uuid,uuid,date,numeric,text,text,uuid,timestamptz)',
  'where id = p_id and company_id = p_company and status = ''WAITING'' and (',
  'where id = p_id and company_id = p_company and status <> ''REJECTED'' and not exists (select 1 from collections c where c.agent_entry = p_id) and (');
select pg_temp.fx_patch('agent_coll_delete(uuid)',
  'where id = p_id and status = ''WAITING'' and can_access_company(company_id)',
  'where id = p_id and status <> ''REJECTED'' and not exists (select 1 from collections c where c.agent_entry = p_id) and can_access_company(company_id)');
select pg_temp.fx_patch('agent_coll_reject(uuid[],text)',
  'where id = any(p_ids) and status = ''WAITING'' and can_access_company(company_id);',
  'where id = any(p_ids) and status in (''WAITING'', ''APPROVED'') and not exists (select 1 from collections c where c.agent_entry = agent_collections.id) and can_access_company(company_id);');
select pg_temp.fx_patch('agent_coll_pending()',
  'where status = ''WAITING'' and workspace_id = current_ws()',
  'where status = ''WAITING'' and workspace_id = current_ws() and not exists (select 1 from collections c where c.agent_entry = agent_collections.id)');
select pg_temp.fx_patch('agent_coll_list(uuid,date,date,text,boolean)',
  '''status'', a.status,',
  '''status'', a.status, ''posted'', exists (select 1 from collections c where c.agent_entry = a.id),');
select pg_temp.fx_patch('agent_coll_list(uuid,date,date,text,boolean)',
  'and (p_status is null or a.status = upper(p_status))',
  'and (p_status is null or (a.status = upper(p_status) and not (upper(p_status) = ''WAITING'' and exists (select 1 from collections c where c.agent_entry = a.id))))');
notify pgrst, 'reload schema';
