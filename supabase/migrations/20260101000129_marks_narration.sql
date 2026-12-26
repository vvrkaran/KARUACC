-- MARKS AND DAY BOOK NARRATION SETTINGS (owner: "give various conditions in settings with options: Same date coloured dot,
-- Same collection 2, Over collection !"; "Settings: Day book narration bold / bigger (some clients want the party name bolder
-- only for loans)"):
-- 1. app_setting_keys() gets mkdate / mkdup / mkover / mkbook (the mark of each condition on entry lines) and nrbold / nrsize
--    (Day book / Ledger narration: bold off / all / loans only; size normal / large). The values are checked in display.js.
-- 2. rpt_daybook_dos: each row also says 'loan' (a loan's own posting, or an imported Cash / Bank book line of a loan,
--    old_link 'L:'), so "loans only" can bold just those narrations. Otherwise unchanged (copied from migration 039).
create or replace function app_setting_keys() returns text[]
language sql immutable as $$
  select array['books', 'words', 'groups', 'start', 'runbal', 'tbcols', 'calday', 'calacc', 'calaccName', 'neg', 'bookcols', 'dashstmts', 'calstyle', 'grpdrill',
               'figs', 'paise', 'units', 'npa_days', 'colllay', 'screen', 'prsize', 'prweight', 'font', 'collod',
               'collpay', 'colltot', 'thou', 'dashfirst', 'calopen', 'tblook', 'tbrow', 'railstyle', 'raillbl', 'focustop',
               'tbcolor', 'tbhead', 'tbcursor', 'tbtotal', 'tbbar', 'tbframe', 'dcorder', 'bsside', 'plside', 'lang', 'backclr',
               'mkdate', 'mkdup', 'mkover', 'mkbook', 'nrbold', 'nrsize']
$$;

create or replace function rpt_daybook_dos(p_company uuid, p_from date, p_to date, p_branches boolean default false)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cash uuid; res jsonb;
begin
  perform 1 from report_companies(p_company, p_branches);    -- access check
  if p_to < p_from then raise exception 'The To date is before the From date'; end if;
  if p_to - p_from > 92 then raise exception 'Choose at most about three months for the day book'; end if;
  cash := head_ledger('cash');

  with cos as (select * from report_companies(p_company, p_branches) c(id)),
  vl as (
    select v.vdate d, v.created_at t, v.id::text src, l.line_no ln, v.header_ledger_id hd, l.direction dir, l.ledger_id acc, l.amount amt, l.narration nar, (l.old_link like 'L:%') lo
      from vouchers v join voucher_lines l on l.voucher_id = v.id
     where v.company_id in (select id from cos) and v.vdate between p_from and p_to),
  legs as (
    -- a Cash book line: only the other account
    select d, t, src, ln, 0 seq, (dir = 'OUT') dr, acc lid, amt, nar, lo from vl where hd = cash
    union all
    -- a Bank book line: the bank first (with the narration), then the other account (left out when it is Cash)
    select d, t, src, ln, 0, (dir = 'IN'), hd, amt, nar, lo from vl where hd is distinct from cash
    union all
    select d, t, src, ln, 1, (dir = 'OUT'), acc, amt, null, lo from vl where hd is distinct from cash and acc is distinct from cash
    union all
    -- journals, loans, collections: every account but Cash, Dr first; the narration on the first one
    select po.post_date, min(po.created_at) over (partition by po.source_type, po.source_id, po.company_id), po.source_type || po.source_id || po.company_id::text, 0,
           row_number() over (partition by po.source_type, po.source_id, po.company_id order by (po.amount < 0), la.name)::int,
           po.amount > 0, po.ledger_id, abs(po.amount), po.narration, (po.source_type = 'loan')
      from report_postings(p_company, p_branches) po join ledger_accounts la on la.id = po.ledger_id
     where po.post_date between p_from and p_to and po.source_type not in ('voucher', 'opening', 'opening_adj')
       and po.ledger_id is distinct from cash and po.amount <> 0),
  rows_ as (
    select legs.*, la.name,
           -- the narration only under the first account of an entry (a journal repeats it on every line)
           case when seq <= (case when src ~ '^[0-9a-f-]{36}$' then 0 else 1 end) then nar end shown
      from legs join ledger_accounts la on la.id = legs.lid),
  days as (select distinct d from rows_)
  select coalesce(jsonb_agg(jsonb_build_object(
           'date', dd.d,
           'opening', coalesce((select sum(po.amount) from report_postings(p_company, p_branches) po
                                 where po.ledger_id = cash and (po.post_date < dd.d or (po.post_date = dd.d and po.source_type in ('opening','opening_adj')))), 0),
           'rows', (select jsonb_agg(jsonb_build_object('to', r.dr, 'name', r.name, 'ledger_id', r.lid, 'narration', r.shown, 'amount', r.amt, 'loan', coalesce(r.lo, false))
                                      order by r.t, r.src, r.ln, r.seq)
                      from rows_ r where r.d = dd.d)) order by dd.d), '[]'::jsonb)
    into res from days dd;
  return jsonb_build_object('cash', (select name from ledger_accounts where id = cash), 'days', res);
end $$;
revoke execute on function rpt_daybook_dos(uuid, date, date, boolean) from public;
grant execute on function rpt_daybook_dos(uuid, date, date, boolean) to authenticated;
