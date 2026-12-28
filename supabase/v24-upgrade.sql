-- =====================================================================
-- Pree Khata — v24 upgrade (build 40) · party ledger
--   "Udhaar jodo" (pk_add_udhaar) changed the party balance but wrote no record, so a
--   party ledger could not show it. Now every manual udhaar add is logged in
--   pk_udhaar_log (shop reads its own rows; only the database writes them).
--   Safe to run more than once. Changes no balance.
-- =====================================================================
create table if not exists public.pk_udhaar_log (
  id         bigserial primary key,
  client_id  bigint not null,
  party_id   text,
  party_name text not null,
  amount     numeric not null,
  note       text,
  by_name    text,
  created_at timestamptz not null default now());
create index if not exists pk_udhaar_log_party on public.pk_udhaar_log (client_id, party_name, created_at);
alter table public.pk_udhaar_log enable row level security;
drop policy if exists pk_udhaar_log_read on public.pk_udhaar_log;
create policy pk_udhaar_log_read on public.pk_udhaar_log for select to authenticated
  using (client_id::text = public.my_client_id() or public.is_admin());
revoke all on public.pk_udhaar_log from anon, authenticated;
grant select on public.pk_udhaar_log to authenticated;
revoke all on sequence public.pk_udhaar_log_id_seq from anon, authenticated;

create or replace function public.pk_add_udhaar(p_client text, p_party_name text, p_amount numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_party record; v_new numeric;
begin
  if not public.pk_can_act(p_client) then raise exception 'Not allowed for this shop' using errcode = '42501'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Amount 0 se zyada daaliye'; end if;
  select * into v_party from public.parties where client_id::text = p_client and lower(trim(name)) = lower(trim(p_party_name)) limit 1 for update;
  if not found then raise exception 'Party nahi mili: %', p_party_name; end if;
  update public.parties set udhaar_balance = coalesce(udhaar_balance, 0) + p_amount where id = v_party.id returning udhaar_balance into v_new;
  insert into public.pk_udhaar_log (client_id, party_id, party_name, amount, note, by_name)
  values (v_party.client_id, v_party.id::text, v_party.name, p_amount, nullif(trim(coalesce(p_note, '')), ''), public.pk_who());
  return jsonb_build_object('party_name', v_party.name, 'added', p_amount, 'party_udhaar', v_new);
end $$;
revoke all on function public.pk_add_udhaar(text, text, numeric, text) from public, anon;
grant execute on function public.pk_add_udhaar(text, text, numeric, text) to authenticated, service_role;

select 'v24 ok' as result, to_regclass('public.pk_udhaar_log') is not null as log_table;
