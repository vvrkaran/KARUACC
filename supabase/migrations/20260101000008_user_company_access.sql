-- =====================================================================
-- Migration 008: which companies may each user work in
-- Run AFTER 007. Safe to run more than once.
--   * admin: all companies, always.
--   * everyone else: only the companies assigned to them (Users page -> Companies).
--   * Enforced in the database: companies, parties, postings, vouchers, period locks,
--     and every posting/voucher function.
--   * A Common company's loan still posts each branch's share to the branches automatically,
--     even if the user has no direct access to those branches.
-- =====================================================================

create table if not exists user_companies (
  user_id    uuid not null references auth.users(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  primary key (user_id, company_id)
);
alter table user_companies enable row level security;
drop policy if exists uc_read on user_companies;
create policy uc_read on user_companies for select using (user_id = auth.uid() or has_role(array['admin']));
grant select on user_companies to authenticated;     -- changes only through set_user_companies()

-- existing active non-admin users keep what they have today: access to all existing companies
insert into user_companies (user_id, company_id)
select u.user_id, c.id from app_users u cross join companies c
where u.active and u.role <> 'admin'
  and not exists (select 1 from user_companies x where x.user_id = u.user_id)
on conflict do nothing;

create or replace function can_access_company(p_company uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select has_role(array['admin','manager','agent','viewer']) and (
    current_role_name() = 'admin'
    or exists (select 1 from user_companies uc where uc.user_id = auth.uid() and uc.company_id = p_company))
$$;
grant execute on function can_access_company(uuid) to authenticated;

-- admin sets the whole list of companies for one user, in one step
create or replace function set_user_companies(p_user uuid, p_companies uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can do this' using errcode = '42501'; end if;
  delete from user_companies where user_id = p_user;
  insert into user_companies (user_id, company_id)
    select p_user, c.id from companies c where c.id = any(coalesce(p_companies,'{}'::uuid[]));
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function set_user_companies(uuid, uuid[]) to authenticated;

-- a manager who creates a company can work in it
create or replace function companies_grant_creator() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and current_role_name() is distinct from 'admin' then
    insert into user_companies (user_id, company_id) values (auth.uid(), new.id) on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists companies_grant_creator_trg on companies;
create trigger companies_grant_creator_trg after insert on companies for each row execute function companies_grant_creator();

-- ---------- access rules on company data ----------
drop policy if exists companies_read on companies;
create policy companies_read on companies for select using (can_access_company(id));

drop policy if exists parties_read on parties;
create policy parties_read on parties for select using (can_access_company(company_id));
drop policy if exists parties_ins on parties;
create policy parties_ins on parties for insert with check (has_role(array['admin','manager']) and can_access_company(company_id));
drop policy if exists parties_upd on parties;
create policy parties_upd on parties for update using (has_role(array['admin','manager']) and can_access_company(company_id))
  with check (has_role(array['admin','manager']) and can_access_company(company_id));

drop policy if exists po_read on postings;
create policy po_read on postings for select using (can_access_company(company_id));

drop policy if exists pl_read on period_locks;
create policy pl_read on period_locks for select using (can_access_company(company_id));

drop policy if exists vo_read on vouchers;
create policy vo_read on vouchers for select using (can_access_company(company_id));
drop policy if exists vl_read on voucher_lines;
create policy vl_read on voucher_lines for select using (exists (select 1 from vouchers v where v.id = voucher_id and can_access_company(v.company_id)));

-- balance of a ledger account, counting only companies the user may see
create or replace function ledger_balance(p_ledger uuid, p_upto date) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount),0) from postings
  where ledger_id = p_ledger and post_date <= p_upto and can_access_company(company_id)
$$;

-- ---------- the functions check access to the company you work in ----------
create or replace function voucher_context(p_company uuid, p_date date, p_header uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare vid uuid; ver integer; opening numeric := 0; other numeric := 0; lines jsonb := '[]';
begin
  if not can_access_company(p_company) then
    raise exception 'You do not have access to this company' using errcode = '42501';
  end if;
  select id, version into vid, ver from vouchers where company_id = p_company and vdate = p_date and header_ledger_id = p_header;
  select coalesce(sum(amount),0) into opening from postings
    where company_id = p_company and ledger_id = p_header and post_date < p_date;
  select coalesce(sum(amount),0) into other from postings
    where company_id = p_company and ledger_id = p_header and post_date = p_date
      and not (source_type = 'voucher' and source_id = coalesce(vid::text,''));
  if vid is not null then
    select coalesce(jsonb_agg(jsonb_build_object('direction',direction,'ledger_id',ledger_id,'amount',amount,'narration',narration) order by line_no),'[]')
      into lines from voucher_lines where voucher_id = vid;
  end if;
  return jsonb_build_object('voucher_id', vid, 'version', coalesce(ver,0), 'opening', opening, 'other', other, 'lines', lines);
end $$;

-- save_voucher and repost_source: add the access check at the top, keep everything else as it was
do $$
declare src text;
begin
  select pg_get_functiondef('save_voucher(uuid,date,uuid,text,jsonb,integer)'::regprocedure) into src;
  if src not like '%can_access_company%' then
    src := replace(src, E'  perform assert_company_feature(p_company, ''voucher'');',
      E'  if not can_access_company(p_company) then raise exception ''You do not have access to this company'' using errcode = ''42501''; end if;\n  perform assert_company_feature(p_company, ''voucher'');');
    execute src;
  end if;
  select pg_get_functiondef('repost_source(uuid,text,text,date,jsonb)'::regprocedure) into src;
  if src not like '%can_access_company%' then
    src := replace(src, E'  perform assert_company_feature(p_work_company,',
      E'  if not can_access_company(p_work_company) then raise exception ''You do not have access to this company'' using errcode = ''42501''; end if;\n  perform assert_company_feature(p_work_company,');
    execute src;
  end if;
end $$;
