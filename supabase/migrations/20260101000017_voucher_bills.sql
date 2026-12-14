-- 017: Voucher screen as a traditional cash / bank book, with a bill (photo or PDF) on each line.
-- * voucher_lines.bill_path: where the bill file is kept, "<company id>/<file name>" in the private storage bucket "bills".
-- * Storage bucket "bills" (private, 5 MB per file, photos and PDF). People can add and open bills only for
--   companies they have access to; adding needs admin, manager or agent. Files are never shown publicly.
-- * voucher_context returns bill_path; save_voucher stores it (and checks it belongs to the company).
-- Safe to re-run.

alter table voucher_lines add column if not exists bill_path text;

-- the private bucket and its rules (only where Supabase Storage exists; the local test database has none)
do $do$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('bills', 'bills', false, 5242880, array['image/jpeg','image/png','image/webp','application/pdf'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  execute 'drop policy if exists bills_read on storage.objects';
  execute $p$create policy bills_read on storage.objects for select to authenticated
    using (bucket_id = 'bills' and public.can_access_company(((storage.foldername(name))[1])::uuid))$p$;
  execute 'drop policy if exists bills_add on storage.objects';
  execute $p$create policy bills_add on storage.objects for insert to authenticated
    with check (bucket_id = 'bills' and public.has_role(array['admin','manager','agent'])
                and public.can_access_company(((storage.foldername(name))[1])::uuid))$p$;
end $do$;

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
    select coalesce(jsonb_agg(jsonb_build_object('direction',direction,'ledger_id',ledger_id,'amount',amount,'narration',narration,'bill_path',bill_path) order by line_no),'[]')
      into lines from voucher_lines where voucher_id = vid;
  end if;
  return jsonb_build_object('voucher_id', vid, 'version', coalesce(ver,0), 'opening', opening, 'other', other, 'lines', lines);
end $$;

create or replace function save_voucher(p_company uuid, p_date date, p_header uuid, p_mode text, p_lines jsonb, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  vid uuid; ver integer; l jsonb; n integer := 0; plines jsonb := '[]'; amt numeric; v_kind text; cashled uuid; v_ok boolean;
begin
  if not has_role(array['admin','manager','agent']) then
    raise exception 'You are not allowed to save vouchers' using errcode = '42501';
  end if;
  if not can_access_company(p_company) then raise exception 'You do not have access to this company' using errcode = '42501'; end if;
  perform assert_company_feature(p_company, 'voucher');

  -- the header account: Cash head, or an active Bank account
  if p_mode = 'CASH' then
    cashled := (get_heads(array['cash'])->>'cash')::uuid;
    if p_header <> cashled then raise exception 'For a Cash voucher the header must be the Cash account head'; end if;
  elsif p_mode = 'BANK' then
    select la.kind, la.active into v_kind, v_ok from ledger_accounts la where la.id = p_header;
    if v_kind is distinct from 'Bank' or not coalesce(v_ok,false) then raise exception 'Choose an active Bank account'; end if;
  else
    raise exception 'Mode must be CASH or BANK';
  end if;

  select id, version into vid, ver from vouchers
    where company_id = p_company and vdate = p_date and header_ledger_id = p_header for update;
  if (vid is null and coalesce(p_version,0) <> 0) or (vid is not null and ver <> coalesce(p_version,0)) then
    raise exception 'This voucher was changed by someone else. Reload it and try again.';
  end if;

  -- check lines and build the postings
  for l in select * from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
    n := n + 1;
    amt := (l->>'amount')::numeric;
    if amt is null or amt <= 0 then raise exception 'Line %: enter an amount', n; end if;
    if l->>'direction' not in ('IN','OUT') then raise exception 'Line %: enter the amount under Dr or Cr', n; end if;
    if (l->>'ledger_id') is null then raise exception 'Line %: choose the account (Particulars)', n; end if;
    if nullif(l->>'bill_path','') is not null and left(l->>'bill_path', 37) <> p_company::text || '/' then
      raise exception 'Line %: the attached bill does not belong to this company', n; end if;
    if (l->>'ledger_id')::uuid = p_header then raise exception 'Line %: the account cannot be the same as the cash/bank account', n; end if;
    plines := plines
      || jsonb_build_object('ledger_id', p_header, 'amount', case when l->>'direction' = 'IN' then amt else -amt end, 'narration', l->>'narration')
      || jsonb_build_object('ledger_id', (l->>'ledger_id'), 'amount', case when l->>'direction' = 'IN' then -amt else amt end, 'narration', l->>'narration');
  end loop;

  if n = 0 then                                    -- no lines: delete the voucher
    if vid is not null then
      perform repost_source(p_company, 'voucher', vid::text, p_date, '[]'::jsonb);
      delete from vouchers where id = vid;
    end if;
    return voucher_context(p_company, p_date, p_header);
  end if;

  begin
    if vid is null then
      insert into vouchers(company_id, vdate, header_ledger_id, mode, created_by, updated_by)
        values (p_company, p_date, p_header, p_mode, auth.uid(), auth.uid()) returning id into vid;
    else
      update vouchers set version = version + 1, updated_by = auth.uid(), updated_at = now() where id = vid;
    end if;
  exception when unique_violation then
    raise exception 'This voucher was changed by someone else. Reload it and try again.';
  end;

  delete from voucher_lines where voucher_id = vid;
  n := 0;
  for l in select * from jsonb_array_elements(p_lines) loop
    n := n + 1;
    insert into voucher_lines(voucher_id, line_no, direction, ledger_id, amount, narration, bill_path)
      values (vid, n, l->>'direction', (l->>'ledger_id')::uuid, (l->>'amount')::numeric, nullif(trim(coalesce(l->>'narration','')),''), nullif(l->>'bill_path',''));
  end loop;

  -- post: replaces any earlier postings of this voucher; checks balance, period lock and financial year
  perform repost_source(p_company, 'voucher', vid::text, p_date, plines);
  return voucher_context(p_company, p_date, p_header);
end $$;
