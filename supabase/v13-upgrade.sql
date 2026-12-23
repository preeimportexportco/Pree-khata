-- =====================================================================
-- Pree Khata — v13 upgrade (run ONCE in Supabase → SQL Editor, after v12)
--   History tab: the database itself writes down WHAT was added / changed / deleted, WHEN and BY WHOM.
--     • new item, new party, new godown              (every insert)
--     • stock added / reduced, rate or name changed   (direct edits — a sale's stock cut is shown by the bill itself)
--     • item deleted, whole bill deleted
--   Shop owner and staff can only READ their own shop's history; nobody can write or change it from the browser.
--   Changes no existing data. History starts from the moment this runs (bills and payments show from the start).
-- =====================================================================
-- client_id takes the same type as clients.id (bigint or uuid — works on both); other ids are kept as text
do $$
declare v_t text;
begin
  select format_type(a.atttypid, a.atttypmod) into v_t from pg_attribute a where a.attrelid = 'public.clients'::regclass and a.attname = 'id';
  execute format($f$create table if not exists public.pk_history (
    id             bigserial primary key,
    client_id      %s not null references public.clients(id) on delete cascade,
    at             timestamptz not null default now(),
    kind           text not null,          -- item_add item_edit stock_add stock_less item_delete party_add godown_add bill_delete
    ref_id         text,
    name           text,
    party_name     text,
    warehouse_id   text,
    warehouse_name text,
    qty            numeric,
    unit           text,
    rate           numeric,
    amount         numeric,
    detail         jsonb,
    by_user        uuid,
    by_name        text)$f$, v_t);
end $$;
create index if not exists pk_history_client_at on public.pk_history (client_id, at desc);
alter table public.pk_history enable row level security;
drop policy if exists pk_history_read on public.pk_history;
create policy pk_history_read on public.pk_history for select to authenticated
  using (client_id::text = public.my_client_id() or public.is_admin());
revoke all on public.pk_history from anon, authenticated;
grant select on public.pk_history to authenticated;
revoke all on sequence public.pk_history_id_seq from anon, authenticated;

/* who is doing it → "Rajesh (staff)" (same words as on bills) */
create or replace function public.pk_who() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(trim(p.display_name), ''), p.login_id)
      || case p.role when 'staff' then ' (staff)' when 'admin' then ' (admin)' else ' (owner)' end
  from public.profiles p where p.user_id = auth.uid();
$$;
revoke all on function public.pk_who() from public, anon;

/* the only way a row gets into pk_history (called by the triggers below) */
drop function if exists public.pk_hist_add(uuid, text, uuid, text, text, uuid, numeric, text, numeric, numeric, jsonb);
create or replace function public.pk_hist_add(p_client text, p_kind text, p_ref text, p_name text, p_party text, p_wh text,
  p_qty numeric, p_unit text, p_rate numeric, p_amount numeric, p_detail jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() < 1 then raise exception 'History sirf database khud likhta hai' using errcode = '42501'; end if;   -- no forged lines
  if p_client is null or not exists (select 1 from public.clients where id::text = p_client) then return; end if;         -- shop being deleted
  insert into public.pk_history (client_id, kind, ref_id, name, party_name, warehouse_id, warehouse_name, qty, unit, rate, amount, detail, by_user, by_name)
  values ((select id from public.clients where id::text = p_client), p_kind, p_ref, p_name, p_party, p_wh, (select name from public.warehouses where id::text = p_wh),
          p_qty, p_unit, p_rate, p_amount, p_detail, auth.uid(), coalesce(public.pk_who(), case when auth.uid() is null then 'Super Admin' end));
end $$;
revoke all on function public.pk_hist_add(text, text, text, text, text, text, numeric, text, numeric, numeric, jsonb) from public, anon;
grant execute on function public.pk_hist_add(text, text, text, text, text, text, numeric, text, numeric, numeric, jsonb) to authenticated, service_role;   -- needed by the item trigger; refuses any direct call

/* items: added / edited / deleted.  This trigger runs with the caller's rights on purpose:
   a direct edit from the app runs as "authenticated" (logged), while a sale / bill edit / bill delete
   runs inside the shop's own database functions (not logged here — the bill is the record). */
create or replace function public.pk_hist_items() returns trigger
language plpgsql set search_path = public as $$
declare v_kind text; v_det jsonb := '{}'::jsonb;
begin
  if tg_op = 'INSERT' then
    perform public.pk_hist_add(new.client_id::text, 'item_add', new.id::text, new.name, null, new.warehouse_id::text, new.stock, new.unit, new.rate, null, null);
    return new;
  elsif tg_op = 'DELETE' then
    perform public.pk_hist_add(old.client_id::text, 'item_delete', old.id::text, old.name, null, old.warehouse_id::text, old.stock, old.unit, old.rate, null, null);
    return old;
  end if;
  if current_user not in ('authenticated', 'service_role') then return new; end if;     -- a sale / bill change → the bill shows it
  if new.name is distinct from old.name then v_det := v_det || jsonb_build_object('name', jsonb_build_array(old.name, new.name)); end if;
  if new.rate is distinct from old.rate then v_det := v_det || jsonb_build_object('rate', jsonb_build_array(old.rate, new.rate)); end if;
  if new.gst_percent is distinct from old.gst_percent then v_det := v_det || jsonb_build_object('gst', jsonb_build_array(old.gst_percent, new.gst_percent)); end if;
  if new.unit is distinct from old.unit then v_det := v_det || jsonb_build_object('unit', jsonb_build_array(old.unit, new.unit)); end if;
  if new.warehouse_id is distinct from old.warehouse_id then v_det := v_det || jsonb_build_object('godown', jsonb_build_array(
      (select name from public.warehouses where id = old.warehouse_id), (select name from public.warehouses where id = new.warehouse_id))); end if;
  if new.hsn_code is distinct from old.hsn_code then v_det := v_det || jsonb_build_object('hsn', jsonb_build_array(old.hsn_code, new.hsn_code)); end if;
  if coalesce(new.stock, 0) <> coalesce(old.stock, 0) then v_det := v_det || jsonb_build_object('stock', jsonb_build_array(old.stock, new.stock)); end if;
  if v_det = '{}'::jsonb then return new; end if;
  v_kind := case when (v_det - 'stock') = '{}'::jsonb then (case when coalesce(new.stock, 0) > coalesce(old.stock, 0) then 'stock_add' else 'stock_less' end) else 'item_edit' end;
  perform public.pk_hist_add(new.client_id::text, v_kind, new.id::text, new.name, null, new.warehouse_id::text,
    case when v_det ? 'stock' then coalesce(new.stock, 0) - coalesce(old.stock, 0) end, new.unit, new.rate, null, v_det);
  return new;
end $$;
drop trigger if exists items_history on public.items;
create trigger items_history after insert or update or delete on public.items
  for each row execute function public.pk_hist_items();

create or replace function public.pk_hist_parties() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.pk_hist_add(new.client_id::text, 'party_add', new.id::text, new.name, new.name, null, null, null, null, null,
    jsonb_strip_nulls(jsonb_build_object('phone', new.phone, 'gstin', new.gstin)));
  return new;
end $$;
drop trigger if exists parties_history on public.parties;
create trigger parties_history after insert on public.parties for each row execute function public.pk_hist_parties();

create or replace function public.pk_hist_warehouses() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.pk_hist_add(new.client_id::text, 'godown_add', new.id::text, new.name, null, new.id::text, null, null, null, null,
    jsonb_strip_nulls(jsonb_build_object('location', new.location)));
  return new;
end $$;
drop trigger if exists warehouses_history on public.warehouses;
create trigger warehouses_history after insert on public.warehouses for each row execute function public.pk_hist_warehouses();

/* a whole bill deleted → one line (a bill edit that drops some of its items is not a delete) */
create or replace function public.pk_hist_bills_del() returns trigger
language plpgsql security definer set search_path = public as $$
declare g record;
begin
  for g in
    select o.client_id, coalesce(o.invoice_no, o.id::text) as k, max(o.invoice_no) as invoice_no, max(o.party_name) as party_name,
           (array_agg(o.warehouse_id))[1] as wh, sum(coalesce(o.total_amount, 0)) as total,
           jsonb_agg(jsonb_build_object('item', o.item_name, 'qty', o.qty, 'rate', o.rate, 'amount', o.total_amount)) as lines
    from gone o group by o.client_id, coalesce(o.invoice_no, o.id::text)
  loop
    if g.invoice_no is not null and exists (select 1 from public.bills b where b.client_id = g.client_id and b.invoice_no = g.invoice_no) then continue; end if;
    perform public.pk_hist_add(g.client_id::text, 'bill_delete', null, coalesce(g.invoice_no, 'Bill'), g.party_name, g.wh::text, null, null, null, g.total,
      jsonb_build_object('lines', g.lines));
  end loop;
  return null;
end $$;
drop trigger if exists bills_history_del on public.bills;
create trigger bills_history_del after delete on public.bills referencing old table as gone
  for each statement execute function public.pk_hist_bills_del();

select 'v13 upgrade done' as status,
  (select count(*) from pg_tables t where t.schemaname = 'public' and not t.rowsecurity) as tables_without_rls;
