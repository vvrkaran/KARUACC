-- Statement Analyser (web/stmtanalyser.js, Work > Statement Analyser): a loan applicant's bank statement is read and
-- analysed IN THE BROWSER (turnover per month, regular dues such as EMIs, bounces and other warning signs). The
-- statement lines themselves are never stored; only the analysis (the report) is saved here, to look at again or print.
-- One row per analysis, inside a company (the applicant may be linked to one of its customers).
create table if not exists statement_analyses (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default ws_default() references workspaces(id),
  company_id uuid not null references companies(id),
  party_id uuid references parties(id) on delete set null,
  applicant text not null check (length(trim(applicant)) between 1 and 120),
  bank text,
  account text,
  file_name text,
  period_from date,
  period_to date,
  risk text not null default 'MEDIUM' check (risk in ('LOW', 'MEDIUM', 'HIGH')),
  summary jsonb not null default '{}'::jsonb,
  report jsonb not null default '{}'::jsonb,
  notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists statement_analyses_co_idx on statement_analyses (company_id, created_at desc);
create index if not exists statement_analyses_party_idx on statement_analyses (party_id);

-- the company and the customer must be of the same workspace / company; who made it never changes
create or replace function statement_analyses_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by; new.created_at := old.created_at; new.workspace_id := old.workspace_id; new.company_id := old.company_id;
  end if;
  if ws_of_company(new.company_id) is distinct from new.workspace_id then
    raise exception 'The company is not in this workspace' using errcode = '42501';
  end if;
  if new.party_id is not null and not exists (select 1 from parties where id = new.party_id and company_id = new.company_id) then
    raise exception 'The customer is not in this company';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists statement_analyses_guard_trg on statement_analyses;
create trigger statement_analyses_guard_trg before insert or update on statement_analyses for each row execute function statement_analyses_guard();

alter table statement_analyses enable row level security;
drop policy if exists sa_read on statement_analyses;
create policy sa_read on statement_analyses for select using (can_access_company(company_id));
drop policy if exists sa_ins on statement_analyses;
create policy sa_ins on statement_analyses for insert with check (has_role(array['admin','manager','agent']) and can_access_company(company_id));
drop policy if exists sa_upd on statement_analyses;
create policy sa_upd on statement_analyses for update using (has_role(array['admin','manager','agent']) and can_access_company(company_id))
  with check (has_role(array['admin','manager','agent']) and can_access_company(company_id));
drop policy if exists sa_del on statement_analyses;
create policy sa_del on statement_analyses for delete using (has_role(array['admin','manager']) and can_access_company(company_id));
drop policy if exists sa_ws on statement_analyses;
create policy sa_ws on statement_analyses as restrictive for all using (workspace_id = (select current_ws())) with check (workspace_id = (select current_ws()));
grant select, insert, update, delete on statement_analyses to authenticated;
