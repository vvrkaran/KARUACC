-- 098: TAMIL NAMES OF CUSTOMERS (owner: "customer names shown both in English and Tamil"; "tamil should be automatic";
-- chose "built-in automatic"): parties.name_ta = the customer's name in Tamil letters (optional). The app fills it by
-- itself from the English name (web/tamil.js, rules, no internet) and the person may correct it. Corrections are learnt
-- per workspace (tamil_words: an English word -> its Tamil spelling), so the same word comes out right next time.
-- Safe to re-run.
alter table parties add column if not exists name_ta text;

create table if not exists tamil_words (
  workspace_id uuid not null default current_ws() references workspaces(id) on delete cascade,
  en text not null,                      -- the English word, lower case
  ta text not null,                      -- its Tamil spelling
  updated_at timestamptz not null default now(),
  primary key (workspace_id, en)
);
alter table tamil_words enable row level security;
drop policy if exists tamil_words_read on tamil_words;
create policy tamil_words_read on tamil_words for select using (workspace_id = (select current_ws()));
revoke all on tamil_words from anon, authenticated;
grant select on tamil_words to authenticated;

-- learn corrections: [{en, ta}] (administrator / manager); at most 500 a call
create or replace function learn_tamil(p_words jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; ws uuid := current_ws();
begin
  if ws is null or not has_role(array['admin', 'manager']) then raise exception 'Only the administrator or a manager can do this' using errcode = '42501'; end if;
  if jsonb_typeof(p_words) <> 'array' then return 0; end if;
  insert into tamil_words (workspace_id, en, ta, updated_at)
  select ws, lower(btrim(x->>'en')), btrim(x->>'ta'), now()
    from (select x from jsonb_array_elements(p_words) x limit 500) s
   where lower(coalesce(btrim(x->>'en'), '')) ~ '^[a-z][a-z.''-]{0,39}$' and length(btrim(coalesce(x->>'ta', ''))) between 1 and 60
  on conflict (workspace_id, en) do update set ta = excluded.ta, updated_at = now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function learn_tamil(jsonb) from public, anon;
grant execute on function learn_tamil(jsonb) to authenticated;

-- many customers' Tamil names at once ("Fill Tamil names"): [{id, ta}]; the customer access rules (RLS) decide which rows
-- may change (administrator / manager, companies they may open); returns how many were saved
create or replace function set_tamil_names(p_rows jsonb) returns int
language plpgsql security invoker set search_path = public as $$
declare n int := 0;
begin
  if jsonb_typeof(p_rows) <> 'array' then return 0; end if;
  update parties p set name_ta = nullif(btrim(x.ta), '')
    from jsonb_to_recordset(p_rows) as x(id uuid, ta text)
   where p.id = x.id and length(coalesce(x.ta, '')) <= 120 and p.name_ta is distinct from nullif(btrim(x.ta), '');
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function set_tamil_names(jsonb) from public, anon;
grant execute on function set_tamil_names(jsonb) to authenticated;
