-- =====================================================================
-- Pree Khata v27 — Purchase bills (kharid), supplier dues, ¥ RMB bills
-- Safe to re-run. Inserts NO data.
--   1. Sale bills can be in ¥ (CNY): bills.currency / fx_rate / rate_fc / total_fc.
--      The ₹ columns (rate, total_amount) always hold the ₹ value (¥ × rate) so every
--      report, udhaar and E-Way total stays in ₹. ¥ bills carry no GST.
--   2. suppliers  — who the shop buys from; dues kept in ₹ and ¥ separately.
--   3. purchases + purchase_lines — purchase bill: stock goes UP, item kharid rate
--      (purchase_rate, ₹ per unit) is updated, supplier due goes up by the unpaid part.
--   4. supplier_payments — money paid to a supplier (against bills, oldest first).
--   5. RPCs: pk_create_purchase · pk_edit_purchase · pk_delete_purchase ·
--            pk_pay_supplier · pk_create_sale_fx
-- =====================================================================

-- ---------- 1. ¥ on sale bills ----------
alter table public.bills
  add column if not exists currency text not null default 'INR',
  add column if not exists fx_rate  numeric not null default 1,      -- ₹ per 1 unit of the bill currency
  add column if not exists rate_fc  numeric,                         -- rate in the bill currency (¥)
  add column if not exists total_fc numeric;                         -- line total in the bill currency (¥)
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'bills_currency_chk') then
    alter table public.bills add constraint bills_currency_chk check (currency in ('INR', 'CNY'));
  end if;
end $$;

/* Keeps a ¥ line consistent on every insert / update (also when pk_edit_bill changes it):
   ¥ rate is the truth → ₹ rate = ¥ rate × fx, line ₹ total = ¥ total × fx, GST 0.
   A new line added to an existing ¥ bill takes that bill's currency and rate. */
create or replace function public.pk_bills_fx() returns trigger
language plpgsql security definer set search_path = public as $$
declare s record;
begin
  if tg_op = 'INSERT' and coalesce(new.currency, 'INR') = 'INR' and new.invoice_no is not null then
    select currency, fx_rate into s from public.bills
     where client_id = new.client_id and invoice_no = new.invoice_no and currency <> 'INR' limit 1;
    if found then new.currency := s.currency; new.fx_rate := s.fx_rate; new.rate_fc := null; end if;
  end if;
  if coalesce(new.currency, 'INR') = 'INR' then
    new.currency := 'INR'; new.fx_rate := 1; new.rate_fc := null; new.total_fc := null;
    return new;
  end if;
  if coalesce(new.fx_rate, 0) <= 0 then raise exception '¥ ka rate (1 ¥ = ₹ ?) sahi nahi'; end if;
  if new.rate_fc is null
     or (tg_op = 'UPDATE' and new.rate is distinct from old.rate and new.rate_fc is not distinct from old.rate_fc) then
    new.rate_fc := round(coalesce(new.rate, 0) / new.fx_rate, 4);
  end if;
  new.total_fc     := round(coalesce(new.qty, 0) * new.rate_fc, 2);
  new.rate         := new.rate_fc * new.fx_rate;
  new.gst_amount   := 0;
  new.total_amount := round(new.total_fc * new.fx_rate, 2);
  return new;
end $$;
drop trigger if exists bills_fx on public.bills;
create trigger bills_fx before insert or update on public.bills
  for each row execute function public.pk_bills_fx();

-- ---------- 2. Suppliers ----------
create table if not exists public.suppliers (
  id         bigserial primary key,
  client_id  bigint not null references public.clients(id) on delete cascade,
  name       text not null,
  phone      text,
  gstin      text,
  address    text,
  country    text,
  due_inr    numeric not null default 0,      -- shop still has to pay (₹ bills + opening)
  due_cny    numeric not null default 0,      -- shop still has to pay (¥ bills + opening)
  note       text,
  created_at timestamptz not null default now()
);
create unique index if not exists suppliers_client_name on public.suppliers (client_id, lower(trim(name)));

-- ---------- 3. Purchase bills ----------
create table if not exists public.purchases (
  id               bigserial primary key,
  client_id        bigint not null references public.clients(id) on delete cascade,
  ref_no           text not null,                 -- shop's own number: P-0001
  ref_seq          int,
  supplier_id      bigint references public.suppliers(id) on delete set null,
  supplier_name    text not null,
  supplier_bill_no text,                          -- number printed on the supplier's bill
  purchase_date    date not null default ((now() at time zone 'Asia/Kolkata')::date),
  currency         text not null default 'INR' check (currency in ('INR', 'CNY')),
  fx_rate          numeric not null default 1 check (fx_rate > 0),
  subtotal         numeric not null default 0,    -- bill currency, before GST
  gst_amount       numeric not null default 0,    -- bill currency
  total            numeric not null default 0,    -- bill currency
  total_inr        numeric not null default 0,    -- ₹ value (total × fx)
  paid             numeric not null default 0,    -- bill currency
  payment_status   text not null default 'unpaid' check (payment_status in ('paid', 'partial', 'unpaid')),
  note             text,
  message          text,                          -- what was spoken / typed (AI)
  created_by_user_id uuid,
  created_by_name  text,
  created_at       timestamptz not null default now(),
  edited_at        timestamptz,
  edited_by_name   text
);
create unique index if not exists purchases_client_ref on public.purchases (client_id, ref_no);
create index if not exists purchases_client_date on public.purchases (client_id, purchase_date);
create index if not exists purchases_supplier on public.purchases (supplier_id);

create table if not exists public.purchase_lines (
  id             bigserial primary key,
  purchase_id    bigint not null references public.purchases(id) on delete cascade,
  client_id      bigint not null references public.clients(id) on delete cascade,
  item_ref       text,                            -- items.id
  item_name      text not null,
  unit           text,
  warehouse_id   bigint,
  warehouse_name text,
  qty            numeric not null check (qty > 0),
  rate           numeric not null check (rate >= 0),   -- bill currency per unit, before GST
  gst_percent    numeric not null default 0,
  gst_amount     numeric not null default 0,      -- bill currency
  total          numeric not null default 0,      -- bill currency, with GST
  cost_inr       numeric not null default 0       -- ₹ per unit (rate × fx) → items.purchase_rate
);
create index if not exists purchase_lines_purchase on public.purchase_lines (purchase_id);

create table if not exists public.supplier_payments (
  id            uuid primary key default gen_random_uuid(),
  client_id     bigint not null references public.clients(id) on delete cascade,
  supplier_id   bigint references public.suppliers(id) on delete set null,
  supplier_name text not null,
  purchase_id   bigint references public.purchases(id) on delete cascade,
  amount        numeric not null check (amount > 0),
  currency      text not null default 'INR' check (currency in ('INR', 'CNY')),
  mode          text,
  note          text,
  created_at    timestamptz not null default now(),
  created_by_user_id uuid,
  created_by_name text
);
create index if not exists supplier_payments_client on public.supplier_payments (client_id, created_at);

-- who made it (same stamp as bills / payments)
drop trigger if exists purchases_set_creator on public.purchases;
create trigger purchases_set_creator before insert on public.purchases for each row execute function public.set_bill_creator();
drop trigger if exists supplier_payments_set_creator on public.supplier_payments;
create trigger supplier_payments_set_creator before insert on public.supplier_payments for each row execute function public.set_bill_creator();

-- ---------- 4. Row level security ----------
alter table public.suppliers         enable row level security;
alter table public.purchases         enable row level security;
alter table public.purchase_lines    enable row level security;
alter table public.supplier_payments enable row level security;
do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public'
           and tablename in ('suppliers', 'purchases', 'purchase_lines', 'supplier_payments') loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;
-- suppliers: like parties (owner + staff read / add / edit, owner deletes)
create policy suppliers_admin_all on public.suppliers for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy suppliers_own_read  on public.suppliers for select to authenticated using (client_id::text = public.my_client_id());
create policy suppliers_own_ins   on public.suppliers for insert to authenticated with check (client_id::text = public.my_client_id());
create policy suppliers_own_upd   on public.suppliers for update to authenticated using (client_id::text = public.my_client_id()) with check (client_id::text = public.my_client_id());
create policy suppliers_owner_del on public.suppliers for delete to authenticated using (client_id::text = public.my_client_id() and public.my_role() = 'client');
-- purchase bills + payments: read own; every write goes through the functions below
create policy purchases_admin_all on public.purchases for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy purchases_own_read  on public.purchases for select to authenticated using (client_id::text = public.my_client_id());
create policy purchase_lines_admin_all on public.purchase_lines for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy purchase_lines_own_read  on public.purchase_lines for select to authenticated using (client_id::text = public.my_client_id());
create policy supplier_payments_admin_all on public.supplier_payments for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy supplier_payments_own_read  on public.supplier_payments for select to authenticated using (client_id::text = public.my_client_id());

revoke all on public.suppliers, public.purchases, public.purchase_lines, public.supplier_payments from anon;
grant select, insert, update, delete on public.suppliers to authenticated;
grant select on public.purchases, public.purchase_lines, public.supplier_payments to authenticated;
grant insert, update, delete on public.purchases, public.purchase_lines, public.supplier_payments to authenticated;   -- RLS: admin only
grant all on public.suppliers, public.purchases, public.purchase_lines, public.supplier_payments to service_role;
grant usage, select on sequence public.suppliers_id_seq, public.purchases_id_seq, public.purchase_lines_id_seq to authenticated, service_role;

-- ---------- 5. Functions ----------
/* supplier row by name (created when new) — locked for the update that follows */
create or replace function public.pk_supplier_for(p_client text, p_name text) returns public.suppliers
language plpgsql security definer set search_path = public as $$
declare v public.suppliers;
begin
  if coalesce(trim(p_name), '') = '' then raise exception 'Supplier ka naam zaroori hai'; end if;
  select * into v from public.suppliers where client_id::text = p_client and lower(trim(name)) = lower(trim(p_name)) for update;
  if not found then
    insert into public.suppliers (client_id, name) select c.id, left(trim(p_name), 80) from public.clients c where c.id::text = p_client
    on conflict (client_id, lower(trim(name))) do nothing returning * into v;
    if v.id is null then select * into v from public.suppliers where client_id::text = p_client and lower(trim(name)) = lower(trim(p_name)) for update; end if;
  end if;
  return v;
end $$;

/* adds (or removes, with a minus amount) a supplier due in one currency — never below 0 */
create or replace function public.pk_supplier_due(p_supplier bigint, p_currency text, p_amount numeric) returns void
language sql security definer set search_path = public as $$
  update public.suppliers set
    due_inr = case when p_currency = 'INR' then greatest(0, round(coalesce(due_inr, 0) + p_amount, 2)) else due_inr end,
    due_cny = case when p_currency = 'CNY' then greatest(0, round(coalesce(due_cny, 0) + p_amount, 2)) else due_cny end
  where id = p_supplier;
$$;

/* next purchase number P-0001 (locks the shop row: one purchase at a time per shop) */
create or replace function public.pk_next_purchase(p_client text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  select coalesce(max(ref_seq), 0) + 1 into n from public.purchases where client_id::text = p_client;
  while exists (select 1 from public.purchases where client_id::text = p_client and ref_no = 'P-' || lpad(n::text, 4, '0')) loop n := n + 1; end loop;
  return jsonb_build_object('seq', n, 'ref_no', 'P-' || lpad(n::text, 4, '0'));
end $$;

/* Writes the lines of a purchase and returns {subtotal, gst, total}. Stock goes UP, kharid rate updated.
   p_lines: [{item_id, qty, rate, gst_percent?}] · rate in the bill currency. */
create or replace function public.pk_purchase_lines_apply(p_client text, p_purchase bigint, p_lines jsonb, p_currency text, p_fx numeric, p_gst boolean, p_cost boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_line jsonb; v_item record; v_qty numeric; v_rate numeric; v_pct numeric; v_tx numeric; v_tax numeric;
        v_sub numeric := 0; v_gst numeric := 0; v_wh text;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Purchase mein koi item nahi'; end if;
  if jsonb_array_length(p_lines) > 200 then raise exception 'Ek bill mein 200 se zyada item nahi'; end if;
  for v_line in select * from jsonb_array_elements(p_lines) loop
    select * into v_item from public.items where id::text = (v_line->>'item_id') and client_id::text = p_client for update;
    if not found then raise exception 'Item stock list mein nahi mila (%) — pehle item add kariye', coalesce(v_line->>'name', v_line->>'item_id'); end if;
    v_qty := nullif(v_line->>'qty', '')::numeric; v_rate := nullif(v_line->>'rate', '')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantity 0 se zyada honi chahiye (%)', v_item.name; end if;
    if v_rate is null or v_rate < 0 then raise exception 'Rate sahi nahi (%)', v_item.name; end if;
    v_pct := case when p_gst then coalesce(nullif(v_line->>'gst_percent', '')::numeric, v_item.gst_percent, 0) else 0 end;
    if v_pct < 0 or v_pct > 100 then raise exception 'GST sahi nahi (%)', v_item.name; end if;
    v_tx := round(v_qty * v_rate, 2); v_tax := round(v_tx * v_pct / 100, 2);
    select name into v_wh from public.warehouses where id = v_item.warehouse_id;
    insert into public.purchase_lines (purchase_id, client_id, item_ref, item_name, unit, warehouse_id, warehouse_name, qty, rate, gst_percent, gst_amount, total, cost_inr)
    values (p_purchase, v_item.client_id, v_item.id::text, v_item.name, v_item.unit, v_item.warehouse_id, v_wh, v_qty, v_rate, v_pct, v_tax, v_tx + v_tax, round(v_rate * p_fx, 4));
    update public.items set stock = coalesce(stock, 0) + v_qty,
           purchase_rate = case when p_cost and v_rate > 0 then round(v_rate * p_fx, 4) else purchase_rate end
     where id = v_item.id;
    v_sub := v_sub + v_tx; v_gst := v_gst + v_tax;
  end loop;
  return jsonb_build_object('subtotal', round(v_sub, 2), 'gst', round(v_gst, 2), 'total', round(v_sub + v_gst, 2));
end $$;

/* reads currency / fx / gst switch of a purchase request */
create or replace function public.pk_purchase_opts(p_client text, p_data jsonb, out o_currency text, out o_fx numeric, out o_gst boolean)
language plpgsql stable security definer set search_path = public as $$
declare v_gst_on boolean;
begin
  o_currency := upper(coalesce(nullif(trim(p_data->>'currency'), ''), 'INR'));
  if o_currency not in ('INR', 'CNY') then raise exception 'Currency sirf ₹ (INR) ya ¥ (CNY)'; end if;
  o_fx := case when o_currency = 'INR' then 1 else nullif(p_data->>'fx_rate', '')::numeric end;
  if o_fx is null or o_fx <= 0 or o_fx > 1000 then raise exception '¥ ka rate likhiye (1 ¥ = ₹ kitna, jaise 12.10)'; end if;
  select coalesce(gst_enabled, false) into v_gst_on from public.clients where id::text = p_client;
  o_gst := v_gst_on and o_currency = 'INR' and coalesce((p_data->>'gst')::boolean, true);
end $$;

/* Create a purchase bill.
   p_data = {"supplier_name":"Guangzhou Trading","supplier_bill_no":"GZ-88","purchase_date":"2027-01-01",
             "currency":"CNY","fx_rate":12.1,"gst":true,"update_cost":true,"paid":500,"pay_mode":"bank",
             "note":"…","message":"…","lines":[{"item_id":"12","qty":500,"rate":3.5}]}   paid / rates in the bill currency */
create or replace function public.pk_create_purchase(p_client text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_client record; v_sup public.suppliers; v_o record; v_next jsonb; v_id bigint; v_t jsonb; v_total numeric; v_paid numeric; v_status text; v_date date;
begin
  if not public.pk_can_act(p_client) then raise exception 'Not allowed for this shop' using errcode = '42501'; end if;
  select * into v_client from public.clients where id::text = p_client for update;
  if not found then raise exception 'Shop not found'; end if;
  perform set_config('TimeZone', 'Asia/Kolkata', true);
  select * into v_o from public.pk_purchase_opts(p_client, p_data);
  v_date := coalesce(nullif(trim(p_data->>'purchase_date'), '')::date, (now() at time zone 'Asia/Kolkata')::date);
  v_sup := public.pk_supplier_for(p_client, p_data->>'supplier_name');
  v_next := public.pk_next_purchase(p_client);
  insert into public.purchases (client_id, ref_no, ref_seq, supplier_id, supplier_name, supplier_bill_no, purchase_date, currency, fx_rate, note, message)
  values (v_client.id, v_next->>'ref_no', (v_next->>'seq')::int, v_sup.id, v_sup.name, left(nullif(trim(p_data->>'supplier_bill_no'), ''), 40), v_date,
          v_o.o_currency, v_o.o_fx, left(nullif(trim(p_data->>'note'), ''), 300), left(nullif(trim(p_data->>'message'), ''), 500))
  returning id into v_id;
  v_t := public.pk_purchase_lines_apply(p_client, v_id, p_data->'lines', v_o.o_currency, v_o.o_fx, v_o.o_gst, coalesce((p_data->>'update_cost')::boolean, true));
  v_total := (v_t->>'total')::numeric;
  v_paid := coalesce(nullif(p_data->>'paid', '')::numeric, 0);
  if v_paid < 0 then raise exception 'Diya hua amount sahi nahi'; end if;
  if v_paid > v_total + 0.01 then raise exception 'Diya hua amount bill (%) se zyada hai', v_total; end if;
  v_paid := least(v_paid, v_total);
  v_status := case when v_paid >= v_total - 0.01 then 'paid' when v_paid > 0 then 'partial' else 'unpaid' end;
  update public.purchases set subtotal = (v_t->>'subtotal')::numeric, gst_amount = (v_t->>'gst')::numeric, total = v_total,
         total_inr = round(v_total * v_o.o_fx, 2), paid = v_paid, payment_status = v_status where id = v_id;
  perform public.pk_supplier_due(v_sup.id, v_o.o_currency, v_total - v_paid);
  if v_paid > 0 then
    insert into public.supplier_payments (client_id, supplier_id, supplier_name, purchase_id, amount, currency, mode, note)
    values (v_client.id, v_sup.id, v_sup.name, v_id, v_paid, v_o.o_currency, coalesce(nullif(p_data->>'pay_mode', ''), 'cash'), 'Paid with the purchase bill');
  end if;
  return jsonb_build_object('id', v_id, 'ref_no', v_next->>'ref_no', 'total', v_total, 'total_inr', round(v_total * v_o.o_fx, 2), 'currency', v_o.o_currency,
    'fx_rate', v_o.o_fx, 'paid', v_paid, 'due', round(v_total - v_paid, 2), 'status', v_status, 'supplier_id', v_sup.id, 'supplier_name', v_sup.name);
end $$;

/* takes a purchase's lines back out of stock; a line whose maal is already sold stops it */
create or replace function public.pk_purchase_lines_undo(p_client text, p_purchase bigint) returns void
language plpgsql security definer set search_path = public as $$
declare r record; v_item text;
begin
  for r in select * from public.purchase_lines where purchase_id = p_purchase loop
    v_item := public.pk_item_for_line(p_client, r.item_ref, r.item_name, r.warehouse_id::text);
    if v_item is not null then update public.items set stock = coalesce(stock, 0) - r.qty where id::text = v_item; end if;
  end loop;
  delete from public.purchase_lines where purchase_id = p_purchase;
end $$;

/* no stock below 0 after an edit / delete of a purchase */
create or replace function public.pk_purchase_stock_check(p_client text, p_refs text[]) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select name, stock, unit into r from public.items where client_id::text = p_client and id::text = any(p_refs) and coalesce(stock, 0) < 0 limit 1;
  if found then
    raise exception 'Is kharid ka maal bik chuka hai: % ka stock % % ho jayega — pehle stock / sale theek kariye', r.name, r.stock, coalesce(r.unit, '') using errcode = 'P0001';
  end if;
end $$;

/* Edit a purchase: supplier, numbers, date, currency / rate, every line. Paid money stays (total can't go below it). */
create or replace function public.pk_edit_purchase(p_client text, p_id bigint, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_p record; v_sup public.suppliers; v_o record; v_t jsonb; v_total numeric; v_status text; v_editor text; v_refs text[];
begin
  if not public.pk_bill_perm(p_client, 'edit') then raise exception 'Aapko bill edit karne ki permission nahi hai (Access → permissions)' using errcode = '42501'; end if;
  perform 1 from public.clients where id::text = p_client for update;
  select * into v_p from public.purchases where id = p_id and client_id::text = p_client for update;
  if not found then raise exception 'Purchase bill nahi mila'; end if;
  perform set_config('TimeZone', 'Asia/Kolkata', true);
  select * into v_o from public.pk_purchase_opts(p_client, p_data);
  if v_o.o_currency <> v_p.currency and v_p.paid > 0 then raise exception 'Is bill par payment ho chuka hai — currency nahi badal sakte'; end if;
  select array_agg(item_ref) into v_refs from public.purchase_lines where purchase_id = p_id;
  -- old due off the old supplier
  if v_p.supplier_id is not null then perform public.pk_supplier_due(v_p.supplier_id, v_p.currency, -(v_p.total - v_p.paid)); end if;
  perform public.pk_purchase_lines_undo(p_client, p_id);
  v_t := public.pk_purchase_lines_apply(p_client, p_id, p_data->'lines', v_o.o_currency, v_o.o_fx, v_o.o_gst, coalesce((p_data->>'update_cost')::boolean, true));
  v_refs := coalesce(v_refs, '{}') || coalesce((select array_agg(item_ref) from public.purchase_lines where purchase_id = p_id), '{}');
  perform public.pk_purchase_stock_check(p_client, v_refs);
  v_total := (v_t->>'total')::numeric;
  if v_total + 0.01 < v_p.paid then raise exception 'Naya total (%) diye hue paise (%) se kam nahi ho sakta', v_total, v_p.paid; end if;
  v_sup := public.pk_supplier_for(p_client, coalesce(nullif(trim(p_data->>'supplier_name'), ''), v_p.supplier_name));
  v_status := case when v_p.paid >= v_total - 0.01 then 'paid' when v_p.paid > 0 then 'partial' else 'unpaid' end;
  select coalesce(nullif(trim(display_name), ''), login_id) || case role when 'staff' then ' (staff)' when 'admin' then ' (admin)' else ' (owner)' end
    into v_editor from public.profiles where user_id = auth.uid();
  update public.purchases set supplier_id = v_sup.id, supplier_name = v_sup.name,
         supplier_bill_no = case when p_data ? 'supplier_bill_no' then left(nullif(trim(p_data->>'supplier_bill_no'), ''), 40) else supplier_bill_no end,
         purchase_date = coalesce(nullif(trim(p_data->>'purchase_date'), '')::date, purchase_date),
         note = case when p_data ? 'note' then left(nullif(trim(p_data->>'note'), ''), 300) else note end,
         currency = v_o.o_currency, fx_rate = v_o.o_fx, subtotal = (v_t->>'subtotal')::numeric, gst_amount = (v_t->>'gst')::numeric,
         total = v_total, total_inr = round(v_total * v_o.o_fx, 2), payment_status = v_status, edited_at = now(), edited_by_name = v_editor
   where id = p_id;
  perform public.pk_supplier_due(v_sup.id, v_o.o_currency, v_total - v_p.paid);
  if v_sup.id is distinct from v_p.supplier_id then
    update public.supplier_payments set supplier_id = v_sup.id, supplier_name = v_sup.name where purchase_id = p_id;
  end if;
  return jsonb_build_object('id', p_id, 'ref_no', v_p.ref_no, 'total', v_total, 'total_inr', round(v_total * v_o.o_fx, 2), 'currency', v_o.o_currency,
    'paid', v_p.paid, 'due', round(v_total - v_p.paid, 2), 'status', v_status, 'supplier_name', v_sup.name);
end $$;

/* Delete a purchase: stock back out, its unpaid part off the supplier, its payments removed. */
create or replace function public.pk_delete_purchase(p_client text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_p record; v_refs text[];
begin
  if not public.pk_bill_perm(p_client, 'delete') then raise exception 'Aapko bill delete karne ki permission nahi hai (Access → permissions)' using errcode = '42501'; end if;
  select * into v_p from public.purchases where id = p_id and client_id::text = p_client for update;
  if not found then raise exception 'Purchase bill nahi mila'; end if;
  select array_agg(item_ref) into v_refs from public.purchase_lines where purchase_id = p_id;
  perform public.pk_purchase_lines_undo(p_client, p_id);
  perform public.pk_purchase_stock_check(p_client, coalesce(v_refs, '{}'));
  if v_p.supplier_id is not null then perform public.pk_supplier_due(v_p.supplier_id, v_p.currency, -(v_p.total - v_p.paid)); end if;
  delete from public.supplier_payments where purchase_id = p_id;
  delete from public.purchases where id = p_id;
  return jsonb_build_object('deleted', true, 'ref_no', v_p.ref_no, 'total', v_p.total, 'currency', v_p.currency);
end $$;

/* Money paid to a supplier. With p_purchase: against that bill. Without: oldest unpaid bills of that
   currency first, the rest off the supplier's opening due. Never more than what is owed. */
create or replace function public.pk_pay_supplier(p_client text, p_supplier text, p_amount numeric, p_currency text default 'INR',
                                                  p_mode text default 'cash', p_note text default null, p_purchase bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_sup public.suppliers; v_cur text := upper(coalesce(nullif(trim(p_currency), ''), 'INR')); v_left numeric; v_due numeric; v_bill_due numeric;
        r record; v_take numeric; v_done numeric := 0; v_after record;
begin
  if not public.pk_can_act(p_client) then raise exception 'Not allowed for this shop' using errcode = '42501'; end if;
  if v_cur not in ('INR', 'CNY') then raise exception 'Currency sirf ₹ ya ¥'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Amount 0 se zyada daaliye'; end if;
  if p_purchase is not null then
    select * into r from public.purchases where id = p_purchase and client_id::text = p_client for update;
    if not found then raise exception 'Purchase bill nahi mila'; end if;
    v_cur := r.currency;
    select * into v_sup from public.suppliers where id = r.supplier_id for update;
    if v_sup.id is null then v_sup := public.pk_supplier_for(p_client, r.supplier_name); end if;
    if p_amount > r.total - r.paid + 0.01 then raise exception 'Is bill ka baaki sirf % %', case when v_cur = 'CNY' then '¥' else '₹' end, round(r.total - r.paid, 2); end if;
    v_take := least(p_amount, r.total - r.paid);
    update public.purchases set paid = round(paid + v_take, 2),
           payment_status = case when paid + v_take >= total - 0.01 then 'paid' else 'partial' end where id = r.id;
    insert into public.supplier_payments (client_id, supplier_id, supplier_name, purchase_id, amount, currency, mode, note)
    values (r.client_id, v_sup.id, v_sup.name, r.id, v_take, v_cur, coalesce(p_mode, 'cash'), left(p_note, 300));
    perform public.pk_supplier_due(v_sup.id, v_cur, -v_take);
    select due_inr, due_cny into v_after from public.suppliers where id = v_sup.id;
    return jsonb_build_object('paid', v_take, 'currency', v_cur, 'supplier_name', v_sup.name, 'due_inr', v_after.due_inr, 'due_cny', v_after.due_cny);
  end if;
  select * into v_sup from public.suppliers where client_id::text = p_client and lower(trim(name)) = lower(trim(p_supplier)) for update;
  if not found then raise exception 'Supplier nahi mila: %', p_supplier; end if;
  v_due := case when v_cur = 'CNY' then v_sup.due_cny else v_sup.due_inr end;
  if p_amount > coalesce(v_due, 0) + 0.01 then raise exception '% ko sirf % % dena baaki hai', v_sup.name, case when v_cur = 'CNY' then '¥' else '₹' end, round(coalesce(v_due, 0), 2); end if;
  v_left := least(p_amount, v_due);
  for r in select * from public.purchases where supplier_id = v_sup.id and currency = v_cur and payment_status <> 'paid'
           order by purchase_date, id for update loop
    exit when v_left <= 0.004;
    v_bill_due := r.total - r.paid; continue when v_bill_due <= 0;
    v_take := least(v_left, v_bill_due);
    update public.purchases set paid = round(paid + v_take, 2),
           payment_status = case when paid + v_take >= total - 0.01 then 'paid' else 'partial' end where id = r.id;
    insert into public.supplier_payments (client_id, supplier_id, supplier_name, purchase_id, amount, currency, mode, note)
    values (v_sup.client_id, v_sup.id, v_sup.name, r.id, v_take, v_cur, coalesce(p_mode, 'cash'), left(p_note, 300));
    v_left := v_left - v_take; v_done := v_done + v_take;
  end loop;
  if v_left > 0.004 then   -- opening / old due without a bill
    insert into public.supplier_payments (client_id, supplier_id, supplier_name, purchase_id, amount, currency, mode, note)
    values (v_sup.client_id, v_sup.id, v_sup.name, null, round(v_left, 2), v_cur, coalesce(p_mode, 'cash'), left(coalesce(p_note, 'Purana baaki'), 300));
  end if;
  perform public.pk_supplier_due(v_sup.id, v_cur, -least(p_amount, v_due));
  select due_inr, due_cny into v_after from public.suppliers where id = v_sup.id;
  return jsonb_build_object('paid', least(p_amount, v_due), 'currency', v_cur, 'against_bills', round(v_done, 2), 'supplier_name', v_sup.name, 'due_inr', v_after.due_inr, 'due_cny', v_after.due_cny);
end $$;

/* Sale bill in ¥ (or ₹ — then it is exactly pk_create_sale). Lines: [{item_id, qty, rate}] with rate in ¥.
   ₹ values = ¥ × p_fx; no GST on a ¥ bill; udhaar / payments are kept in ₹. */
create or replace function public.pk_create_sale_fx(p_client text, p_party_name text, p_lines jsonb, p_payment text default 'pending', p_message text default null,
                                                    p_currency text default 'INR', p_fx numeric default 1)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_client record; v_party record; v_item record; v_line jsonb; v_next jsonb; v_cur text := upper(coalesce(nullif(trim(p_currency), ''), 'INR'));
  v_inv text; v_seq int; v_status text; v_qty numeric; v_rate numeric; v_fc numeric; v_total numeric := 0; v_total_fc numeric := 0;
begin
  if v_cur = 'INR' then return public.pk_create_sale(p_client, p_party_name, p_lines, p_payment, p_message); end if;
  if v_cur <> 'CNY' then raise exception 'Currency sirf ₹ ya ¥'; end if;
  if p_fx is null or p_fx <= 0 or p_fx > 1000 then raise exception '¥ ka rate likhiye (1 ¥ = ₹ kitna)'; end if;
  if not public.pk_can_act(p_client) then raise exception 'Not allowed for this shop' using errcode = '42501'; end if;
  select * into v_client from public.clients where id::text = p_client for update;
  if not found then raise exception 'Shop not found'; end if;
  if coalesce(trim(p_party_name), '') = '' then raise exception 'Party ka naam zaroori hai'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Bill mein koi item nahi'; end if;
  v_status := case when p_payment in ('udhaar', 'pending', 'paid') then p_payment else 'pending' end;
  perform set_config('TimeZone', 'Asia/Kolkata', true);
  v_next := public.pk_next_invoice(p_client);
  v_seq := (v_next->>'seq')::int; v_inv := v_next->>'invoice_no';
  for v_line in select * from jsonb_array_elements(p_lines) loop
    select * into v_item from public.items where id::text = (v_line->>'item_id') and client_id::text = p_client for update;
    if not found then raise exception 'Item stock mein nahi mila (%)', v_line->>'item_id'; end if;
    v_qty := nullif(v_line->>'qty', '')::numeric; v_rate := nullif(v_line->>'rate', '')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantity 0 se zyada honi chahiye (%)', v_item.name; end if;
    if v_rate is null or v_rate < 0 then raise exception 'Rate sahi nahi (%)', v_item.name; end if;
    if coalesce(v_item.stock, 0) < v_qty then raise exception 'Stock kam hai: % — sirf % % bacha hai', v_item.name, coalesce(v_item.stock, 0), coalesce(v_item.unit, ''); end if;
    update public.items set stock = coalesce(stock, 0) - v_qty where id = v_item.id;
    v_fc := round(v_qty * round(v_rate, 4), 2);
    insert into public.bills (client_id, invoice_no, invoice_seq, warehouse_id, party_name, item_name, item_ref, qty, rate, gst_amount, total_amount, whatsapp_message, sale_date, payment_status, paid_amount,
                              currency, fx_rate, rate_fc)
    values (v_client.id, v_inv, v_seq, v_item.warehouse_id, trim(p_party_name), v_item.name, v_item.id::text, v_qty, round(v_rate, 4) * p_fx, 0, round(v_fc * p_fx, 2), p_message, now(), v_status, 0,
            'CNY', p_fx, round(v_rate, 4));
    v_total := v_total + round(v_fc * p_fx, 2); v_total_fc := v_total_fc + v_fc;
  end loop;
  select * into v_party from public.parties where client_id::text = p_client and lower(trim(name)) = lower(trim(p_party_name)) limit 1;
  if not found then insert into public.parties (client_id, name, udhaar_balance) values (v_client.id, trim(p_party_name), 0) returning * into v_party; end if;
  if v_status = 'udhaar' then
    update public.parties set udhaar_balance = coalesce(udhaar_balance, 0) + v_total where id = v_party.id;
  elsif v_status = 'paid' then
    update public.bills set paid_amount = v_total where client_id::text = p_client and invoice_no = v_inv;
    insert into public.payments (client_id, party_id, party_name, invoice_no, amount, mode, note) values (v_client.id, v_party.id::text, v_party.name, v_inv, v_total, 'cash', 'Paid at sale');
  end if;
  return jsonb_build_object('invoice_no', v_inv, 'invoice_seq', v_seq, 'total', v_total, 'total_fc', round(v_total_fc, 2), 'currency', 'CNY', 'fx_rate', p_fx,
    'status', v_status, 'party_id', v_party.id::text, 'party_name', v_party.name);
end $$;

-- ---------- 6. Who may call what ----------
revoke all on function public.pk_bills_fx(), public.pk_supplier_for(text, text), public.pk_supplier_due(bigint, text, numeric), public.pk_next_purchase(text),
  public.pk_purchase_lines_apply(text, bigint, jsonb, text, numeric, boolean, boolean), public.pk_purchase_opts(text, jsonb),
  public.pk_purchase_lines_undo(text, bigint), public.pk_purchase_stock_check(text, text[]) from public, anon, authenticated;
revoke all on function public.pk_create_purchase(text, jsonb), public.pk_edit_purchase(text, bigint, jsonb), public.pk_delete_purchase(text, bigint),
  public.pk_pay_supplier(text, text, numeric, text, text, text, bigint),
  public.pk_create_sale_fx(text, text, jsonb, text, text, text, numeric) from public, anon;
grant execute on function public.pk_create_purchase(text, jsonb), public.pk_edit_purchase(text, bigint, jsonb), public.pk_delete_purchase(text, bigint),
  public.pk_pay_supplier(text, text, numeric, text, text, text, bigint),
  public.pk_create_sale_fx(text, text, jsonb, text, text, text, numeric) to authenticated, service_role;

notify pgrst, 'reload schema';   -- PostgREST sees the new tables / functions at once

select 'v27 ok' as status,
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('suppliers', 'purchases', 'purchase_lines', 'supplier_payments')) as new_tables,
  (select count(*) from public.bills where currency <> 'INR') as cny_bills;
