-- Voucher bills (migration 017). Run after 05_sample_data.sql.
\set ON_ERROR_STOP 0

-- A. a small stand-in for Supabase Storage, then run 017 again (it must be safe to re-run)
create schema if not exists storage;
create table if not exists storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant usage on schema storage to authenticated; grant select, insert on storage.objects to authenticated;
\i supabase/migrations/20260101000017_voucher_bills.sql
\i supabase/migrations/20260101000017_voucher_bills.sql
select id, public, file_size_limit from storage.buckets;                         -- expect bills | f | 5242880
select policyname, cmd from pg_policies where schemaname = 'storage' order by 1; -- expect bills_add INSERT, bills_read SELECT

create temp table ids as select (select id from companies where code='SF') sf, (select id from companies where code='MAIN') main,
  (select id from ledger_accounts where code='CASH') cash, (select id from ledger_accounts where code='EXP') exp, (select id from ledger_accounts where code='INT') inc;
grant select on ids to authenticated;
set role authenticated;
set app.uid='11111111-1111-1111-1111-111111111111';

-- B. a voucher line with a bill, one without
select (save_voucher((select sf from ids), '2026-11-02', (select cash from ids), 'CASH', jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',500,'narration','Tea','bill_path',(select sf from ids)::text || '/bill1.jpg'),
  jsonb_build_object('direction','IN','ledger_id',(select inc from ids),'amount',2000)), 0))->'lines' as lines;
--   expect line 1 with bill_path "<SF id>/bill1.jpg", line 2 with bill_path null
-- C. a bill of another company is refused
select save_voucher((select sf from ids), '2026-11-03', (select cash from ids), 'CASH', jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',100,'bill_path',(select main from ids)::text || '/x.jpg')), 0);
--   expect ERROR: Line 1: the attached bill does not belong to this company
-- D. removing the bill on edit
select (save_voucher((select sf from ids), '2026-11-02', (select cash from ids), 'CASH', jsonb_build_array(
  jsonb_build_object('direction','OUT','ledger_id',(select exp from ids),'amount',500,'narration','Tea')), 1))->'lines'->0->>'bill_path' is null as removed;  -- expect t
-- E. storage rules: adding and reading a bill of a company the user can see
insert into storage.objects(bucket_id, name) values ('bills', (select sf from ids)::text || '/bill2.jpg');
select count(*) from storage.objects where bucket_id = 'bills';   -- expect 1
reset role;
