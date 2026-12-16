-- 031: a new BRANCH takes its financial year dates (and week start) from its parent company.
-- The Add company form hides "First financial year begins" for a branch, so the dates came in empty
-- ("null value in column begin_date"). Runs before the other company triggers (name order). Safe to re-run.
create or replace function companies_branch_dates() returns trigger
language plpgsql security definer set search_path = public as $$
declare p record;
begin
  if new.company_type = 'BRANCH' and new.parent_id is not null and (new.begin_date is null or new.end_date is null) then
    select begin_date, end_date, week_start_day into p from companies where id = new.parent_id;
    if found then
      new.begin_date := coalesce(new.begin_date, p.begin_date);
      new.end_date := coalesce(new.end_date, p.end_date);
      new.week_start_day := coalesce(p.week_start_day, new.week_start_day);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists companies_aa_branch_dates_trg on companies;
create trigger companies_aa_branch_dates_trg before insert on companies
  for each row execute function companies_branch_dates();
