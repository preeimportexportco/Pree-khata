-- =====================================================================
-- Pree Khata v33 — Super Admin: reset one client's data, with a 72-hour backup
-- Safe to re-run. Inserts NO data. Changes no existing function.
-- Only the server (service_role) can call these. The Super Admin API
--   1) saves pk_admin_client_export() to a file on the server (kept 72 hours),
--   2) only then calls pk_admin_client_reset(),
--   3) can put a saved file back with pk_admin_client_restore() (it saves the current data first).
-- Never touched: the shop itself (name, GST, plan, wallet, AI fee, settings), owner / staff logins,
-- sessions, E-Way login, AI usage and wallet records.
-- =====================================================================

/* every row of the shop's data tables, as one jsonb (one consistent snapshot) */
create or replace function public.pk_admin_client_export(p_client bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_c text := p_client::text;
begin
  if not exists (select 1 from public.clients where id = p_client) then raise exception 'Client not found'; end if;
  return jsonb_build_object(
    'warehouses',         coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.warehouses t         where t.client_id = p_client), '[]'),
    'suppliers',          coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.suppliers t          where t.client_id = p_client), '[]'),
    'parties',            coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.parties t            where t.client_id = p_client), '[]'),
    'items',              coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.items t              where t.client_id = p_client), '[]'),
    'purchases',          coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.purchases t          where t.client_id = p_client), '[]'),
    'purchase_lines',     coalesce((select jsonb_agg(to_jsonb(t))               from public.purchase_lines t     where t.client_id = p_client), '[]'),
    'supplier_payments',  coalesce((select jsonb_agg(to_jsonb(t))               from public.supplier_payments t  where t.client_id = p_client), '[]'),
    'bills',              coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.bills t              where t.client_id = p_client), '[]'),
    'payments',           coalesce((select jsonb_agg(to_jsonb(t))               from public.payments t           where t.client_id = p_client), '[]'),
    'pk_udhaar_log',      coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.pk_udhaar_log t      where t.client_id = p_client), '[]'),
    'pk_invoice_free',    coalesce((select jsonb_agg(to_jsonb(t))               from public.pk_invoice_free t    where t.client_id = v_c), '[]'),
    'pk_invoice_retired', coalesce((select jsonb_agg(to_jsonb(t))               from public.pk_invoice_retired t where t.client_id = v_c), '[]'),
    'pk_history',         coalesce((select jsonb_agg(to_jsonb(t))               from public.pk_history t         where t.client_id = p_client), '[]'));
end $$;

/* counts of the same tables (shown before a reset / restore) */
create or replace function public.pk_admin_client_counts(p_client bigint)
returns jsonb language sql security definer set search_path = public as $$
  select jsonb_build_object(
    'bills', (select count(distinct coalesce(invoice_no, id::text)) from public.bills where client_id = p_client),
    'bill_lines', (select count(*) from public.bills where client_id = p_client),
    'payments', (select count(*) from public.payments where client_id = p_client),
    'purchases', (select count(*) from public.purchases where client_id = p_client),
    'supplier_payments', (select count(*) from public.supplier_payments where client_id = p_client),
    'udhaar_entries', (select count(*) from public.pk_udhaar_log where client_id = p_client),
    'parties', (select count(*) from public.parties where client_id = p_client),
    'suppliers', (select count(*) from public.suppliers where client_id = p_client),
    'items', (select count(*) from public.items where client_id = p_client),
    'warehouses', (select count(*) from public.warehouses where client_id = p_client),
    'history', (select count(*) from public.pk_history where client_id = p_client));
$$;

/* Reset. Always: bills, payments, purchases, supplier payments, udhaar entries, bill-number lists, History
   (bill numbers start again from the shop's start number).
   p_opts: {"parties":"keep"|"delete", "suppliers":"keep"|"delete", "items":"keep"|"zero"|"delete"}
   keep parties → udhaar 0 · keep suppliers → dues 0 · items "zero" → stock 0. Godowns are kept. */
create or replace function public.pk_admin_client_reset(p_client bigint, p_opts jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_c text := p_client::text; v_before jsonb; v_parties text := coalesce(p_opts->>'parties', 'keep');
        v_sup text := coalesce(p_opts->>'suppliers', 'keep'); v_items text := coalesce(p_opts->>'items', 'keep');
begin
  if not exists (select 1 from public.clients where id = p_client for update) then raise exception 'Client not found'; end if;
  if v_parties not in ('keep', 'delete') or v_sup not in ('keep', 'delete') or v_items not in ('keep', 'zero', 'delete') then raise exception 'Bad reset options'; end if;
  v_before := public.pk_admin_client_counts(p_client);
  delete from public.purchase_lines     where client_id = p_client;
  delete from public.supplier_payments  where client_id = p_client;
  delete from public.purchases          where client_id = p_client;
  delete from public.payments           where client_id = p_client;
  delete from public.bills              where client_id = p_client;
  delete from public.pk_udhaar_log      where client_id = p_client;
  delete from public.pk_invoice_free    where client_id = v_c;
  delete from public.pk_invoice_retired where client_id = v_c;
  if v_parties = 'delete' then delete from public.parties where client_id = p_client;
  else update public.parties set udhaar_balance = 0 where client_id = p_client and coalesce(udhaar_balance, 0) <> 0; end if;
  if v_sup = 'delete' then delete from public.suppliers where client_id = p_client;
  else update public.suppliers set due_inr = 0, due_cny = 0 where client_id = p_client and (coalesce(due_inr, 0) <> 0 or coalesce(due_cny, 0) <> 0); end if;
  if v_items = 'delete' then delete from public.items where client_id = p_client;
  elsif v_items = 'zero' then update public.items set stock = 0 where client_id = p_client and coalesce(stock, 0) <> 0; end if;
  delete from public.pk_history where client_id = p_client;      -- last: the deletes above write history rows
  return jsonb_build_object('before', v_before, 'after', public.pk_admin_client_counts(p_client));
end $$;

/* Restore a saved export: the shop's data tables become exactly the saved copy (rows of THIS client only). */
create or replace function public.pk_admin_client_restore(p_client bigint, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_c text := p_client::text;
begin
  if not exists (select 1 from public.clients where id = p_client for update) then raise exception 'Client not found'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' or jsonb_typeof(p_data->'bills') <> 'array' then raise exception 'Backup file is not valid'; end if;
  -- 1) clear (children first)
  delete from public.purchase_lines     where client_id = p_client;
  delete from public.supplier_payments  where client_id = p_client;
  delete from public.purchases          where client_id = p_client;
  delete from public.payments           where client_id = p_client;
  delete from public.bills              where client_id = p_client;
  delete from public.pk_udhaar_log      where client_id = p_client;
  delete from public.pk_invoice_free    where client_id = v_c;
  delete from public.pk_invoice_retired where client_id = v_c;
  delete from public.items              where client_id = p_client;
  delete from public.parties            where client_id = p_client;
  delete from public.suppliers          where client_id = p_client;
  delete from public.warehouses         where client_id = p_client;
  -- 2) put back (parents first) — same ids, same values
  insert into public.warehouses         select * from jsonb_populate_recordset(null::public.warehouses,         coalesce(p_data->'warehouses', '[]'))         r where r.client_id = p_client;
  insert into public.suppliers          select * from jsonb_populate_recordset(null::public.suppliers,          coalesce(p_data->'suppliers', '[]'))          r where r.client_id = p_client;
  insert into public.parties            select * from jsonb_populate_recordset(null::public.parties,            coalesce(p_data->'parties', '[]'))            r where r.client_id = p_client;
  insert into public.items              select * from jsonb_populate_recordset(null::public.items,              coalesce(p_data->'items', '[]'))              r where r.client_id = p_client;
  insert into public.purchases          select * from jsonb_populate_recordset(null::public.purchases,          coalesce(p_data->'purchases', '[]'))          r where r.client_id = p_client;
  insert into public.purchase_lines     select * from jsonb_populate_recordset(null::public.purchase_lines,     coalesce(p_data->'purchase_lines', '[]'))     r where r.client_id = p_client;
  insert into public.supplier_payments  select * from jsonb_populate_recordset(null::public.supplier_payments,  coalesce(p_data->'supplier_payments', '[]'))  r where r.client_id = p_client;
  insert into public.bills              select * from jsonb_populate_recordset(null::public.bills,              coalesce(p_data->'bills', '[]'))              r where r.client_id = p_client;
  insert into public.payments           select * from jsonb_populate_recordset(null::public.payments,           coalesce(p_data->'payments', '[]'))           r where r.client_id = p_client;
  insert into public.pk_udhaar_log      select * from jsonb_populate_recordset(null::public.pk_udhaar_log,      coalesce(p_data->'pk_udhaar_log', '[]'))      r where r.client_id = p_client;
  insert into public.pk_invoice_free    select * from jsonb_populate_recordset(null::public.pk_invoice_free,    coalesce(p_data->'pk_invoice_free', '[]'))    r where r.client_id = v_c;
  insert into public.pk_invoice_retired select * from jsonb_populate_recordset(null::public.pk_invoice_retired, coalesce(p_data->'pk_invoice_retired', '[]')) r where r.client_id = v_c;
  -- 3) History exactly as saved (the inserts above add "item added" rows — those go)
  delete from public.pk_history where client_id = p_client;
  insert into public.pk_history         select * from jsonb_populate_recordset(null::public.pk_history,         coalesce(p_data->'pk_history', '[]'))         r where r.client_id = p_client;
  -- (id counters only move forward, and the restored ids are older → new rows never clash)
  return jsonb_build_object('after', public.pk_admin_client_counts(p_client));
end $$;

revoke all on function public.pk_admin_client_export(bigint), public.pk_admin_client_counts(bigint),
  public.pk_admin_client_reset(bigint, jsonb), public.pk_admin_client_restore(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.pk_admin_client_export(bigint), public.pk_admin_client_counts(bigint),
  public.pk_admin_client_reset(bigint, jsonb), public.pk_admin_client_restore(bigint, jsonb) to service_role;

/* Big backups go up in pieces (the API gateway limits one request's size):
   pk_admin_stage_put() keeps one piece, pk_admin_client_restore_staged() joins them and restores, then clears them. */
create table if not exists public.pk_admin_restore_stage (
  stage_id uuid not null, tbl text not null, part int not null, rows jsonb not null, created_at timestamptz not null default now(),
  primary key (stage_id, tbl, part));
alter table public.pk_admin_restore_stage enable row level security;
revoke all on table public.pk_admin_restore_stage from public, anon, authenticated;

create or replace function public.pk_admin_stage_put(p_stage uuid, p_tbl text, p_part int, p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
begin
  if p_tbl not in ('warehouses','suppliers','parties','items','purchases','purchase_lines','supplier_payments','bills','payments',
                   'pk_udhaar_log','pk_invoice_free','pk_invoice_retired','pk_history') then raise exception 'Bad table'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Rows must be a list'; end if;
  delete from public.pk_admin_restore_stage where created_at < now() - interval '1 day';
  insert into public.pk_admin_restore_stage (stage_id, tbl, part, rows) values (p_stage, p_tbl, p_part, p_rows)
    on conflict (stage_id, tbl, part) do update set rows = excluded.rows;
  return jsonb_array_length(p_rows);
end $$;

create or replace function public.pk_admin_client_restore_staged(p_client bigint, p_stage uuid, p_expect int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_data jsonb := '{}'::jsonb; v_n int; r record;
begin
  for r in select tbl, coalesce(jsonb_agg(e order by part), '[]'::jsonb) rws
             from public.pk_admin_restore_stage s, jsonb_array_elements(s.rows) e where s.stage_id = p_stage group by tbl loop
    v_data := v_data || jsonb_build_object(r.tbl, r.rws);
  end loop;
  select coalesce(sum(jsonb_array_length(value)), 0) into v_n from jsonb_each(v_data);
  if v_n <> p_expect then raise exception 'Backup poora nahi pahuncha (% / % rows) — kuch nahi badla', v_n, p_expect; end if;
  if not (v_data ? 'bills') then v_data := v_data || '{"bills":[]}'::jsonb; end if;
  delete from public.pk_admin_restore_stage where stage_id = p_stage;
  return public.pk_admin_client_restore(p_client, v_data);
end $$;

revoke all on function public.pk_admin_stage_put(uuid, text, int, jsonb), public.pk_admin_client_restore_staged(bigint, uuid, int) from public, anon, authenticated;
grant execute on function public.pk_admin_stage_put(uuid, text, int, jsonb), public.pk_admin_client_restore_staged(bigint, uuid, int) to service_role;

notify pgrst, 'reload schema';
