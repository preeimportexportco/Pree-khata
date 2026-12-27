-- =====================================================================
-- Pree Khata — v23 upgrade (build 38) · deleted bill numbers come back
--   1. BUG: new bills keep eway_bill_no = '' (empty text). The delete and edit checks asked
--      "eway_bill_no is not null" → EVERY bill looked like it had an E-Way Bill:
--        • every deleted bill number was retired for ever (never used again)
--        • staff could not delete any bill, and bill edit said "E-Way Bill active — locked"
--      Now only a REAL E-Way Bill number counts.
--   2. A bill deleted WITHOUT an E-Way Bill → its number goes on a "free numbers" list, and the
--      next new bill takes the lowest free number of the shop's current series first
--      (also numbers below a typed custom number). Deleted WITH an E-Way Bill → still retired.
--   3. Numbers wrongly retired by the bug (that shop has no E-Way Bill at all) are released.
--   Safe to run more than once. Changes no bill.
-- =====================================================================

-- 1. only a real E-Way Bill number counts (patched in place; every "eway_bill_no is not null")
do $do$
declare f text; d text; n int := 0;
begin
  foreach f in array array['public.pk_delete_invoice(text,text,text)', 'public.pk_edit_bill(text,text,text,jsonb)'] loop
    if to_regprocedure(f) is null then continue; end if;
    d := pg_get_functiondef(f::regprocedure);
    if position('eway_bill_no is not null' in d) > 0 then
      execute regexp_replace(d, '(\m[a-z_]+\.)?eway_bill_no is not null', 'nullif(trim(\1eway_bill_no), '''') is not null', 'g');
      n := n + 1;
    end if;
  end loop;
  raise notice 'E-Way checks fixed in % function(s)', n;
end $do$;

-- 2a. free numbers list (server-side only — the functions below use it)
create table if not exists public.pk_invoice_free (
  client_id  text not null,
  invoice_no text not null,
  seq        int,
  freed_by   text,
  freed_at   timestamptz not null default now(),
  primary key (client_id, invoice_no)
);
alter table public.pk_invoice_free enable row level security;
do $$ begin revoke all on public.pk_invoice_free from anon, authenticated; exception when others then null; end $$;
grant all on public.pk_invoice_free to service_role;

-- 2b. delete without an E-Way Bill → the number goes on the free list
do $do$
declare d text;
  o text := $q$if v_ewb and v_no is not null then$q$;
begin
  d := pg_get_functiondef('public.pk_delete_invoice(text,text,text)'::regprocedure);
  if position('pk_invoice_free' in d) > 0 then return; end if;          -- already done
  if position(o in d) = 0 then raise exception 'pk_delete_invoice is different from expected — not changed'; end if;
  execute replace(d, o, $q$if not v_ewb and v_no is not null then
    insert into public.pk_invoice_free (client_id, invoice_no, seq, freed_by)
    values (p_client, v_no, v_seq, (select coalesce(nullif(trim(display_name), ''), login_id) from public.profiles where user_id = auth.uid()))
    on conflict (client_id, invoice_no) do update set seq = excluded.seq, freed_at = now();
  end if;
  $q$ || o);
end $do$;

-- 2c. next number: a freed number of the CURRENT series first (lowest), else the usual next number
do $do$
begin
  if to_regprocedure('public.pk_next_invoice_base(text)') is null then
    alter function public.pk_next_invoice(text) rename to pk_next_invoice_base;
  end if;
end $do$;
create or replace function public.pk_next_invoice(p_client text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c record; r record;
begin
  select * into c from public.clients where id::text = p_client;
  if not found then raise exception 'Shop not found'; end if;
  select f.invoice_no, f.seq into r from public.pk_invoice_free f
  where f.client_id = p_client and f.seq is not null
    -- same format as the shop's series today (prefix + number + suffix) — this keeps invoice_suffix in use
    and f.invoice_no = public.pk_invoice_text(coalesce(c.invoice_prefix, public.pk_initials(c.business_name) || '-'), c.invoice_pad, f.seq) || coalesce(c.invoice_suffix, '')
    and not exists (select 1 from public.bills b where b.client_id::text = p_client and (b.invoice_no = f.invoice_no or b.invoice_seq = f.seq))
    and not exists (select 1 from public.pk_invoice_retired x where x.client_id = p_client and (x.invoice_no = f.invoice_no or x.seq = f.seq))
  order by f.seq limit 1;
  if found then return jsonb_build_object('seq', r.seq, 'invoice_no', r.invoice_no, 'reused', true); end if;
  return public.pk_next_invoice_base(p_client);
end $$;
revoke all on function public.pk_next_invoice(text) from public;
do $$ begin revoke all on function public.pk_next_invoice(text) from anon; exception when others then null; end $$;
grant execute on function public.pk_next_invoice(text) to authenticated, service_role;
revoke all on function public.pk_next_invoice_base(text) from public;
do $$ begin revoke all on function public.pk_next_invoice_base(text) from anon, authenticated; exception when others then null; end $$;
grant execute on function public.pk_next_invoice_base(text) to service_role;

-- 3. release numbers the bug retired: shops that have no real E-Way Bill on any bill
insert into public.pk_invoice_free (client_id, invoice_no, seq, freed_by)
select r.client_id, r.invoice_no, r.seq, 'v23 fix (retired by mistake)'
from public.pk_invoice_retired r
where r.reason = 'Deleted after E-Way Bill'
  and not exists (select 1 from public.bills b where b.client_id::text = r.client_id and nullif(trim(b.eway_bill_no), '') is not null)
on conflict (client_id, invoice_no) do nothing;
delete from public.pk_invoice_retired r
where r.reason = 'Deleted after E-Way Bill'
  and not exists (select 1 from public.bills b where b.client_id::text = r.client_id and nullif(trim(b.eway_bill_no), '') is not null);

select 'v23 ok' as result,
  (select count(*) from public.pk_invoice_free) as free_numbers,
  (select count(*) from public.pk_invoice_retired) as still_retired,
  position('nullif(trim(r.eway_bill_no)' in pg_get_functiondef('public.pk_delete_invoice(text,text,text)'::regprocedure)) > 0 as delete_fixed,
  position('pk_invoice_free' in pg_get_functiondef('public.pk_delete_invoice(text,text,text)'::regprocedure)) > 0 as delete_frees;
