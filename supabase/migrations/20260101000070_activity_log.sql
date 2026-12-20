-- ACTIVITY LOG (owner: "Is there any way to see the logs (Loans / Collections / Cash book): who accessed, who updated?
-- It is required to show. Similarly Master screens too."; administrator and manager see it; sign-ins + screens opened).
-- * activity_log: one row per change / sign-in / screen opened, per workspace. No direct table access: written by the
--   triggers below and log_activity(), read by rpt_activity() (administrator: everything of the workspace; manager: the
--   companies they may open plus the workspace-wide masters).
-- * CHANGES are written by triggers, so every screen and function is covered: Loans, Collections (per day), Cash / Bank
--   book (per book and day), Journals, Customers, A/C Master, Account groups, Line Master, Standing entries, Companies,
--   Financial years, Users, company access, App settings. Masters record WHAT changed (field: old -> new, ids shown as
--   names); entry days record the day's summary after the save (entries, money in / out). Entry days and loans are
--   written when the save COMMITS (deferred constraint triggers), so one save = one row with the final figures.
-- * Only actions of a signed-in person are logged (database jobs and migrations are not). One save touching many rows
--   (an import) keeps the first 20 rows of an area and then ONE summary row "... and N more in the same save".
-- * ACCESS: the app calls log_activity('signin' | 'open' | 'import', area, title, company): a sign-in, a screen opened
--   (the same screen by the same person at most once in 10 minutes), the full import.

create table if not exists activity_log (
  id           bigserial primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  company_id   uuid references companies(id) on delete set null,
  user_id      uuid references auth.users(id) on delete set null,
  at           timestamptz not null default now(),
  kind         text not null,          -- add / change / delete / signin / open / import
  area         text not null,          -- Loans, Collections, Cash book, ... , Sign-in, Screen
  ref          text,                   -- the row (id, or company + date for a day); null for a summary row
  title        text,
  detail       jsonb,
  txid         bigint not null default txid_current()
);
create index if not exists activity_log_ws_at_idx on activity_log (workspace_id, at desc);
create index if not exists activity_log_tx_idx on activity_log (txid, area, ref);
create index if not exists activity_log_open_idx on activity_log (user_id, title, at desc) where kind = 'open';
alter table activity_log enable row level security;
revoke all on activity_log from anon, authenticated;
revoke all on sequence activity_log_id_seq from anon, authenticated;

-- dd/mm/yyyy
create or replace function act_d(d date) returns text language sql immutable as $$ select to_char(d, 'DD/MM/YYYY') $$;

-- an id field shown as a name ("group_id" -> the group's name)
create or replace function act_ref_name(k text, v text) returns text
language plpgsql stable security definer set search_path = public as $$
declare r text;
begin
  if v is null or v !~ '^[0-9a-f-]{36}$' then return v; end if;
  if k = 'group_id' then select name into r from account_groups where id = v::uuid;
  elsif k = 'line_id' then select name into r from lines where id = v::uuid;
  elsif k = 'party_id' then select name into r from parties where id = v::uuid;
  elsif k in ('company_id', 'parent_company_id') then select name into r from companies where id = v::uuid;
  elsif k like '%ledger_id' or k in ('bank_id', 'calacc') then select name into r from ledger_accounts where id = v::uuid;
  elsif k = 'chart_line_id' then select name into r from chart_lines where id::text = v;
  end if;
  return coalesce(r, v);
exception when others then return v;
end $$;

-- what changed between two rows: {field: [old, new]}, leaving out bookkeeping fields and those the app works out itself
create or replace function act_diff(o jsonb, n jsonb) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(k, jsonb_build_array(act_ref_name(k, o->>k), act_ref_name(k, n->>k))), '{}'::jsonb)
    from (select k from jsonb_object_keys(coalesce(n, '{}'::jsonb) || coalesce(o, '{}'::jsonb)) k) x
   where (o->k) is distinct from (n->k)
     and k not in ('id', 'version', 'created_at', 'created_by', 'updated_at', 'updated_by', 'workspace_id', 'kind', 'nature',
                   'normal_side', 'line', 'status', 'acting_ws', 'must_change_pw', 'search', 'imported', 'old_id', 'old_code', 'old_no', 'loan_no', 'fy_id')
$$;

-- write one log row (deduplicated per save: the same row twice in one transaction updates its first log row)
create or replace function act_put(p_ws uuid, p_company uuid, p_kind text, p_area text, p_ref text, p_title text, p_detail jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); tx bigint := txid_current(); prev activity_log; n integer;
begin
  if uid is null or p_ws is null then return; end if;               -- database jobs, migrations: not a person's action
  if p_kind = 'change' and (p_detail is null or p_detail = '{}'::jsonb) then return; end if;
  select * into prev from activity_log where txid = tx and area = p_area and ref is not distinct from p_ref order by id limit 1;
  if found and p_ref is not null then
    update activity_log set kind = case when prev.kind = 'add' and p_kind <> 'delete' then 'add'
                                        when prev.kind = 'add' and p_kind = 'delete' then 'delete' else p_kind end,
           title = coalesce(p_title, prev.title),
           detail = case when p_kind = 'change' and prev.kind = 'change' then coalesce(prev.detail, '{}') || coalesce(p_detail, '{}')
                         else coalesce(p_detail, prev.detail) end,
           at = now()
     where id = prev.id;
    return;
  end if;
  select count(*) into n from activity_log where txid = tx and area = p_area and ref is not null;
  if n >= 20 then                                                   -- a bulk save (import): one summary row
    update activity_log set detail = jsonb_build_object('more', coalesce((detail->>'more')::integer, 0) + 1),
           title = 'and ' || (coalesce((detail->>'more')::integer, 0) + 1) || ' more in the same save', at = now()
     where txid = tx and area = p_area and ref is null;
    if not found then
      insert into activity_log (workspace_id, company_id, user_id, kind, area, ref, title, detail)
      values (p_ws, p_company, uid, p_kind, p_area, null, 'and 1 more in the same save', jsonb_build_object('more', 1));
    end if;
    return;
  end if;
  insert into activity_log (workspace_id, company_id, user_id, kind, area, ref, title, detail)
  values (p_ws, p_company, uid, p_kind, p_area, p_ref, left(p_title, 300), p_detail);
end $$;
revoke all on function act_put(uuid, uuid, text, text, text, text, jsonb) from public, anon, authenticated;

create or replace function act_ws_of(p_company uuid) returns uuid
language sql stable security definer set search_path = public as $$ select workspace_id from companies where id = p_company $$;

-- MASTERS and other plain rows: add / change (what changed) / delete
create or replace function act_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
        n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
        r jsonb := coalesce(n, o); area text; title text; ws uuid; co uuid; d jsonb;
        kind text := case tg_op when 'INSERT' then 'add' when 'UPDATE' then 'change' else 'delete' end;
begin
  if coalesce(current_setting('app.import', true), '') = 'on' then return null; end if;
  co := case when r ? 'company_id' then (r->>'company_id')::uuid end;
  ws := case when r ? 'workspace_id' then (r->>'workspace_id')::uuid else act_ws_of(co) end;
  case tg_table_name
    when 'parties' then
      if coalesce(current_setting('app.loan_import', true), '') = 'on' then return null; end if;   -- the loans import
      area := 'Customers'; title := r->>'name';
    when 'ledger_accounts' then area := 'A/C Master'; title := r->>'name';
    when 'account_groups' then area := 'Account groups'; title := r->>'name';
    when 'lines' then area := 'Line Master'; title := r->>'name';
    when 'standing_entries' then area := 'Standing entries'; title := r->>'name';
    when 'companies' then area := 'Companies'; title := r->>'name'; ws := (r->>'workspace_id')::uuid; co := (r->>'id')::uuid;
    when 'financial_years' then area := 'Financial years';
      title := act_d((r->>'start_date')::date) || ' – ' || act_d((r->>'end_date')::date) || ' · ' || (r->>'status');
      if tg_op = 'UPDATE' and o->>'status' is distinct from n->>'status' then
        d := jsonb_build_object('status', jsonb_build_array(o->>'status', n->>'status')); end if;
    when 'app_users' then area := 'Users'; title := coalesce(nullif(r->>'name', ''), r->>'login_name', r->>'email');
    when 'user_companies' then area := 'Users';
      select coalesce(nullif(u.name, ''), u.login_name, u.email), u.workspace_id into title, ws from app_users u where u.user_id = (r->>'user_id')::uuid;
      title := 'Company access · ' || coalesce(title, '?') || ' · ' || coalesce((select name from companies where id = co), '?');
    when 'workspaces' then area := 'App settings'; ws := (r->>'id')::uuid; title := 'App settings';
      if tg_op <> 'UPDATE' then return null; end if;
      d := act_diff(o->'app_settings', n->'app_settings');
      if o->>'name' is distinct from n->>'name' then d := d || jsonb_build_object('name', jsonb_build_array(o->>'name', n->>'name')); end if;
      if o->'hidden_pages' is distinct from n->'hidden_pages' then d := d || jsonb_build_object('hidden menu items', jsonb_build_array(o->'hidden_pages', n->'hidden_pages')); end if;
    else area := tg_table_name; title := null;
  end case;
  if tg_op = 'UPDATE' and d is null then d := act_diff(o, n); end if;
  perform act_put(ws, co, kind, area, coalesce(r->>'id', (r->>'user_id') || ':' || coalesce(r->>'company_id', '')), title, d);
  return null;
end $$;

-- LOANS (the loan, not a branch's share loan): add / change (what changed) / delete, written when the save commits
create or replace function act_loan() returns trigger
language plpgsql security definer set search_path = public as $$
declare r loans := case when tg_op = 'DELETE' then old else new end; t text; d jsonb;
begin
  if r.parent_id is not null then return null; end if;
  if coalesce(current_setting('app.loan_import', true), '') = 'on' and r.imported and tg_op <> 'UPDATE' then return null; end if;   -- the loans import
  t := 'Loan of ' || act_d(r.loan_date) || ' · ' || coalesce((select name from parties where id = r.party_id), '?') || ' · ' || to_char(r.loan_amount, 'FM99,99,99,99,990');
  if tg_op = 'UPDATE' then d := act_diff(to_jsonb(old), to_jsonb(new)); if d = '{}'::jsonb then return null; end if; end if;
  perform act_put(act_ws_of(r.company_id), r.company_id, case tg_op when 'INSERT' then 'add' when 'UPDATE' then 'change' else 'delete' end,
                  'Loans', r.id::text, t, d);
  return null;
end $$;

-- ENTRY DAYS: Cash / Bank book (per book and day), Collections (per day), Journals: the day's summary after the save
create or replace function act_day() returns trigger
language plpgsql security definer set search_path = public as $$
declare kind text := case tg_op when 'INSERT' then 'add' when 'UPDATE' then 'change' else 'delete' end;
        co uuid; area text; ref text; t text; d jsonb; v vouchers; c collection_days; j journals;
begin
  if tg_table_name = 'vouchers' then
    v := case when tg_op = 'DELETE' then old else new end; co := v.company_id; ref := v.id::text;
    area := case when v.mode = 'CASH' then 'Cash book' else 'Bank book' end;
    t := case when v.mode = 'CASH' then 'Cash book ' else coalesce((select name from ledger_accounts where id = v.header_ledger_id), 'Bank') || ' ' end || act_d(v.vdate);
    if tg_op <> 'DELETE' then
      select jsonb_build_object('entries', count(*), 'in', coalesce(sum(amount) filter (where direction = 'IN'), 0),
                                'out', coalesce(sum(amount) filter (where direction = 'OUT'), 0))
        into d from voucher_lines where voucher_id = v.id;
      if not exists (select 1 from vouchers where id = v.id) then kind := 'delete'; d := null; end if;
    end if;
  elsif tg_table_name = 'collection_days' then
    c := case when tg_op = 'DELETE' then old else new end; co := c.company_id; ref := c.company_id || ':' || c.coll_date;
    if coalesce(current_setting('app.loan_import', true), '') = 'on' then return null; end if;   -- the loans import
    area := 'Collections'; t := 'Collections ' || act_d(c.coll_date);
    if tg_op <> 'DELETE' then
      select jsonb_build_object('receipts', count(*), 'total', coalesce(sum(amount), 0)) into d
        from collections where company_id = c.company_id and coll_date = c.coll_date;
      if not exists (select 1 from collection_days where company_id = c.company_id and coll_date = c.coll_date) then kind := 'delete'; d := null; end if;
    end if;
  else
    j := case when tg_op = 'DELETE' then old else new end; co := j.company_id; ref := j.id::text;
    area := 'Journals'; t := 'Journal ' || j.jno || ' · ' || act_d(j.jdate);
    if tg_op <> 'DELETE' then
      select jsonb_build_object('lines', count(*), 'total', coalesce(sum(amount) filter (where direction = 'DR'), 0)) into d
        from journal_lines where journal_id = j.id;
      if not exists (select 1 from journals where id = j.id) then kind := 'delete'; d := null; end if;
    end if;
  end if;
  if kind = 'change' and d is null then d := '{}'::jsonb; end if;
  if kind = 'change' then d := d || jsonb_build_object('saved', true); end if;   -- a day saved again: its summary after the save
  perform act_put(act_ws_of(co), co, kind, area, ref, t, d);
  return null;
end $$;

-- the triggers (re-run safe)
do $$ declare t text;
begin
  foreach t in array array['parties', 'ledger_accounts', 'account_groups', 'lines', 'standing_entries', 'companies',
                           'financial_years', 'app_users', 'user_companies', 'workspaces'] loop
    execute format('drop trigger if exists %I on %I', t || '_act', t);
    execute format('create trigger %I after insert or update or delete on %I for each row execute function act_row()', t || '_act', t);
  end loop;
  foreach t in array array['vouchers', 'collection_days', 'journals'] loop
    execute format('drop trigger if exists %I on %I', t || '_act', t);
    execute format('create constraint trigger %I after insert or update or delete on %I deferrable initially deferred for each row execute function act_day()', t || '_act', t);
  end loop;
  drop trigger if exists loans_act on loans;
  create constraint trigger loans_act after insert or update or delete on loans deferrable initially deferred for each row execute function act_loan();
end $$;

-- ACCESS: a sign-in, a screen opened (at most once in 10 minutes per person and screen), the full import
create or replace function log_activity(p_kind text, p_area text, p_title text, p_company uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare ws uuid := current_ws(); uid uuid := auth.uid(); co uuid;
begin
  if uid is null or ws is null then return; end if;
  if p_kind not in ('signin', 'open', 'import') then raise exception 'Unknown activity'; end if;
  co := case when p_company is not null and act_ws_of(p_company) = ws then p_company end;
  if p_kind = 'open' and exists (select 1 from activity_log where user_id = uid and kind = 'open' and title = left(p_title, 300)
                                    and company_id is not distinct from co and at > now() - interval '10 minutes') then return; end if;
  insert into activity_log (workspace_id, company_id, user_id, kind, area, title)
  values (ws, co, uid, p_kind, left(coalesce(p_area, ''), 60), left(p_title, 300));
end $$;
revoke all on function log_activity(text, text, text, uuid) from public, anon;
grant execute on function log_activity(text, text, text, uuid) to authenticated;

-- READ: administrator = the whole workspace; manager = the companies they may open and the workspace-wide rows
create or replace function rpt_activity(p_from date, p_to date)
returns table(at timestamptz, user_id uuid, person text, kind text, area text, title text, detail jsonb, company_id uuid, company text)
language plpgsql stable security definer set search_path = public as $$
declare ws uuid := current_ws(); my_role text := current_role_name();
begin
  if my_role is null or my_role not in ('admin', 'manager') then raise exception 'Only the administrator or a manager can see the activity log'; end if;
  if p_from is null or p_to is null then raise exception 'Enter the dates'; end if;
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 400 then raise exception 'Choose at most about a year'; end if;
  return query
  select a.at, a.user_id, coalesce(nullif(u.name, ''), u.login_name, u.email, 'Removed user'), a.kind, a.area, a.title, a.detail, a.company_id, c.name
    from activity_log a left join app_users u on u.user_id = a.user_id left join companies c on c.id = a.company_id
   where a.workspace_id = ws and a.at >= p_from and a.at < p_to + 1
     and (my_role = 'admin' or a.company_id is null or has_company_grant(a.company_id))
   order by a.at desc, a.id desc
   limit 5000;
end $$;
revoke all on function rpt_activity(date, date) from public, anon;
grant execute on function rpt_activity(date, date) to authenticated;
