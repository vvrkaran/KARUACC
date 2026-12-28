-- COLLECTIONS FINISHED UP TO (owner, 28/12/2026: "collections can be entered any time; partial entry or full entry we can't
-- decide by the data; there should be some input from the user that we finished all collections"; chose: per company, the
-- administrator / manager / agent may mark it, a late receipt is still allowed and shown as a late entry).
--   collection_finish     every mark (company, finished up to, who, when); the latest date of a company counts.
--                         RLS on with no policies: written and read only through the functions below.
--   set_coll_finished     marks a loan company's collections finished up to a date (not in the future); an earlier date
--                         than the current one (re-opening) is for the administrator only. Logged in the Activity log.
--   coll_finish_info      the company's finished-up-to date, who / when, and the LATE ENTRIES: receipts dated on or before
--                         a finished date that were entered after it was marked (the 90 days up to the finished date).
-- LIVE DATA: adds a table and functions; no existing rows, columns or settings are changed.

create table if not exists collection_finish (
  id bigserial primary key,
  company_id uuid not null references companies(id) on delete cascade,
  upto date not null,
  set_by uuid default auth.uid(),
  set_at timestamptz not null default now(),
  note text);
create index if not exists collection_finish_co on collection_finish (company_id, upto);
alter table collection_finish enable row level security;
revoke all on table collection_finish from public, anon, authenticated;

create or replace function set_coll_finished(p_company uuid, p_upto date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur date; co companies;
begin
  if not has_role(array['admin', 'manager', 'agent']) then raise exception 'Only the administrator, a manager or an agent can mark collections finished' using errcode = '42501'; end if;
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select * into co from companies where id = p_company;
  if co.company_type = 'BRANCH' or (co.company_type = 'INDIVIDUAL' and co.business = 'ACCOUNTS') then raise exception 'This company has no collections'; end if;
  if p_upto is null then raise exception 'Choose the date'; end if;
  if p_upto > current_date then raise exception 'The date cannot be in the future'; end if;
  select max(upto) into cur from collection_finish where company_id = p_company;
  if cur is not null and p_upto = cur then raise exception 'Already marked finished up to %', to_char(cur, 'DD/MM/YYYY'); end if;
  if cur is not null and p_upto < cur and not has_role(array['admin']) then
    raise exception 'Already finished up to %. Only the administrator can move it back', to_char(cur, 'DD/MM/YYYY') using errcode = '42501'; end if;
  insert into collection_finish (company_id, upto, note) values (p_company, p_upto, case when cur is not null and p_upto < cur then 'moved back from ' || to_char(cur, 'DD/MM/YYYY') end);
  if cur is not null and p_upto < cur then delete from collection_finish where company_id = p_company and upto > p_upto; end if;
  perform act_put(act_ws_of(p_company), p_company, 'change', 'Collections finished', p_company::text,
    'Collections finished up to ' || to_char(p_upto, 'DD/MM/YYYY'),
    jsonb_build_object('finished up to', jsonb_build_array(to_char(cur, 'DD/MM/YYYY'), to_char(p_upto, 'DD/MM/YYYY'))));
  return jsonb_build_object('upto', p_upto, 'before', cur);
end $$;
revoke all on function set_coll_finished(uuid, date) from public, anon;
grant execute on function set_coll_finished(uuid, date) to authenticated;

create or replace function coll_finish_info(p_company uuid)
returns table(upto date, set_at timestamptz, set_by_name text, late_n integer, late_amt numeric, late_last timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare f collection_finish; first_at timestamptz;
begin
  if not (p_company = any (my_company_ids())) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  select * into f from collection_finish x where x.company_id = p_company order by x.upto desc, x.set_at desc limit 1;
  if f.id is null then return query select null::date, null::timestamptz, null::text, 0, 0::numeric, null::timestamptz; return; end if;
  select min(x.set_at) into first_at from collection_finish x where x.company_id = p_company;
  return query
  with m as (select x.upto, x.set_at from collection_finish x where x.company_id = p_company),
  late as (select c.amount, c.created_at from collections c
            where c.company_id = p_company and c.coll_date <= f.upto and c.coll_date > f.upto - 90 and c.created_at > first_at
              and c.created_at > (select min(m.set_at) from m where m.upto >= c.coll_date))
  select f.upto, f.set_at, (select coalesce(nullif(u.name, ''), u.login_name) from app_users u where u.user_id = f.set_by limit 1)::text,
         (select count(*)::integer from late), (select coalesce(sum(late.amount), 0)::numeric from late), (select max(late.created_at) from late);
end $$;
revoke all on function coll_finish_info(uuid) from public, anon;
grant execute on function coll_finish_info(uuid) to authenticated;
