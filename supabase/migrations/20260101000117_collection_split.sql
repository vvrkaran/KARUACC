-- ONE SPLIT OF A COLLECTION BETWEEN THE BRANCHES (owner: "how to ensure the split matches the A/C posting and the loan
-- balances?" -> "build the collection split fix"; the DOS data is "to be cleaned": replace the DOS collection postings).
-- Before: the postings split each collection on its own (round(amount x share), the last branch the rest) while the loan
-- reports split the loan's running total (round(cum x share) - round(previous cum x share)), so a branch's Loan A/C and its
-- customers' balances could part by a rupee a day. Now ONE rule, used by both (coll_split_parts): a branch's share =
-- round(running total x share) - round(running total before x share); the LAST branch (loan_no order) takes the rest, so
-- the branches always add up to the collection and a branch's total never drifts from its share of the loan.
-- As a share follows the running total, saving a day also reposts that loan's later days (post_collection_later).
-- The DOS clean-up (clean_imported_collections): an imported collection day loses its old DOS lines (old_link 'C:<date>',
-- in the company and its branches, drop_import_links) and is posted from the collections themselves, as when such a day
-- is saved again in Collections (save_collections_day).
-- A COLLECTION IS THE REVERSE OF THE LOAN (owner: "collections posted as reversal to the same Loan A/C"): the day's Cash /
-- bank Dr, the LOAN head Cr (the account the loan was debited to, save_loan), not the Collections head any more.

create or replace function coll_split_parts(p_company uuid default null, p_heads uuid[] default null)
returns table(coll_id uuid, loan_id uuid, company_id uuid, part numeric)
language sql stable security definer set search_path = public as $$
  with ch as (
    select s.parent_id hid, s.company_id co, s.loan_amount / nullif(h.loan_amount, 0) f,
           row_number() over (partition by s.parent_id order by s.loan_no, s.id) k, count(*) over (partition by s.parent_id) n
      from loans s join loans h on h.id = s.parent_id
     where s.parent_id is not null
       and (p_heads is null or s.parent_id = any(p_heads))
       and (p_company is null or s.parent_id in (select x.parent_id from loans x where x.company_id = p_company and x.parent_id is not null))),
  x as (select c.id, c.loan_id, c.amount, sum(c.amount) over (partition by c.loan_id order by c.coll_date, c.line_no, c.id) cum
          from collections c where c.loan_id in (select hid from ch)),
  p as (select x.id, x.loan_id, x.amount, ch.co, ch.k, ch.n,
               (round(x.cum * ch.f) - round((x.cum - x.amount) * ch.f))::numeric raw
          from x join ch on ch.hid = x.loan_id),
  q as (select p.id, p.loan_id, p.co, case when p.k = p.n then p.amount - coalesce(sum(p.raw) filter (where p.k < p.n) over (partition by p.id), 0) else p.raw end part
          from p)
  select q.id, q.loan_id, q.co, q.part from q where p_company is null or q.co = p_company
$$;
revoke all on function coll_split_parts(uuid, uuid[]) from public;
grant execute on function coll_split_parts(uuid, uuid[]) to authenticated;

-- a company's collection day posted from its collections: the Cash / bank Dr and the Collections head Cr, in the company
-- and in each branch by its share (an empty day removes the posting)
create or replace function post_collection_day(p_company uuid, p_date date) returns void
language plpgsql security definer set search_path = public as $$
declare heads jsonb; n integer; nar text; lines jsonb; ids uuid[]; hs uuid[];
begin
  heads := get_heads(array['cash','loan']);
  select count(*), array_agg(c.id), array_agg(distinct c.loan_id) into n, ids, hs from collections c where c.company_id = p_company and c.coll_date = p_date;
  nar := 'Collections ' || to_char(p_date, 'DD/MM/YYYY') || ' - ' || n || case when n = 1 then ' receipt' else ' receipts' end;
  with cp as (
    select p_company pco, c.ledger_id pledger, c.amount pamount from collections c where c.company_id = p_company and c.coll_date = p_date
    union all
    select sp.company_id, c.ledger_id, sp.part from coll_split_parts(null, hs) sp join collections c on c.id = sp.coll_id where sp.coll_id = any(ids))
  select coalesce(jsonb_agg(x), '[]') into lines from (
    select jsonb_build_object('company_id', pco, 'ledger_id', pledger, 'amount', sum(pamount), 'narration', nar) x from cp group by pco, pledger having sum(pamount) <> 0
    union all
    select jsonb_build_object('company_id', pco, 'ledger_id', (heads->>'loan')::uuid, 'amount', -sum(pamount), 'narration', nar) from cp group by pco having sum(pamount) <> 0) q;
  perform repost_source(p_company, 'collection', p_company::text || '|' || p_date::text, p_date, case when n = 0 then '[]'::jsonb else lines end);
end $$;
revoke all on function post_collection_day(uuid, date) from public;
revoke all on function post_collection_day(uuid, date) from authenticated;

-- the later days of the given loans that have branch shares (not the imported days: they still have the DOS lines)
create or replace function post_collection_later(p_company uuid, p_date date, p_loans uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare d date; k integer := 0;
begin
  if p_loans is null or cardinality(p_loans) = 0 then return 0; end if;
  for d in select distinct c.coll_date from collections c
            where c.company_id = p_company and c.coll_date > p_date and c.loan_id = any(p_loans)
              and exists (select 1 from loans s where s.parent_id = c.loan_id)
              and not exists (select 1 from collection_days cd where cd.company_id = p_company and cd.coll_date = c.coll_date and cd.imported)
              and not exists (select 1 from collections ci where ci.company_id = p_company and ci.coll_date = c.coll_date and ci.imported)
            order by 1 loop
    perform post_collection_day(p_company, d); k := k + 1;
  end loop;
  return k;
end $$;
revoke all on function post_collection_later(uuid, date, uuid[]) from public;
revoke all on function post_collection_later(uuid, date, uuid[]) from authenticated;

CREATE OR REPLACE FUNCTION public.save_collections(p_company uuid, p_date date, p_lines jsonb, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  co record; heads jsonb; l jsonb; i integer := 0; ln record; ver integer; lines jsonb; nar text; n integer;
  ch record; nch integer; k integer; part numeric; used numeric; affected uuid[];
begin
  if not has_role(array['admin','manager','agent']) then raise exception 'You are not allowed to enter collections' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  perform assert_company_feature(p_company, 'collection');
  select * into co from companies where id = p_company and active;
  if p_date is null then raise exception 'Enter the date'; end if;

  select version into ver from collection_days where company_id = p_company and coll_date = p_date for update;
  if coalesce(ver, 0) <> coalesce(p_version, 0) then raise exception 'These collections were changed by someone else. Open the day again and redo your change.'; end if;

  heads := get_heads(array['cash','loan']);
  select array_agg(distinct loan_id) into affected from collections where company_id = p_company and coll_date = p_date;

  -- ----- check every line -----
  if to_regclass('pg_temp._coll') is not null then drop table _coll; end if;   -- an older session copy without pay_mode
  create temp table _coll (n integer, loan uuid, party uuid, amount numeric, ledger uuid, nar text, pm text) on commit drop;
  truncate _coll;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    i := i + 1;
    select lo.*, p.name pname into ln from loans lo join parties p on p.id = lo.party_id
     where lo.id = (l->>'loan_id')::uuid and lo.company_id = p_company and lo.parent_id is null;
    if not found then raise exception 'Line %: choose the loan', i; end if;
    if (l->>'party_id') is not null and (l->>'party_id')::uuid <> ln.party_id then raise exception 'Line %: loan % is not this customer''s loan', i, ln.loan_no; end if;
    if coalesce((l->>'amount')::numeric, 0) <= 0 then raise exception 'Line %: enter the amount', i; end if;
    if (l->>'amount')::numeric <> trunc((l->>'amount')::numeric) then raise exception 'Line %: whole rupees only', i; end if;
    if ln.loan_date > p_date then raise exception 'Line %: loan % is dated %, after this day', i, ln.loan_no, to_char(ln.loan_date, 'DD/MM/YYYY'); end if;
    if (l->>'ledger_id')::uuid is distinct from (heads->>'cash')::uuid
       and not exists (select 1 from ledger_accounts where id = (l->>'ledger_id')::uuid and kind = 'Bank' and active) then
      raise exception 'Line %: choose Cash or a bank book', i;
    end if;
    if upper(coalesce(nullif(l->>'pay_mode', ''), 'CASH')) not in ('CASH', 'RTGS', 'CHEQUE', 'GPAY') then
      raise exception 'Line %: the mode must be Cash, RTGS, Cheque or GPay', i;
    end if;
    insert into _coll values (i, ln.id, ln.party_id, (l->>'amount')::numeric, (l->>'ledger_id')::uuid, nullif(trim(coalesce(l->>'narration', '')), ''),
                              upper(coalesce(nullif(l->>'pay_mode', ''), 'CASH')));
  end loop;
  if i > 500 then raise exception 'More than 500 lines in one day is not allowed'; end if;
  -- (owner, migration 076: a loan MAY collect more than its balance, e.g. while the books are being reconciled;
  --  the screen warns, the loan shows a minus balance and is CLOSED; fix it later)

  -- ----- what changed, line by line (migration 077) -----
  -- the day's lines before this save, numbered per loan; the new lines are matched to them by loan (1st with 1st ...),
  -- so a line moved up or down is not a change, and a line kept (changed or not) keeps who entered it and when
  if to_regclass('pg_temp._cold') is not null then drop table _cold; end if;   -- an older session copy without pay_mode / aid
  create temp table _cold (k integer, loan uuid, amount numeric, ledger uuid, nar text, cby uuid, cat timestamptz, pm text, aid uuid) on commit drop;
  truncate _cold;
  insert into _cold select row_number() over (partition by x.loan_id order by x.line_no), x.loan_id, x.amount, x.ledger_id, x.narration, x.created_by, x.created_at, x.pay_mode, x.agent_entry
    from collections x where x.company_id = p_company and x.coll_date = p_date;

  -- ----- write the day -----
  delete from collections where company_id = p_company and coll_date = p_date;
  insert into collections (company_id, coll_date, line_no, loan_id, party_id, amount, ledger_id, narration, pay_mode, created_by, created_at, agent_entry)
    select p_company, p_date, c.n, c.loan, c.party, c.amount, c.ledger, c.nar, c.pm,
           case when o.loan is null then auth.uid() else coalesce(o.cby, auth.uid()) end, case when o.loan is null then now() else coalesce(o.cat, now()) end, o.aid
      from (select z.*, row_number() over (partition by z.loan order by z.n) k from _coll z) c
      left join _cold o on o.loan = c.loan and o.k = c.k;

  -- ----- the activity of each collection (owner: "who entered / changed / deleted each collection", shown in Loan detail):
  -- one activity_log row per line ADDED, CHANGED (amount / paid in / narration: old -> new) or DELETED; ref = the loan,
  -- detail.date = the collection day; lines not changed write nothing. Not during an import.
  if auth.uid() is not null and coalesce(current_setting('app.import', true), '') <> 'on' and coalesce(current_setting('app.loan_import', true), '') <> 'on' then
    insert into activity_log (workspace_id, company_id, user_id, kind, area, ref, title, detail)
    select act_ws_of(p_company), p_company, auth.uid(), q.kind, 'Collection lines', q.loan::text,
           left('Collection ' || act_d(p_date) || ' · ' || coalesce((select p.name from loans lo join parties p on p.id = lo.party_id where lo.id = q.loan), '?')
                || ' · ' || to_char(q.amt, 'FM99,99,99,99,990'), 300),
           jsonb_build_object('date', p_date) || q.d
      from (
        select coalesce(c.loan, o.loan) loan, coalesce(c.amount, o.amount) amt,
               case when o.loan is null then 'add' when c.loan is null then 'delete' else 'change' end kind,
               case when o.loan is null or c.loan is null then
                      jsonb_strip_nulls(jsonb_build_object('amount', coalesce(c.amount, o.amount),
                        'paid in', (select name from ledger_accounts where id = coalesce(c.ledger, o.ledger)), 'narration', coalesce(c.nar, o.nar), 'mode', act_pm(coalesce(c.pm, o.pm))))
                    else jsonb_strip_nulls(jsonb_build_object(
                        'amount', case when o.amount <> c.amount then jsonb_build_array(o.amount, c.amount) end,
                        'paid in', case when o.ledger is distinct from c.ledger then jsonb_build_array((select name from ledger_accounts where id = o.ledger), (select name from ledger_accounts where id = c.ledger)) end,
                        'narration', case when o.nar is distinct from c.nar then jsonb_build_array(o.nar, c.nar) end,
                        'mode', case when o.pm is distinct from c.pm then jsonb_build_array(act_pm(o.pm), act_pm(c.pm)) end)) end d
          from (select z.*, row_number() over (partition by z.loan order by z.n) k from _coll z) c
          full join _cold o on o.loan = c.loan and o.k = c.k
         where o.loan is null or c.loan is null or o.amount <> c.amount or o.ledger is distinct from c.ledger or o.nar is distinct from c.nar or o.pm is distinct from c.pm) q;
  end if;
  select count(*) into n from _coll;
  if n = 0 then
    delete from collection_days where company_id = p_company and coll_date = p_date;
  elsif ver is null then
    insert into collection_days (company_id, coll_date, updated_by) values (p_company, p_date, auth.uid());
  else
    update collection_days set version = version + 1, updated_by = auth.uid(), updated_at = now() where company_id = p_company and coll_date = p_date;
  end if;

  -- loans closed / active again
  affected := coalesce(affected, '{}') || coalesce((select array_agg(distinct loan) from _coll), '{}');
  update loans lo set status = case when loan_collected(lo.id) >= lo.loan_amount then 'CLOSED' else 'ACTIVE' end
   where lo.id = any(affected);
  update loans c set status = h.status from loans h where c.parent_id = h.id and h.id = any(affected);

  -- ----- postings: the day's totals in the company and in each branch by its share (post_collection_day, migration 117);
  -- a shared loan's later days too, as a branch's share follows the loan's running total
  perform post_collection_day(p_company, p_date);
  perform post_collection_later(p_company, p_date, affected);
  return collection_context(p_company, p_date);
end $function$;

CREATE OR REPLACE FUNCTION public.loan_rpt_colls(p_company uuid, p_to date, p_loan uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, loan_id uuid, party_id uuid, coll_date date, line_no integer, amount numeric, ledger_id uuid, narration text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select c.id, c.loan_id, c.party_id, c.coll_date, c.line_no, c.amount, c.ledger_id, c.narration
    from collections c join loans l on l.id = c.loan_id
   where l.company_id = p_company and l.parent_id is null and c.coll_date <= p_to and (p_loan is null or c.loan_id = p_loan)
  union all
  -- a branch's share of the Common loan's collections: the same split as the postings (coll_split_parts)
  select c.id, c.loan_id, c.party_id, c.coll_date, c.line_no, sp.part, c.ledger_id, c.narration
    from coll_split_parts(p_company, null) sp join collections c on c.id = sp.coll_id
   where c.coll_date <= p_to and (p_loan is null or c.loan_id = p_loan)
$function$;

-- THE CLEAN-UP: the collection days of a company to post again, oldest first: (1) the imported days (DOS lines,
-- old_link 'C:<date>') from its first financial year (the days before it are in the opening balances: nothing posted to
-- replace); (2) the days this app posted before migration 117 whose collection credit went to another account than the
-- Loan head (the old Collections head)
create or replace function coll_days_to_fix(p_company uuid) returns table(d date, imported boolean)
language sql stable security definer set search_path = public as $$
  with lh as (select (get_heads(array['loan'])->>'loan')::uuid id),
  imp as (select coll_date d from collection_days where company_id = p_company and imported
          union select coll_date from collections c where c.company_id = p_company and c.imported
            and not exists (select 1 from collection_days cd where cd.company_id = p_company and cd.coll_date = c.coll_date and not cd.imported)),
  oth as (select distinct p.post_date d from postings p, lh
           where p.source_type = 'collection' and p.source_id like p_company::text || '|%' and p.amount < 0 and p.ledger_id <> lh.id)
  select x.d, bool_or(x.i) from (select d, true i from imp union all select d, false from oth) x
   where x.d >= (select min(fy.start_date) from financial_years fy where fy.company_id = p_company)
   group by x.d
$$;
revoke all on function coll_days_to_fix(uuid) from public;
revoke all on function coll_days_to_fix(uuid) from authenticated;

create or replace function imported_collection_days(p_company uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  return (select jsonb_build_object('days', count(*), 'imported', count(*) filter (where q.imported), 'first', min(q.d), 'last', max(q.d),
      -- the accounts the old DOS lines credit (other than Cash / bank) and the Loan head: they must be the same
      'old_accounts', (select coalesce(jsonb_agg(distinct la.name), '[]') from voucher_lines vl join vouchers v on v.id = vl.voucher_id
                         join ledger_accounts la on la.id = vl.ledger_id
                        where vl.old_link like 'C:%' and (v.company_id = p_company or v.company_id in (select id from companies where parent_id = p_company))
                          and vl.ledger_id <> (get_heads(array['loan'])->>'loan')::uuid),
      'head', (select name from ledger_accounts where id = (get_heads(array['loan'])->>'loan')::uuid))
    from coll_days_to_fix(p_company) q);
end $$;
grant execute on function imported_collection_days(uuid) to authenticated;

-- post up to p_limit of those days again (oldest first): an imported day loses its old 'C:<date>' lines (in the company and
-- its branches); every day is posted from its collections (Loan head Cr, this app's split); administrator only
create or replace function clean_imported_collections(p_company uuid, p_limit integer default 15) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; k integer := 0; dl integer := 0; left_ integer; bad text;
begin
  if not has_role(array['admin']) then raise exception 'Only the administrator can post the collections again' using errcode = '42501'; end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  for r in select * from coll_days_to_fix(p_company) order by d limit greatest(1, least(coalesce(p_limit, 15), 60)) loop
    if r.imported then
      -- the old lines must credit the account the app credits collections to (the Loan head: the reverse of the loan)
      select la.name into bad from voucher_lines vl join vouchers v on v.id = vl.voucher_id join ledger_accounts la on la.id = vl.ledger_id
       where vl.old_link = 'C:' || to_char(r.d, 'YYYY-MM-DD')
         and (v.company_id = p_company or v.company_id in (select id from companies where parent_id = p_company))
         and vl.ledger_id <> (get_heads(array['loan'])->>'loan')::uuid limit 1;
      if bad is not null then
        raise exception 'The old program posted the collections of % to "%", but this app credits collections to the Loan account "%" (Settings > Posting Accounts Assignment > Loan). Set the Loan account to "%" first.',
          to_char(r.d, 'DD/MM/YYYY'), bad, (select name from ledger_accounts where id = (get_heads(array['loan'])->>'loan')::uuid), bad;
      end if;
      dl := dl + drop_import_links(p_company, array['C:' || to_char(r.d, 'YYYY-MM-DD')]);
    end if;
    perform post_collection_day(p_company, r.d);
    update collection_days set imported = false where company_id = p_company and coll_date = r.d and imported;
    if exists (select 1 from collections where company_id = p_company and coll_date = r.d)
       and not exists (select 1 from collection_days where company_id = p_company and coll_date = r.d) then
      insert into collection_days (company_id, coll_date, updated_by) values (p_company, r.d, auth.uid());
    end if;
    k := k + 1;
  end loop;
  select (imported_collection_days(p_company)->>'days')::integer into left_;
  if k > 0 then
    insert into activity_log (workspace_id, company_id, user_id, kind, area, title, detail)
    values (current_ws(), p_company, auth.uid(), 'edit', 'Collections', 'Collections posted again (Loan A/C)',
            jsonb_build_object('days', k, 'old_lines_removed', dl, 'days_left', left_));
  end if;
  return jsonb_build_object('done', k, 'lines', dl, 'left', left_);
end $$;
revoke all on function clean_imported_collections(uuid, integer) from public;
grant execute on function clean_imported_collections(uuid, integer) to authenticated;
notify pgrst, 'reload schema';
