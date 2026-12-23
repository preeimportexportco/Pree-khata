-- =====================================================================
-- Pree Khata v4 — Supabase setup (run in Supabase → SQL Editor)
-- Safe to re-run on a fresh OR existing project. Inserts NO demo data
-- (only the single app_settings row that stores your brand name/logo). It:
--   1. adds GST / address / E-Way columns
--   2. creates profiles (logins + roles: admin / client = shop owner / staff),
--      app_settings (your brand logo),
--      client_ewb_credentials (server-only secrets)
--   3. REMOVES every existing policy on these tables and locks them down:
--      admins see everything, a client login sees only its own client's data,
--      anonymous visitors see nothing.
-- =====================================================================

-- ---------- 1. New columns ----------
alter table public.clients
  add column if not exists gstin      text,
  add column if not exists address    text,
  add column if not exists place      text,
  add column if not exists pincode    text,
  add column if not exists state_code int;

alter table public.parties
  add column if not exists gstin      text,
  add column if not exists address    text,
  add column if not exists place      text,
  add column if not exists pincode    text,
  add column if not exists state_code int;

alter table public.items
  add column if not exists hsn_code text,
  add column if not exists uqc      text;          -- GST unit code (BAG, KGS, PCS…); optional

alter table public.bills
  add column if not exists invoice_no      text,   -- groups the rows of one WhatsApp bill
  add column if not exists transporter_id  text,
  add column if not exists eway_date       text,
  add column if not exists eway_valid_upto text,
  add column if not exists eway_status     text,   -- ACTIVE / CANCELLED
  add column if not exists eway_mode       text,   -- production / sandbox / simulator
  add column if not exists eway_generated_by text,
  add column if not exists created_by_user_id uuid, -- who made the bill (set by trigger below)
  add column if not exists created_by_name    text,
  add column if not exists warehouse_name     text, -- snapshot, kept even if the warehouse is deleted later
  add column if not exists item_ref           text, -- items.id of the sold item (for exact stock restore)
  add column if not exists payment_status     text, -- pending / udhaar / partial / paid  (same on every row of an invoice)
  add column if not exists paid_amount        numeric not null default 0, -- invoice-level amount received
  add column if not exists edited_at          timestamptz,
  add column if not exists edited_by_name     text;

create index if not exists bills_client_date_idx on public.bills (client_id, sale_date);
create index if not exists bills_invoice_idx     on public.bills (client_id, invoice_no);

-- ---------- 2. New tables (client_id type copied from clients.id) ----------
do $$
declare t text;
begin
  select format_type(a.atttypid, a.atttypmod) into t
  from pg_attribute a where a.attrelid = 'public.clients'::regclass and a.attname = 'id';

  execute format($f$
    create table if not exists public.profiles (
      user_id    uuid primary key references auth.users(id) on delete cascade,
      role       text not null,
      client_id  %s references public.clients(id) on delete cascade,
      login_id   text not null unique,
      created_at timestamptz not null default now()
    )$f$, t);

  execute format($f$
    create table if not exists public.payments (
      id                 uuid primary key default gen_random_uuid(),
      client_id          %s not null references public.clients(id) on delete cascade,
      party_id           text,
      party_name         text not null,
      invoice_no         text,             -- set when collected against a bill
      amount             numeric not null check (amount > 0),
      mode               text,             -- cash / upi / bank / other
      note               text,
      created_at         timestamptz not null default now(),
      created_by_user_id uuid,
      created_by_name    text
    )$f$, t);

  execute format($f$
    create table if not exists public.client_ewb_credentials (
      client_id     %s primary key references public.clients(id) on delete cascade,
      ewb_gstin     text,
      ewb_username  text,
      ewb_password  text,
      auth_token    text,
      sek           text,
      token_expires timestamptz,
      updated_at    timestamptz not null default now()
    )$f$, t);
end $$;

alter table public.payments alter column party_id type text using party_id::text;
create table if not exists public.ewb_config (       -- E-Way Bill provider settings (server only; secrets never sent to browsers)
  id         int primary key default 1 check (id = 1),
  settings   jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into public.ewb_config (id) values (1) on conflict (id) do nothing;
create index if not exists payments_client_idx  on public.payments (client_id, created_at);
create index if not exists payments_invoice_idx on public.payments (client_id, invoice_no);

-- v3: 3-tier roles + display names (safe on existing tables)
alter table public.profiles add column if not exists display_name text;
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles drop constraint if exists profiles_check;
alter table public.profiles drop constraint if exists profiles_client_required;
alter table public.profiles add constraint profiles_role_check check (role in ('admin','client','staff'));
alter table public.profiles add constraint profiles_client_required check (role = 'admin' or client_id is not null);
create index if not exists profiles_client_idx on public.profiles (client_id);

create table if not exists public.app_settings (
  id         int primary key default 1 check (id = 1),
  brand_name text not null default 'Pree Khata',
  logo_url   text,
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (1) on conflict (id) do nothing;
alter table public.app_settings add column if not exists appearance jsonb not null default '{}'::jsonb;  -- theme, colours, font, custom CSS

-- ---------- 3. Role helpers ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where user_id = auth.uid() and role = 'admin');
$$;

-- client_id of the logged-in shop owner OR staff (as text). NULL if admin, unknown, or plan Suspended.
create or replace function public.my_client_id() returns text
language sql stable security definer set search_path = public as $$
  select p.client_id::text
  from public.profiles p join public.clients c on c.id = p.client_id
  where p.user_id = auth.uid() and p.role in ('client','staff')
    and coalesce(c.plan_status, '') <> 'Suspended';
$$;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where user_id = auth.uid();
$$;
revoke all on function public.my_role() from anon;

-- Bill audit trail: the database itself stamps WHO created every bill
-- (cannot be faked from the browser — overwrites whatever was sent).
create or replace function public.set_bill_creator() returns trigger
language plpgsql security definer set search_path = public as $$
declare p record;
begin
  if auth.uid() is not null then
    select role, login_id, display_name into p from public.profiles where user_id = auth.uid();
    new.created_by_user_id := auth.uid();
    if found then
      new.created_by_name := coalesce(nullif(trim(p.display_name), ''), p.login_id)
        || case p.role when 'staff' then ' (staff)' when 'admin' then ' (admin)' else ' (owner)' end;
    end if;
  end if;
  return new;
end $$;
-- payments get the same "who did it" stamp
drop trigger if exists payments_set_creator on public.payments;
create trigger payments_set_creator before insert on public.payments
  for each row execute function public.set_bill_creator();

-- bills remember the warehouse name (so history survives a warehouse delete)
create or replace function public.set_bill_warehouse_name() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.warehouse_id is not null and new.warehouse_name is null then
    select name into new.warehouse_name from public.warehouses where id = new.warehouse_id;
  end if;
  return new;
end $$;
drop trigger if exists bills_set_warehouse_name on public.bills;
create trigger bills_set_warehouse_name before insert on public.bills
  for each row execute function public.set_bill_warehouse_name();
update public.bills b set warehouse_name = w.name from public.warehouses w where b.warehouse_id = w.id and b.warehouse_name is null;

-- deleting a warehouse must not break old bills: bills.warehouse_id → ON DELETE SET NULL
do $$
declare r record; col text;
begin
  for r in select c.conname, c.conrelid::regclass::text as tbl from pg_constraint c
           where c.contype = 'f' and c.confrelid = 'public.warehouses'::regclass and c.conrelid = 'public.bills'::regclass
  loop
    select a.attname into col from pg_attribute a join pg_constraint c2 on c2.conname = r.conname and a.attrelid = c2.conrelid and a.attnum = c2.conkey[1];
    execute format('alter table public.bills drop constraint %I', r.conname);
    execute format('alter table public.bills add constraint %I foreign key (%I) references public.warehouses(id) on delete set null', r.conname, col);
  end loop;
end $$;

drop trigger if exists bills_set_creator on public.bills;
create trigger bills_set_creator before insert on public.bills
  for each row execute function public.set_bill_creator();

revoke all on function public.is_admin()     from anon;
revoke all on function public.my_client_id() from anon;

-- ---------- 4. Drop ALL old policies on these tables ----------
do $$
declare r record;
begin
  for r in select schemaname, tablename, policyname from pg_policies
           where schemaname = 'public'
             and tablename in ('clients','warehouses','items','parties','bills','payments','profiles','app_settings','client_ewb_credentials','ewb_config')
  loop
    execute format('drop policy if exists %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

alter table public.clients                enable row level security;
alter table public.warehouses             enable row level security;
alter table public.items                  enable row level security;
alter table public.parties                enable row level security;
alter table public.bills                  enable row level security;
alter table public.profiles               enable row level security;
alter table public.payments               enable row level security;
alter table public.app_settings           enable row level security;
alter table public.client_ewb_credentials enable row level security;  -- no policies = server only
alter table public.ewb_config             enable row level security;  -- no policies = server only

-- Anonymous visitors: nothing except the brand logo on the login page
revoke all on public.clients, public.warehouses, public.items, public.parties, public.bills, public.payments,
              public.profiles, public.client_ewb_credentials from anon;
revoke all on public.client_ewb_credentials, public.ewb_config from authenticated;
revoke all on public.ewb_config from anon;
grant select on public.app_settings to anon, authenticated;

-- ---------- 5. Policies ----------
-- clients: admin full; client reads only its own row (cannot change plan / GST / logo)
create policy clients_admin_all on public.clients for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy clients_self_read on public.clients for select to authenticated
  using (id::text = public.my_client_id());

-- warehouses / items / parties: admin full; client read + add + edit own rows (no delete)
create policy warehouses_admin_all on public.warehouses for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy warehouses_own_read  on public.warehouses for select to authenticated using (client_id::text = public.my_client_id());
create policy warehouses_own_ins   on public.warehouses for insert to authenticated with check (client_id::text = public.my_client_id());
create policy warehouses_own_upd   on public.warehouses for update to authenticated using (client_id::text = public.my_client_id()) with check (client_id::text = public.my_client_id());
create policy warehouses_owner_del on public.warehouses for delete to authenticated using (client_id::text = public.my_client_id() and public.my_role() = 'client');

create policy items_admin_all on public.items for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy items_own_read  on public.items for select to authenticated using (client_id::text = public.my_client_id());
create policy items_own_ins   on public.items for insert to authenticated with check (client_id::text = public.my_client_id());
create policy items_own_upd   on public.items for update to authenticated using (client_id::text = public.my_client_id()) with check (client_id::text = public.my_client_id());
create policy items_owner_del on public.items for delete to authenticated using (client_id::text = public.my_client_id() and public.my_role() = 'client');

create policy parties_admin_all on public.parties for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy parties_own_read  on public.parties for select to authenticated using (client_id::text = public.my_client_id());
create policy parties_own_ins   on public.parties for insert to authenticated with check (client_id::text = public.my_client_id());
create policy parties_own_upd   on public.parties for update to authenticated using (client_id::text = public.my_client_id()) with check (client_id::text = public.my_client_id());
create policy parties_owner_del on public.parties for delete to authenticated using (client_id::text = public.my_client_id() and public.my_role() = 'client');

-- payments (Collect / Jama): admin full; owner + staff read and add their shop's; nobody but admin edits/deletes
create policy payments_admin_all on public.payments for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy payments_own_read  on public.payments for select to authenticated using (client_id::text = public.my_client_id());
create policy payments_own_ins   on public.payments for insert to authenticated with check (client_id::text = public.my_client_id());

-- bills: client can read + create own bills; only admin (or the server) can edit,
-- so E-Way Bill numbers can't be typed in by hand
create policy bills_admin_all on public.bills for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy bills_own_read  on public.bills for select to authenticated using (client_id::text = public.my_client_id());
create policy bills_own_ins   on public.bills for insert to authenticated with check (client_id::text = public.my_client_id());

-- profiles: each user sees own row; admin sees all; writes only via the server (api/admin.js)
create policy profiles_read on public.profiles for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- app_settings: everyone can read (login page logo); only admin can change
create policy app_settings_read  on public.app_settings for select to anon, authenticated using (true);
create policy app_settings_admin on public.app_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());


-- ---------- 5b. Business functions (atomic: stock + bill + udhaar + payment in ONE transaction) ----------
-- Called from the app with supabase.rpc(...). SECURITY DEFINER + explicit permission checks.
create or replace function public.pk_can_act(p_client text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (public.my_client_id() is not null and public.my_client_id() = p_client);
$$;
create or replace function public.pk_can_manage(p_client text) returns boolean   -- owner or admin (not staff)
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (public.my_client_id() = p_client and public.my_role() = 'client');
$$;

-- finds the stock row for a bill line (exact item_ref first, else by name in the same warehouse)
create or replace function public.pk_item_for_line(p_client text, p_item_ref text, p_name text, p_wh text) returns text
language sql stable security definer set search_path = public as $$
  select id::text from public.items
  where client_id::text = p_client
    and ((p_item_ref is not null and id::text = p_item_ref) or (p_item_ref is null and lower(name) = lower(p_name)))
  order by (coalesce(warehouse_id::text,'') = coalesce(p_wh,'')) desc
  limit 1;
$$;

-- status for old bills made before v4
create or replace function public.pk_status_of(p_status text, p_msg text) returns text
language sql immutable as $$
  select coalesce(p_status, case when p_msg ~* '(cash|nakad|nagad|upi|paid)' then 'paid' else 'udhaar' end);
$$;

/* Create a sale.  p_lines = [{"item_id":"…","qty":10,"rate":380}, …]
   p_payment: 'udhaar' (credit, added to party ledger now) | 'pending' (ask "X ne ___ diye") | 'paid' */
create or replace function public.pk_create_sale(p_client text, p_party_name text, p_lines jsonb, p_payment text default 'pending', p_message text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_client record; v_party record; v_item record; v_line jsonb;
  v_inv text; v_ini text; v_status text; v_qty numeric; v_rate numeric; v_taxable numeric; v_tax numeric; v_total numeric := 0;
begin
  if not public.pk_can_act(p_client) then raise exception 'Not allowed for this shop' using errcode = '42501'; end if;
  select * into v_client from public.clients where id::text = p_client;
  if not found then raise exception 'Shop not found'; end if;
  if coalesce(trim(p_party_name), '') = '' then raise exception 'Party ka naam zaroori hai'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Bill mein koi item nahi'; end if;
  v_status := case when p_payment in ('udhaar','pending','paid') then p_payment else 'pending' end;
  perform set_config('TimeZone', 'Asia/Kolkata', true);

  select upper(rpad(left(coalesce(string_agg(left(w, 1), ''), 'PK'), 2), 2, 'K')) into v_ini
  from regexp_split_to_table(regexp_replace(coalesce(v_client.business_name, ''), '[^A-Za-z ]', '', 'g'), '\s+') w where w <> '';
  loop
    v_inv := v_ini || to_char(now(), 'YYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 4));
    exit when not exists (select 1 from public.bills where client_id::text = p_client and invoice_no = v_inv);
  end loop;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    select * into v_item from public.items where id::text = (v_line->>'item_id') and client_id::text = p_client for update;
    if not found then raise exception 'Item stock mein nahi mila (%)', v_line->>'item_id'; end if;
    v_qty := nullif(v_line->>'qty', '')::numeric; v_rate := nullif(v_line->>'rate', '')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantity 0 se zyada honi chahiye (%)', v_item.name; end if;
    if v_rate is null or v_rate < 0 then raise exception 'Rate sahi nahi (%)', v_item.name; end if;
    if coalesce(v_item.stock, 0) < v_qty then raise exception 'Stock kam hai: % — sirf % % bacha hai', v_item.name, coalesce(v_item.stock, 0), coalesce(v_item.unit, ''); end if;
    update public.items set stock = coalesce(stock, 0) - v_qty where id = v_item.id;
    v_taxable := round(v_qty * v_rate, 2);
    v_tax := case when coalesce(v_client.gst_enabled, false) then round(v_taxable * coalesce(v_item.gst_percent, 0) / 100, 2) else 0 end;
    insert into public.bills (client_id, invoice_no, warehouse_id, party_name, item_name, item_ref, qty, rate, gst_amount, total_amount, whatsapp_message, sale_date, payment_status, paid_amount)
    values (v_client.id, v_inv, v_item.warehouse_id, trim(p_party_name), v_item.name, v_item.id::text, v_qty, v_rate, v_tax, v_taxable + v_tax, p_message, now(), v_status, 0);
    v_total := v_total + v_taxable + v_tax;
  end loop;

  select * into v_party from public.parties where client_id::text = p_client and lower(trim(name)) = lower(trim(p_party_name)) limit 1;
  if not found then
    insert into public.parties (client_id, name, udhaar_balance) values (v_client.id, trim(p_party_name), 0) returning * into v_party;
  end if;
  if v_status = 'udhaar' then
    update public.parties set udhaar_balance = coalesce(udhaar_balance, 0) + v_total where id = v_party.id;
  elsif v_status = 'paid' then
    update public.bills set paid_amount = v_total where client_id::text = p_client and invoice_no = v_inv;
    insert into public.payments (client_id, party_id, party_name, invoice_no, amount, mode, note) values (v_client.id, v_party.id::text, v_party.name, v_inv, v_total, 'cash', 'Paid at sale');
  end if;
  return jsonb_build_object('invoice_no', v_inv, 'total', v_total, 'status', v_status, 'party_id', v_party.id::text, 'party_name', v_party.name);
end $$;

/* Record money received.
   With p_invoice: first answer to "X ne ___ diye" on a 'pending' bill → remaining goes to udhaar;
                   later collections on 'udhaar'/'partial' bills reduce udhaar.
   Without p_invoice: general "jama" against the party ledger. p_amount may be 0 only for a pending bill (= all udhaar). */
create or replace function public.pk_record_payment(p_client text, p_invoice text, p_party_name text, p_amount numeric, p_mode text default 'cash', p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_total numeric; v_paid numeric; v_status text; v_msg text; v_pname text; v_party record; v_new numeric; v_new_status text; v_udhaar numeric;
begin
  if not public.pk_can_act(p_client) then raise exception 'Not allowed for this shop' using errcode = '42501'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Amount sahi nahi'; end if;
  if p_invoice is not null and p_invoice <> '' then
    perform 1 from public.bills where client_id::text = p_client and invoice_no = p_invoice for update;
    if not found then raise exception 'Bill nahi mila'; end if;
    select round(sum(total_amount), 2), max(coalesce(paid_amount, 0)), max(payment_status), max(whatsapp_message), max(party_name)
      into v_total, v_paid, v_status, v_msg, v_pname from public.bills where client_id::text = p_client and invoice_no = p_invoice;
    v_status := public.pk_status_of(v_status, v_msg);
    if v_status = 'paid' and v_paid = 0 and v_status is not null then v_paid := v_total; end if;   -- legacy cash bill
    if v_status = 'paid' then raise exception 'Yeh bill pehle se poora paid hai'; end if;
    if p_amount = 0 and v_status <> 'pending' then raise exception 'Amount 0 se zyada daaliye'; end if;
    v_new := v_paid + p_amount;
    if v_new > v_total + 0.01 then raise exception 'Amount bill se zyada hai — baaki sirf ₹%', round(v_total - v_paid, 2); end if;
    select * into v_party from public.parties where client_id::text = p_client and lower(trim(name)) = lower(trim(v_pname)) limit 1;
    if v_status = 'pending' then
      if found and v_total - v_new > 0 then update public.parties set udhaar_balance = coalesce(udhaar_balance, 0) + (v_total - v_new) where id = v_party.id; end if;
    elsif found then
      update public.parties set udhaar_balance = greatest(0, coalesce(udhaar_balance, 0) - p_amount) where id = v_party.id;
    end if;
    v_new_status := case when v_new >= v_total - 0.01 then 'paid' when v_new > 0 then 'partial' else 'udhaar' end;
    update public.bills set paid_amount = v_new, payment_status = v_new_status where client_id::text = p_client and invoice_no = p_invoice;
    if p_amount > 0 then
      insert into public.payments (client_id, party_id, party_name, invoice_no, amount, mode, note)
      select c.id, v_party.id::text, v_pname, p_invoice, p_amount, coalesce(p_mode, 'cash'), p_note from public.clients c where c.id::text = p_client;
    end if;
    select udhaar_balance into v_udhaar from public.parties where id = v_party.id;
    return jsonb_build_object('status', v_new_status, 'paid', v_new, 'total', v_total, 'remaining', round(v_total - v_new, 2), 'party_udhaar', coalesce(v_udhaar, 0));
  end if;
  -- ledger payment (no bill)
  if p_amount <= 0 then raise exception 'Amount 0 se zyada daaliye'; end if;
  select * into v_party from public.parties where client_id::text = p_client and lower(trim(name)) = lower(trim(p_party_name)) limit 1 for update;
  if not found then raise exception 'Party nahi mili: %', p_party_name; end if;
  update public.parties set udhaar_balance = greatest(0, coalesce(udhaar_balance, 0) - p_amount) where id = v_party.id returning udhaar_balance into v_udhaar;
  insert into public.payments (client_id, party_id, party_name, invoice_no, amount, mode, note)
  select c.id, v_party.id::text, v_party.name, null, p_amount, coalesce(p_mode, 'cash'), p_note from public.clients c where c.id::text = p_client;
  return jsonb_build_object('status', 'ledger', 'paid', p_amount, 'party_udhaar', v_udhaar);
end $$;

/* Delete a bill (all its rows): restores stock, removes its outstanding udhaar and its payments.
   Owner / admin only. Blocked while an E-Way Bill is active. p_bill_id is for old bills without invoice_no. */
create or replace function public.pk_delete_invoice(p_client text, p_invoice text, p_bill_id text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; v_item text; v_total numeric := 0; v_paid numeric := 0; v_status text; v_msg text; v_pname text; v_n int := 0;
begin
  if not public.pk_can_manage(p_client) then raise exception 'Sirf shop owner ya admin bill delete kar sakta hai' using errcode = '42501'; end if;
  if exists (select 1 from public.bills where client_id::text = p_client and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id))
             and eway_bill_no is not null and coalesce(eway_status, 'ACTIVE') <> 'CANCELLED') then
    raise exception 'Is bill ka E-Way Bill active hai — pehle E-Way Bill cancel kariye';
  end if;
  for r in select * from public.bills where client_id::text = p_client and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id)) for update loop
    v_item := public.pk_item_for_line(p_client, r.item_ref, r.item_name, r.warehouse_id::text);
    if v_item is not null then update public.items set stock = coalesce(stock, 0) + coalesce(r.qty, 0) where id::text = v_item; end if;
    v_total := v_total + coalesce(r.total_amount, 0); v_paid := greatest(v_paid, coalesce(r.paid_amount, 0));
    v_status := r.payment_status; v_msg := r.whatsapp_message; v_pname := r.party_name; v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'Bill nahi mila'; end if;
  v_status := public.pk_status_of(v_status, v_msg);
  if v_status in ('udhaar', 'partial') then
    update public.parties set udhaar_balance = greatest(0, coalesce(udhaar_balance, 0) - (v_total - v_paid))
    where client_id::text = p_client and lower(trim(name)) = lower(trim(v_pname));
  end if;
  if p_invoice is not null then delete from public.payments where client_id::text = p_client and invoice_no = p_invoice; end if;
  delete from public.bills where client_id::text = p_client and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id));
  return jsonb_build_object('deleted_lines', v_n, 'total', v_total);
end $$;

/* Edit a bill: party name and each line's qty / rate (GST % of the line is kept).
   Stock moves by the difference; udhaar follows the new outstanding. Owner / admin only.
   p_lines = [{"id":"<bill row id>","qty":5,"rate":400}, …] */
create or replace function public.pk_edit_invoice(p_client text, p_invoice text, p_bill_id text, p_party_name text, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record; v_line jsonb; v_item text; v_stock numeric; v_qty numeric; v_rate numeric; v_pct numeric; v_taxable numeric; v_tax numeric;
  v_old_total numeric := 0; v_new_total numeric := 0; v_paid numeric := 0; v_status text; v_msg text; v_old_party text; v_new_party text; v_party record; v_new_status text; v_editor text;
begin
  if not public.pk_can_manage(p_client) then raise exception 'Sirf shop owner ya admin bill edit kar sakta hai' using errcode = '42501'; end if;
  if exists (select 1 from public.bills where client_id::text = p_client and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id))
             and eway_bill_no is not null and coalesce(eway_status, 'ACTIVE') <> 'CANCELLED') then
    raise exception 'Is bill ka E-Way Bill active hai — pehle E-Way Bill cancel kariye';
  end if;
  for r in select * from public.bills where client_id::text = p_client and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id)) for update loop
    v_old_total := v_old_total + coalesce(r.total_amount, 0); v_paid := greatest(v_paid, coalesce(r.paid_amount, 0));
    v_status := r.payment_status; v_msg := r.whatsapp_message; v_old_party := r.party_name;
  end loop;
  if v_old_party is null then raise exception 'Bill nahi mila'; end if;
  v_status := public.pk_status_of(v_status, v_msg);
  if v_status = 'paid' and v_paid = 0 then v_paid := v_old_total; end if;
  v_new_party := coalesce(nullif(trim(p_party_name), ''), v_old_party);
  select coalesce(nullif(trim(display_name), ''), login_id) || case role when 'staff' then ' (staff)' when 'admin' then ' (admin)' else ' (owner)' end
    into v_editor from public.profiles where user_id = auth.uid();

  for v_line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    select * into r from public.bills where id::text = (v_line->>'id') and client_id::text = p_client
      and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id));
    if not found then raise exception 'Bill line nahi mili'; end if;
    v_qty := nullif(v_line->>'qty', '')::numeric; v_rate := nullif(v_line->>'rate', '')::numeric;
    if v_qty is null or v_qty <= 0 or v_rate is null or v_rate < 0 then raise exception 'Qty aur rate sahi daaliye (%)', r.item_name; end if;
    if v_qty <> r.qty then
      v_item := public.pk_item_for_line(p_client, r.item_ref, r.item_name, r.warehouse_id::text);
      if v_item is null then raise exception 'Item "%" ab stock mein nahi hai — qty nahi badal sakte', r.item_name; end if;
      select stock into v_stock from public.items where id::text = v_item for update;
      if v_qty - r.qty > coalesce(v_stock, 0) then raise exception 'Stock kam hai: % — sirf % aur bacha hai', r.item_name, coalesce(v_stock, 0); end if;
      update public.items set stock = coalesce(stock, 0) - (v_qty - r.qty) where id::text = v_item;
    end if;
    v_pct := case when coalesce(r.total_amount, 0) - coalesce(r.gst_amount, 0) > 0 then coalesce(r.gst_amount, 0) / (r.total_amount - r.gst_amount) * 100 else 0 end;
    v_taxable := round(v_qty * v_rate, 2); v_tax := round(v_taxable * v_pct / 100, 2);
    update public.bills set qty = v_qty, rate = v_rate, gst_amount = v_tax, total_amount = v_taxable + v_tax, edited_at = now(), edited_by_name = v_editor where id = r.id;
  end loop;

  select round(sum(total_amount), 2) into v_new_total from public.bills where client_id::text = p_client and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id));
  if v_new_total + 0.01 < v_paid then raise exception 'Naya total (₹%) mile hue paise (₹%) se kam nahi ho sakta', v_new_total, v_paid; end if;

  select * into v_party from public.parties where client_id::text = p_client and lower(trim(name)) = lower(trim(v_new_party)) limit 1;
  if not found then insert into public.parties (client_id, name, udhaar_balance) select c.id, v_new_party, 0 from public.clients c where c.id::text = p_client returning * into v_party; end if;
  v_new_status := case when v_status = 'pending' then 'pending' when v_paid >= v_new_total - 0.01 then 'paid' when v_paid > 0 then 'partial' else 'udhaar' end;
  declare
    v_old_out numeric := case when v_status in ('udhaar', 'partial', 'paid') then v_old_total - v_paid else 0 end;
    v_new_out numeric := case when v_new_status in ('udhaar', 'partial', 'paid') then v_new_total - v_paid else 0 end;
  begin
    if lower(trim(v_old_party)) = lower(trim(v_party.name)) then          -- same party: move by the difference only
      update public.parties set udhaar_balance = greatest(0, coalesce(udhaar_balance, 0) + (v_new_out - v_old_out)) where id = v_party.id;
    else                                                                   -- party changed: move the outstanding across
      update public.parties set udhaar_balance = greatest(0, coalesce(udhaar_balance, 0) - v_old_out)
        where client_id::text = p_client and lower(trim(name)) = lower(trim(v_old_party));
      update public.parties set udhaar_balance = coalesce(udhaar_balance, 0) + v_new_out where id = v_party.id;
    end if;
  end;
  update public.bills set party_name = v_party.name, payment_status = v_new_status, paid_amount = v_paid, edited_at = now(), edited_by_name = v_editor
  where client_id::text = p_client and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id));
  return jsonb_build_object('total', v_new_total, 'status', v_new_status, 'party_name', v_party.name);
end $$;

revoke all on function public.pk_can_act(text), public.pk_can_manage(text), public.pk_item_for_line(text, text, text, text),
  public.pk_create_sale(text, text, jsonb, text, text), public.pk_record_payment(text, text, text, numeric, text, text),
  public.pk_delete_invoice(text, text, text), public.pk_edit_invoice(text, text, text, text, jsonb) from public, anon;
grant execute on function public.pk_create_sale(text, text, jsonb, text, text), public.pk_record_payment(text, text, text, numeric, text, text),
  public.pk_delete_invoice(text, text, text), public.pk_edit_invoice(text, text, text, text, jsonb), public.pk_can_act(text), public.pk_can_manage(text) to authenticated;

-- ---------- 5b-v5. Chat actions (v5): purchase rate + manual udhaar ----------
alter table public.items add column if not exists purchase_rate numeric;   -- kharid rate (optional)

/* Adds old dues / manual udhaar to a party's ledger (no bill). Owner, staff or admin of that shop. */
create or replace function public.pk_add_udhaar(p_client text, p_party_name text, p_amount numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_party record; v_new numeric;
begin
  if not public.pk_can_act(p_client) then raise exception 'Not allowed for this shop' using errcode = '42501'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Amount 0 se zyada daaliye'; end if;
  select * into v_party from public.parties where client_id::text = p_client and lower(trim(name)) = lower(trim(p_party_name)) limit 1 for update;
  if not found then raise exception 'Party nahi mili: %', p_party_name; end if;
  update public.parties set udhaar_balance = coalesce(udhaar_balance, 0) + p_amount where id = v_party.id returning udhaar_balance into v_new;
  return jsonb_build_object('party_name', v_party.name, 'added', p_amount, 'party_udhaar', v_new);
end $$;
revoke all on function public.pk_add_udhaar(text, text, numeric, text) from public, anon;
grant execute on function public.pk_add_udhaar(text, text, numeric, text) to authenticated, service_role;

-- ---------- 5c. Explicit grants (new Supabase projects don't auto-grant public tables) ----------
grant usage on schema public to anon, authenticated, service_role;

-- server (Vercel /api with the secret key): full access, bypasses RLS
grant select, insert, update, delete on
  public.clients, public.warehouses, public.items, public.parties, public.bills, public.payments,
  public.profiles, public.app_settings, public.client_ewb_credentials, public.ewb_config
to service_role;

-- logged-in users: what RLS policies then narrow down to their own shop / role
grant select, insert, update, delete on public.clients, public.warehouses, public.items, public.parties, public.bills, public.payments to authenticated;
grant select on public.profiles to authenticated;
grant select, update on public.app_settings to authenticated;

-- not logged in (login page): only the brand name / logo / theme
grant select on public.app_settings to anon;
revoke all on public.clients, public.warehouses, public.items, public.parties, public.bills, public.payments,
              public.profiles, public.client_ewb_credentials, public.ewb_config from anon;
revoke all on public.client_ewb_credentials, public.ewb_config from authenticated;   -- server-only secrets

-- id sequences (if your tables use serial / identity ids)
grant usage, select on all sequences in schema public to authenticated, service_role;

-- functions used by RLS policies and by the app
grant execute on function public.is_admin(), public.my_client_id(), public.my_role(),
  public.pk_can_act(text), public.pk_can_manage(text),
  public.pk_create_sale(text, text, jsonb, text, text), public.pk_record_payment(text, text, text, numeric, text, text),
  public.pk_delete_invoice(text, text, text), public.pk_edit_invoice(text, text, text, text, jsonb)
to authenticated, service_role;


-- ---------- 6. Make YOURSELF the Super Admin ----------
-- Run supabase/fix-admin.sql (edit the email at the top). It confirms the email,
-- creates/repairs the admin profile and shows what was wrong.

-- ---------- 7. Recommended Auth settings (Dashboard → Authentication) ----------
-- • Sign In / Providers → Email: turn OFF "Allow new users to sign up" (only you create logins)
-- • Realtime: Database → Publications → supabase_realtime → enable "bills" for live bill refresh


-- =====================================================================
-- v6 (same as supabase/v6-upgrade.sql)
-- =====================================================================
-- =====================================================================

-- ---------- 1. New columns ----------
alter table public.clients
  add column if not exists invoice_prefix text,                    -- e.g. 'GT-'  (GT-0001, GT-0002 …)
  add column if not exists invoice_pad    int     not null default 4,   -- digits: 4 → 0001
  add column if not exists invoice_start  int     not null default 1,   -- first number of the series
  add column if not exists monogram       text,                    -- 'GT' badge instead of a client logo
  add column if not exists plan_tier      text,                    -- null = auto by user count
  add column if not exists wallet_balance numeric not null default 0,
  add column if not exists ai_rate        numeric not null default 0.10,  -- ₹ per AI message (before GST)
  add column if not exists ai_gst         numeric not null default 18;
alter table public.bills    add column if not exists invoice_seq    int;   -- number inside the series (1, 2, 3 …)
alter table public.bills    add column if not exists transporter_id text;
alter table public.bills    add column if not exists vehicle_no     text;
alter table public.bills    add column if not exists transporter_name text;
create index if not exists bills_seq_idx on public.bills (client_id, invoice_seq);
alter table public.profiles add column if not exists can_edit_bills   boolean;   -- null = role default (owner ON, staff OFF)
alter table public.profiles add column if not exists can_delete_bills boolean;
alter table public.app_settings add column if not exists plans jsonb;

-- First letter of each word: 'Gupta Traders' → 'GT' (max 3 letters)
create or replace function public.pk_initials(p text) returns text
language sql immutable as $$
  select coalesce(nullif(upper(left(string_agg(left(t.w, 1), '' order by t.n), 3)), ''), 'PK')
  from regexp_split_to_table(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9 ]', ' ', 'g'), '\s+') with ordinality as t(w, n)
  where t.w <> '';
$$;
update public.clients set monogram = public.pk_initials(business_name) where coalesce(trim(monogram), '') = '';
update public.clients set invoice_prefix = public.pk_initials(business_name) || '-' where invoice_prefix is null;

-- ---------- 2. Invoice series ----------
-- Retired numbers: a bill that had an E-Way Bill was deleted → its number is never used again.
create table if not exists public.pk_invoice_retired (
  client_id  text not null,
  invoice_no text not null,
  seq        int,
  reason     text,
  retired_by text,
  retired_at timestamptz not null default now(),
  primary key (client_id, invoice_no)
);
create index if not exists pk_invoice_retired_seq on public.pk_invoice_retired (client_id, seq);

create or replace function public.pk_invoice_text(p_prefix text, p_pad int, p_seq int) returns text
language sql immutable as $$ select coalesce(p_prefix, '') || lpad(p_seq::text, greatest(coalesce(p_pad, 4), 1), '0') $$;

/* Lowest free number of the series: numbers of deleted bills WITHOUT an E-Way Bill come back;
   retired numbers (deleted WITH an E-Way Bill) are skipped. → {seq, invoice_no} */
create or replace function public.pk_next_invoice(p_client text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c record; n int; v_cnt int; v_no text;
begin
  select * into c from public.clients where id::text = p_client;
  if not found then raise exception 'Shop not found'; end if;
  n := greatest(coalesce(c.invoice_start, 1), 1);
  select count(*) into v_cnt from (
    select invoice_seq from public.bills where client_id::text = p_client and invoice_seq is not null
    union select seq from public.pk_invoice_retired where client_id = p_client and seq is not null) u;
  loop
    select min(g) into n from generate_series(n, n + v_cnt + 1) g
    where not exists (select 1 from public.bills b where b.client_id::text = p_client and b.invoice_seq = g)
      and not exists (select 1 from public.pk_invoice_retired r where r.client_id = p_client and r.seq = g);
    v_no := public.pk_invoice_text(coalesce(c.invoice_prefix, public.pk_initials(c.business_name) || '-'), c.invoice_pad, n);
    exit when not exists (select 1 from public.bills b where b.client_id::text = p_client and b.invoice_no = v_no)
          and not exists (select 1 from public.pk_invoice_retired r where r.client_id = p_client and r.invoice_no = v_no);
    n := n + 1;
  end loop;
  return jsonb_build_object('seq', n, 'invoice_no', v_no);
end $$;

/* Bill permission of the logged-in user: admin always; owner / staff by their switches
   (null = default: owner ON, staff OFF). */
create or replace function public.pk_bill_perm(p_client text, p_kind text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid() and p.client_id::text = p_client and public.my_client_id() = p_client
      and case when p_kind = 'delete' then coalesce(p.can_delete_bills, p.role = 'client')
               else coalesce(p.can_edit_bills, p.role = 'client') end);
$$;

/* Owner / admin sets the series format. Prefix: letters, numbers, - / _ . (max 12). */
create or replace function public.pk_set_invoice_format(p_client text, p_prefix text, p_pad int, p_start int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_prefix text := coalesce(p_prefix, '');
begin
  if not public.pk_can_manage(p_client) then raise exception 'Sirf shop owner ya admin invoice series badal sakta hai' using errcode = '42501'; end if;
  if v_prefix !~ '^[A-Za-z0-9/_.-]{0,12}$' then raise exception 'Prefix mein sirf letters, numbers aur - / _ . (max 12)'; end if;
  if coalesce(p_pad, 0) not between 1 and 8 then raise exception 'Digits 1 se 8 ke beech'; end if;
  if coalesce(p_start, 0) < 1 then raise exception 'Series 1 ya usse upar se shuru hogi'; end if;
  update public.clients set invoice_prefix = upper(v_prefix), invoice_pad = p_pad, invoice_start = p_start where id::text = p_client;
  return public.pk_next_invoice(p_client);
end $$;

/* Create a sale — same as v5 but the invoice number now comes from the continuous series. */
create or replace function public.pk_create_sale(p_client text, p_party_name text, p_lines jsonb, p_payment text default 'pending', p_message text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_client record; v_party record; v_item record; v_line jsonb; v_next jsonb;
  v_inv text; v_seq int; v_status text; v_qty numeric; v_rate numeric; v_taxable numeric; v_tax numeric; v_total numeric := 0;
begin
  if not public.pk_can_act(p_client) then raise exception 'Not allowed for this shop' using errcode = '42501'; end if;
  select * into v_client from public.clients where id::text = p_client for update;   -- one sale at a time per shop → no duplicate numbers
  if not found then raise exception 'Shop not found'; end if;
  if coalesce(trim(p_party_name), '') = '' then raise exception 'Party ka naam zaroori hai'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Bill mein koi item nahi'; end if;
  v_status := case when p_payment in ('udhaar','pending','paid') then p_payment else 'pending' end;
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
    v_taxable := round(v_qty * v_rate, 2);
    v_tax := case when coalesce(v_client.gst_enabled, false) then round(v_taxable * coalesce(v_item.gst_percent, 0) / 100, 2) else 0 end;
    insert into public.bills (client_id, invoice_no, invoice_seq, warehouse_id, party_name, item_name, item_ref, qty, rate, gst_amount, total_amount, whatsapp_message, sale_date, payment_status, paid_amount)
    values (v_client.id, v_inv, v_seq, v_item.warehouse_id, trim(p_party_name), v_item.name, v_item.id::text, v_qty, v_rate, v_tax, v_taxable + v_tax, p_message, now(), v_status, 0);
    v_total := v_total + v_taxable + v_tax;
  end loop;

  select * into v_party from public.parties where client_id::text = p_client and lower(trim(name)) = lower(trim(p_party_name)) limit 1;
  if not found then
    insert into public.parties (client_id, name, udhaar_balance) values (v_client.id, trim(p_party_name), 0) returning * into v_party;
  end if;
  if v_status = 'udhaar' then
    update public.parties set udhaar_balance = coalesce(udhaar_balance, 0) + v_total where id = v_party.id;
  elsif v_status = 'paid' then
    update public.bills set paid_amount = v_total where client_id::text = p_client and invoice_no = v_inv;
    insert into public.payments (client_id, party_id, party_name, invoice_no, amount, mode, note) values (v_client.id, v_party.id::text, v_party.name, v_inv, v_total, 'cash', 'Paid at sale');
  end if;
  return jsonb_build_object('invoice_no', v_inv, 'invoice_seq', v_seq, 'total', v_total, 'status', v_status, 'party_id', v_party.id::text, 'party_name', v_party.name);
end $$;

/* Delete a bill: stock back, udhaar + payments removed.
   • No E-Way Bill → its number becomes free again (the next new bill reuses it).
   • Had an E-Way Bill → its number is RETIRED (never reused). The government E-Way Bill is NOT cancelled by this. */
create or replace function public.pk_delete_invoice(p_client text, p_invoice text, p_bill_id text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; v_item text; v_total numeric := 0; v_paid numeric := 0; v_status text; v_msg text; v_pname text; v_n int := 0;
        v_ewb boolean := false; v_seq int; v_no text; v_who text;
begin
  if not public.pk_bill_perm(p_client, 'delete') then raise exception 'Aapko bill delete karne ki permission nahi hai (Access → permissions)' using errcode = '42501'; end if;
  for r in select * from public.bills where client_id::text = p_client and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id)) for update loop
    v_item := public.pk_item_for_line(p_client, r.item_ref, r.item_name, r.warehouse_id::text);
    if v_item is not null then update public.items set stock = coalesce(stock, 0) + coalesce(r.qty, 0) where id::text = v_item; end if;
    v_total := v_total + coalesce(r.total_amount, 0); v_paid := greatest(v_paid, coalesce(r.paid_amount, 0));
    v_status := r.payment_status; v_msg := r.whatsapp_message; v_pname := r.party_name; v_n := v_n + 1;
    if r.eway_bill_no is not null then v_ewb := true; end if;
    v_seq := coalesce(v_seq, r.invoice_seq); v_no := coalesce(v_no, r.invoice_no);
  end loop;
  if v_n = 0 then raise exception 'Bill nahi mila'; end if;
  if v_ewb and not (public.is_admin() or public.my_role() = 'client') then
    raise exception 'E-Way Bill wala bill sirf shop owner ya Super Admin delete kar sakta hai' using errcode = '42501';
  end if;
  v_status := public.pk_status_of(v_status, v_msg);
  if v_status in ('udhaar', 'partial') then
    update public.parties set udhaar_balance = greatest(0, coalesce(udhaar_balance, 0) - (v_total - v_paid))
    where client_id::text = p_client and lower(trim(name)) = lower(trim(v_pname));
  end if;
  if p_invoice is not null then delete from public.payments where client_id::text = p_client and invoice_no = p_invoice; end if;
  delete from public.bills where client_id::text = p_client and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id));
  if v_ewb and v_no is not null then
    select coalesce(nullif(trim(display_name), ''), login_id) into v_who from public.profiles where user_id = auth.uid();
    insert into public.pk_invoice_retired (client_id, invoice_no, seq, reason, retired_by)
    values (p_client, v_no, v_seq, 'Deleted after E-Way Bill', v_who) on conflict (client_id, invoice_no) do nothing;
  end if;
  return jsonb_build_object('deleted_lines', v_n, 'total', v_total, 'invoice_no', v_no, 'retired', v_ewb and v_no is not null);
end $$;

/* Edit a WHOLE bill: invoice number, date, party, every line (qty / rate), remove lines, add new lines.
   p_data = {"invoice_no":"GT-0007","sale_date":"2026-12-03","party_name":"Ramesh",
             "lines":[{"id":"<row id>","qty":5,"rate":400}, {"item_id":"<item id>","qty":2,"rate":90}]}
   Rows not listed in "lines" are removed (stock goes back). Locked while an E-Way Bill is active
   (then only Vehicle No. / Transport ID can change — via the E-Way screen). */
create or replace function public.pk_edit_bill(p_client text, p_invoice text, p_bill_id text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record; v_line jsonb; v_item record; v_item_id text; v_stock numeric; v_qty numeric; v_rate numeric; v_pct numeric; v_taxable numeric; v_tax numeric;
  v_client record; v_first record; v_has boolean := false; v_ids text[] := '{}'; v_keep text[] := '{}';
  v_old_total numeric := 0; v_new_total numeric := 0; v_paid numeric := 0; v_status text; v_msg text; v_old_party text; v_new_party text; v_party record; v_new_status text; v_editor text;
  v_old_no text; v_new_no text; v_new_seq int; v_old_seq int; v_date text; v_dt timestamptz; v_cnt int;
begin
  if not public.pk_bill_perm(p_client, 'edit') then raise exception 'Aapko bill edit karne ki permission nahi hai (Access → permissions)' using errcode = '42501'; end if;
  select * into v_client from public.clients where id::text = p_client for update;
  if not found then raise exception 'Shop not found'; end if;
  perform set_config('TimeZone', 'Asia/Kolkata', true);
  for r in select * from public.bills where client_id::text = p_client and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id)) order by id for update loop
    if r.eway_bill_no is not null and coalesce(r.eway_status, 'ACTIVE') <> 'CANCELLED' then
      raise exception 'Is bill ka E-Way Bill bana hai — ab sirf Vehicle No. aur Transport ID badal sakte hain' using errcode = 'P0001', hint = 'EWB_LOCK';
    end if;
    if not v_has then v_first := r; v_has := true; end if;
    v_ids := v_ids || r.id::text;
    v_old_total := v_old_total + coalesce(r.total_amount, 0); v_paid := greatest(v_paid, coalesce(r.paid_amount, 0));
    v_status := r.payment_status; v_msg := r.whatsapp_message; v_old_party := r.party_name; v_old_no := r.invoice_no; v_old_seq := coalesce(v_old_seq, r.invoice_seq);
  end loop;
  if v_old_party is null then raise exception 'Bill nahi mila'; end if;
  v_status := public.pk_status_of(v_status, v_msg);
  if v_status = 'paid' and v_paid = 0 then v_paid := v_old_total; end if;
  v_new_party := coalesce(nullif(trim(p_data->>'party_name'), ''), v_old_party);
  select coalesce(nullif(trim(display_name), ''), login_id) || case role when 'staff' then ' (staff)' when 'admin' then ' (admin)' else ' (owner)' end
    into v_editor from public.profiles where user_id = auth.uid();

  -- invoice number
  v_new_no := coalesce(nullif(upper(trim(p_data->>'invoice_no')), ''), v_old_no);
  v_new_seq := v_old_seq;
  if v_new_no is distinct from v_old_no then
    if v_new_no !~ '^[A-Z0-9/_.-]{1,30}$' then raise exception 'Invoice number mein sirf letters, numbers aur - / _ . (max 30)'; end if;
    if exists (select 1 from public.bills where client_id::text = p_client and invoice_no = v_new_no) then raise exception 'Invoice number % pehle se kisi aur bill par hai', v_new_no; end if;
    if exists (select 1 from public.pk_invoice_retired where client_id = p_client and invoice_no = v_new_no) then raise exception 'Invoice number % retired hai (E-Way Bill ke saath delete hua tha)', v_new_no; end if;
    v_new_seq := null;
    if coalesce(v_client.invoice_prefix, '') <> '' and left(v_new_no, length(v_client.invoice_prefix)) = upper(v_client.invoice_prefix)
       and substr(v_new_no, length(v_client.invoice_prefix) + 1) ~ '^\d{1,9}$' then
      v_new_seq := substr(v_new_no, length(v_client.invoice_prefix) + 1)::int;
    elsif coalesce(v_client.invoice_prefix, '') = '' and v_new_no ~ '^\d{1,9}$' then
      v_new_seq := v_new_no::int;
    end if;
    if v_new_seq is not null and (exists (select 1 from public.bills where client_id::text = p_client and invoice_seq = v_new_seq and not (id::text = any(v_ids)))
        or exists (select 1 from public.pk_invoice_retired where client_id = p_client and seq = v_new_seq)) then
      raise exception 'Series number % pehle se use ho chuka hai', v_new_seq;
    end if;
  end if;

  -- date
  v_date := nullif(trim(p_data->>'sale_date'), '');
  if v_date is not null then
    if v_date !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Date sahi nahi'; end if;
    v_dt := (v_date || ' 12:00:00+05:30')::timestamptz;
  end if;

  -- lines: update / add
  if p_data ? 'lines' then
    if jsonb_typeof(p_data->'lines') <> 'array' or jsonb_array_length(p_data->'lines') = 0 then raise exception 'Bill mein kam se kam ek item chahiye'; end if;
    for v_line in select * from jsonb_array_elements(p_data->'lines') loop
      v_qty := nullif(v_line->>'qty', '')::numeric; v_rate := nullif(v_line->>'rate', '')::numeric;
      if v_qty is null or v_qty <= 0 or v_rate is null or v_rate < 0 then raise exception 'Qty aur rate sahi daaliye'; end if;
      if v_line ? 'id' and nullif(v_line->>'id', '') is not null then
        select * into r from public.bills where id::text = (v_line->>'id') and id::text = any(v_ids);
        if not found then raise exception 'Bill line nahi mili'; end if;
        v_keep := v_keep || r.id::text;
        if v_qty <> r.qty then
          v_item_id := public.pk_item_for_line(p_client, r.item_ref, r.item_name, r.warehouse_id::text);
          if v_item_id is null then raise exception 'Item "%" ab stock mein nahi hai — qty nahi badal sakte', r.item_name; end if;
          select stock into v_stock from public.items where id::text = v_item_id for update;
          if v_qty - r.qty > coalesce(v_stock, 0) then raise exception 'Stock kam hai: % — sirf % aur bacha hai', r.item_name, coalesce(v_stock, 0); end if;
          update public.items set stock = coalesce(stock, 0) - (v_qty - r.qty) where id::text = v_item_id;
        end if;
        v_pct := case when coalesce(r.total_amount, 0) - coalesce(r.gst_amount, 0) > 0 then coalesce(r.gst_amount, 0) / (r.total_amount - r.gst_amount) * 100 else 0 end;
        v_taxable := round(v_qty * v_rate, 2); v_tax := round(v_taxable * v_pct / 100, 2);
        update public.bills set qty = v_qty, rate = v_rate, gst_amount = v_tax, total_amount = v_taxable + v_tax where id = r.id;
      else
        select * into v_item from public.items where id::text = (v_line->>'item_id') and client_id::text = p_client for update;
        if not found then raise exception 'Naya item stock mein nahi mila'; end if;
        if coalesce(v_item.stock, 0) < v_qty then raise exception 'Stock kam hai: % — sirf % % bacha hai', v_item.name, coalesce(v_item.stock, 0), coalesce(v_item.unit, ''); end if;
        update public.items set stock = coalesce(stock, 0) - v_qty where id = v_item.id;
        v_taxable := round(v_qty * v_rate, 2);
        v_tax := case when coalesce(v_client.gst_enabled, false) then round(v_taxable * coalesce(v_item.gst_percent, 0) / 100, 2) else 0 end;
        insert into public.bills (client_id, invoice_no, invoice_seq, warehouse_id, party_name, item_name, item_ref, qty, rate, gst_amount, total_amount, sale_date, payment_status, paid_amount)
        values (v_client.id, v_old_no, v_old_seq, v_item.warehouse_id, v_old_party, v_item.name, v_item.id::text, v_qty, v_rate, v_tax, v_taxable + v_tax, v_first.sale_date, v_first.payment_status, v_first.paid_amount)
        returning id::text into v_item_id;
        v_ids := v_ids || v_item_id; v_keep := v_keep || v_item_id;
      end if;
    end loop;
    -- removed lines: stock goes back
    for r in select * from public.bills where id::text = any(v_ids) and not (id::text = any(v_keep)) loop
      v_item_id := public.pk_item_for_line(p_client, r.item_ref, r.item_name, r.warehouse_id::text);
      if v_item_id is not null then update public.items set stock = coalesce(stock, 0) + coalesce(r.qty, 0) where id::text = v_item_id; end if;
      delete from public.bills where id = r.id;
    end loop;
    v_ids := v_keep;
  end if;

  select round(sum(total_amount), 2), count(*) into v_new_total, v_cnt from public.bills where id::text = any(v_ids);
  if v_cnt = 0 then raise exception 'Bill mein kam se kam ek item chahiye'; end if;
  if v_new_total + 0.01 < v_paid then raise exception 'Naya total (₹%) mile hue paise (₹%) se kam nahi ho sakta', v_new_total, v_paid; end if;

  select * into v_party from public.parties where client_id::text = p_client and lower(trim(name)) = lower(trim(v_new_party)) limit 1;
  if not found then insert into public.parties (client_id, name, udhaar_balance) values (v_client.id, v_new_party, 0) returning * into v_party; end if;
  v_new_status := case when v_status = 'pending' then 'pending' when v_paid >= v_new_total - 0.01 then 'paid' when v_paid > 0 then 'partial' else 'udhaar' end;
  declare
    v_old_out numeric := case when v_status in ('udhaar', 'partial', 'paid') then v_old_total - v_paid else 0 end;
    v_new_out numeric := case when v_new_status in ('udhaar', 'partial', 'paid') then v_new_total - v_paid else 0 end;
  begin
    if lower(trim(v_old_party)) = lower(trim(v_party.name)) then
      update public.parties set udhaar_balance = greatest(0, coalesce(udhaar_balance, 0) + (v_new_out - v_old_out)) where id = v_party.id;
    else
      update public.parties set udhaar_balance = greatest(0, coalesce(udhaar_balance, 0) - v_old_out)
        where client_id::text = p_client and lower(trim(name)) = lower(trim(v_old_party));
      update public.parties set udhaar_balance = coalesce(udhaar_balance, 0) + v_new_out where id = v_party.id;
    end if;
  end;
  update public.bills set party_name = v_party.name, payment_status = v_new_status, paid_amount = v_paid, invoice_no = v_new_no, invoice_seq = v_new_seq,
         sale_date = coalesce(v_dt, sale_date), edited_at = now(), edited_by_name = v_editor
  where id::text = any(v_ids);
  if v_new_no is distinct from v_old_no and v_old_no is not null then
    update public.payments set invoice_no = v_new_no where client_id::text = p_client and invoice_no = v_old_no;
  end if;
  return jsonb_build_object('total', v_new_total, 'status', v_new_status, 'party_name', v_party.name, 'invoice_no', v_new_no, 'lines', v_cnt);
end $$;

-- older edit function (kept for compatibility) now follows the same permission switch
create or replace function public.pk_edit_invoice(p_client text, p_invoice text, p_bill_id text, p_party_name text, p_lines jsonb)
returns jsonb language sql security definer set search_path = public as $$
  select public.pk_edit_bill(p_client, p_invoice, p_bill_id, jsonb_build_object('party_name', p_party_name, 'lines', coalesce(p_lines, '[]'::jsonb)));
$$;

-- ---------- 3. Device sessions (Access panel, force logout) ----------
-- One row per login (id = Supabase session_id inside the login token).
create table if not exists public.pk_sessions (
  id           uuid primary key,
  user_id      uuid not null,
  role         text,
  client_id    text,
  login_id     text,
  device_id    text,
  device_label text,
  os           text,
  browser      text,
  model        text,
  user_agent   text,
  ip           text,
  mfa_ok       boolean not null default false,   -- Super Admin: 2-step code passed on this login
  created_at   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  ended_at     timestamptz,
  revoked_at   timestamptz,
  revoked_by   text,
  revoke_reason text
);
create index if not exists pk_sessions_user   on public.pk_sessions (user_id);
create index if not exists pk_sessions_client on public.pk_sessions (client_id);
create table if not exists public.pk_blocked_devices (
  device_id  text primary key,
  label      text,
  client_id  text,
  blocked_by text,
  created_at timestamptz not null default now()
);

/* Is THIS login (session) still allowed? Used by every permission check below. */
create or replace function public.pk_session_ok(p_need_mfa boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.pk_sessions s
    where s.id::text = coalesce(auth.jwt()->>'session_id', '') and s.user_id = auth.uid()
      and s.revoked_at is null and s.ended_at is null and (not p_need_mfa or s.mfa_ok));
$$;

-- Role helpers now also require a live session (force logout works instantly), admin also needs 2-step.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where user_id = auth.uid() and role = 'admin') and public.pk_session_ok(true);
$$;
create or replace function public.my_client_id() returns text
language sql stable security definer set search_path = public as $$
  select p.client_id::text
  from public.profiles p join public.clients c on c.id = p.client_id
  where p.user_id = auth.uid() and p.role in ('client','staff')
    and coalesce(c.plan_status, '') <> 'Suspended' and public.pk_session_ok(false);
$$;

/* Called by the browser right after login. */
create or replace function public.pk_session_register(p_device_id text, p_label text, p_os text, p_browser text, p_model text, p_ua text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_sid uuid; v_p record; v_s record;
begin
  v_sid := nullif(auth.jwt()->>'session_id', '')::uuid;
  if v_sid is null or auth.uid() is null then raise exception 'Login session nahi mila'; end if;
  select * into v_p from public.profiles where user_id = auth.uid();
  if not found then raise exception 'Profile nahi mila'; end if;
  if exists (select 1 from public.pk_blocked_devices where device_id = left(coalesce(p_device_id, ''), 64)) then
    raise exception 'DEVICE_BLOCKED: Yeh device block hai — Pree Khata team / shop owner se sampark kariye' using errcode = '42501';
  end if;
  insert into public.pk_sessions as s (id, user_id, role, client_id, login_id, device_id, device_label, os, browser, model, user_agent)
  values (v_sid, auth.uid(), v_p.role, v_p.client_id::text, v_p.login_id, left(p_device_id, 64), left(nullif(trim(p_label), ''), 60), left(p_os, 40), left(p_browser, 40), left(p_model, 60), left(p_ua, 300))
  on conflict (id) do update set last_seen = now(),
    device_id = coalesce(excluded.device_id, s.device_id), device_label = coalesce(excluded.device_label, s.device_label),
    os = coalesce(excluded.os, s.os), browser = coalesce(excluded.browser, s.browser), model = coalesce(excluded.model, s.model), user_agent = coalesce(excluded.user_agent, s.user_agent)
  where s.user_id = auth.uid();
  select * into v_s from public.pk_sessions where id = v_sid;
  return jsonb_build_object('session_id', v_sid, 'role', v_p.role, 'mfa_ok', v_s.mfa_ok, 'revoked', v_s.revoked_at is not null or v_s.ended_at is not null, 'reason', v_s.revoke_reason);
end $$;

/* Heartbeat every minute. Idle for 12 h → this login expires. */
create or replace function public.pk_session_ping() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_sid uuid; v_s record;
begin
  v_sid := nullif(auth.jwt()->>'session_id', '')::uuid;
  select * into v_s from public.pk_sessions where id = v_sid and user_id = auth.uid();
  if not found then return jsonb_build_object('exists', false); end if;
  if v_s.revoked_at is null and v_s.ended_at is null and v_s.last_seen < now() - interval '12 hours' then
    update public.pk_sessions set revoked_at = now(), revoke_reason = 'idle', revoked_by = 'system' where id = v_sid;
    return jsonb_build_object('exists', true, 'revoked', true, 'reason', 'idle');
  end if;
  if v_s.revoked_at is null and v_s.ended_at is null then update public.pk_sessions set last_seen = now() where id = v_sid; end if;
  return jsonb_build_object('exists', true, 'revoked', v_s.revoked_at is not null or v_s.ended_at is not null, 'reason', v_s.revoke_reason, 'mfa_ok', v_s.mfa_ok, 'role', v_s.role);
end $$;

create or replace function public.pk_session_end() returns void
language sql security definer set search_path = public as $$
  update public.pk_sessions set ended_at = now() where id::text = coalesce(auth.jwt()->>'session_id', '') and user_id = auth.uid() and ended_at is null;
$$;

-- ---------- 4. Super Admin security (server-only tables) ----------
create table if not exists public.pk_protected_emails (
  email      text primary key,
  label      text,
  added_by   text,
  created_at timestamptz not null default now()
);
insert into public.pk_protected_emails (email, label, added_by) values ('nickchaudhary3173@gmail.com', 'Primary owner email', 'setup')
on conflict (email) do nothing;
create table if not exists public.pk_otp (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid,
  session_id  text,
  purpose     text not null,           -- 'login' | 'action'
  action_hash text,
  summary     text,
  code_hash   text not null,
  attempts    int not null default 0,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  device      text,
  ip          text,
  created_at  timestamptz not null default now()
);
create table if not exists public.pk_trusted_devices (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null,
  device_id  text not null,
  token_hash text not null,
  label      text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_used  timestamptz
);
create index if not exists pk_trusted_user on public.pk_trusted_devices (user_id, device_id);
create table if not exists public.pk_security_log (
  id       bigserial primary key,
  at       timestamptz not null default now(),
  user_id  uuid,
  login_id text,
  action   text,
  detail   text,
  device   text,
  ip       text
);

-- ---------- 5. Subscription plans (editable by Super Admin) ----------
update public.app_settings set plans = '[
  {"id":"essential","name":"Essential","tagline":"For everyday users who need basic benefits.","min_users":1,"max_users":5,"price":149,"gst":18,"features":["Core Features","Reliable Access","Great Value"],"tone":"blue"},
  {"id":"elite","name":"Elite","tagline":"For users who want more features and privileges.","min_users":6,"max_users":10,"price":129,"gst":18,"features":["All Essential Benefits","Advanced Features","Priority Support"],"tone":"gold"},
  {"id":"exclusive","name":"Exclusive","tagline":"For premium users who expect the best experience.","min_users":11,"max_users":null,"price":111,"gst":18,"features":["All Elite Benefits","Premium Features","Dedicated Support"],"tone":"purple"}
]'::jsonb where id = 1 and plans is null;

-- ---------- 6. AI wallet ----------
create table if not exists public.wallet_txns (
  id            bigserial primary key,
  client_id     text not null,
  kind          text not null check (kind in ('credit', 'debit', 'ai', 'adjust')),
  amount        numeric not null,          -- + money in, − money out
  balance_after numeric not null,
  note          text,
  by_user       uuid,
  by_name       text,
  meta          jsonb,
  created_at    timestamptz not null default now()
);
create index if not exists wallet_txns_client on public.wallet_txns (client_id, created_at desc);

/* Super Admin: add (+) or deduct (−) money. */
create or replace function public.pk_wallet_adjust(p_client text, p_amount numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_bal numeric; v_who text;
begin
  if not public.is_admin() then raise exception 'Sirf Super Admin wallet badal sakta hai' using errcode = '42501'; end if;
  if p_amount is null or p_amount = 0 then raise exception 'Amount daaliye'; end if;
  update public.clients set wallet_balance = round(coalesce(wallet_balance, 0) + p_amount, 4) where id::text = p_client returning wallet_balance into v_bal;
  if not found then raise exception 'Shop not found'; end if;
  select coalesce(nullif(trim(display_name), ''), login_id) into v_who from public.profiles where user_id = auth.uid();
  insert into public.wallet_txns (client_id, kind, amount, balance_after, note, by_user, by_name)
  values (p_client, case when p_amount > 0 then 'credit' else 'debit' end, p_amount, v_bal, left(p_note, 200), auth.uid(), v_who);
  return jsonb_build_object('balance', v_bal);
end $$;

/* Server only (api/ai-chat): charge one AI message = rate + GST. Refuses when the balance is too low. */
create or replace function public.pk_wallet_charge_ai(p_client text, p_user uuid, p_by text, p_note text default null, p_meta jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c record; v_fee numeric; v_bal numeric;
begin
  select * into c from public.clients where id::text = p_client for update;
  if not found then raise exception 'Shop not found'; end if;
  v_fee := round(coalesce(c.ai_rate, 0.10) * (1 + coalesce(c.ai_gst, 18) / 100), 4);
  if v_fee <= 0 then return jsonb_build_object('fee', 0, 'balance', c.wallet_balance); end if;
  if coalesce(c.wallet_balance, 0) < v_fee then raise exception 'WALLET_EMPTY' using errcode = 'P0001'; end if;
  update public.clients set wallet_balance = round(wallet_balance - v_fee, 4) where id = c.id returning wallet_balance into v_bal;
  insert into public.wallet_txns (client_id, kind, amount, balance_after, note, by_user, by_name, meta)
  values (p_client, 'ai', -v_fee, v_bal, left(coalesce(p_note, 'AI message'), 200), p_user, left(p_by, 60), p_meta);
  return jsonb_build_object('fee', v_fee, 'balance', v_bal);
end $$;

-- ---------- 7. Row Level Security + permissions for the new tables ----------
alter table public.pk_invoice_retired  enable row level security;
alter table public.pk_sessions         enable row level security;
alter table public.pk_blocked_devices  enable row level security;
alter table public.pk_protected_emails enable row level security;
alter table public.pk_otp              enable row level security;
alter table public.pk_trusted_devices  enable row level security;
alter table public.pk_security_log     enable row level security;
alter table public.wallet_txns         enable row level security;

drop policy if exists retired_read on public.pk_invoice_retired;
create policy retired_read on public.pk_invoice_retired for select to authenticated using (public.is_admin() or client_id = public.my_client_id());
drop policy if exists wallet_read on public.wallet_txns;
create policy wallet_read on public.wallet_txns for select to authenticated
  using (public.is_admin() or (client_id = public.my_client_id() and public.my_role() = 'client'));
-- pk_sessions, pk_blocked_devices, pk_protected_emails, pk_otp, pk_trusted_devices, pk_security_log:
-- no policies → only the server (api/security.js) and the functions above can use them.

grant select, insert, update, delete on public.pk_invoice_retired, public.pk_sessions, public.pk_blocked_devices, public.pk_protected_emails,
  public.pk_otp, public.pk_trusted_devices, public.pk_security_log, public.wallet_txns to service_role;
grant select on public.pk_invoice_retired, public.wallet_txns to authenticated;
revoke all on public.pk_sessions, public.pk_blocked_devices, public.pk_protected_emails, public.pk_otp, public.pk_trusted_devices, public.pk_security_log from anon, authenticated;
revoke all on public.pk_invoice_retired, public.wallet_txns from anon;
grant usage, select on all sequences in schema public to authenticated, service_role;

revoke all on function public.pk_next_invoice(text), public.pk_bill_perm(text, text), public.pk_set_invoice_format(text, text, int, int),
  public.pk_edit_bill(text, text, text, jsonb), public.pk_session_ok(boolean), public.pk_session_register(text, text, text, text, text, text),
  public.pk_session_ping(), public.pk_session_end(), public.pk_wallet_adjust(text, numeric, text), public.pk_wallet_charge_ai(text, uuid, text, text, jsonb) from public, anon;
grant execute on function public.pk_next_invoice(text), public.pk_bill_perm(text, text), public.pk_set_invoice_format(text, text, int, int),
  public.pk_edit_bill(text, text, text, jsonb), public.pk_session_ok(boolean), public.pk_session_register(text, text, text, text, text, text),
  public.pk_session_ping(), public.pk_session_end(), public.pk_wallet_adjust(text, numeric, text),
  public.pk_create_sale(text, text, jsonb, text, text), public.pk_delete_invoice(text, text, text), public.pk_edit_invoice(text, text, text, text, jsonb),
  public.is_admin(), public.my_client_id(), public.my_role(), public.pk_initials(text), public.pk_invoice_text(text, int, int) to authenticated, service_role;
grant execute on function public.pk_wallet_charge_ai(text, uuid, text, text, jsonb) to service_role;   -- never callable from browsers

notify pgrst, 'reload schema';
select 'v6 upgrade done' as status,
       (select count(*) from public.pk_protected_emails) as protected_emails,
       (select count(*) from public.clients where monogram is not null) as clients_with_badge;


-- =====================================================================
-- v7 (also available alone as supabase/v7-upgrade.sql)
-- =====================================================================
-- ---------- 1. Plans on the Sign-In page + Sign-Up / plan request leads ----------
alter table public.app_settings add column if not exists show_plans_login boolean not null default false;   -- Super Admin toggle

create table if not exists public.pk_signup_requests (
  id                uuid primary key default gen_random_uuid(),
  full_name         text not null,
  business_name     text,
  email             text not null,
  phone             text not null,             -- 10-digit Indian mobile
  plan_interest     text,                      -- essential / elite / exclusive (or empty)
  status            text not null default 'otp_pending' check (status in ('otp_pending', 'new', 'approved', 'rejected')),
  code_hash         text,
  otp_expires_at    timestamptz,
  otp_attempts      int not null default 0,
  otp_sends         int not null default 0,
  email_verified_at timestamptz,               -- null = "Email not verified" (Gmail not set up yet)
  ip                text,
  user_agent        text,
  client_id         text,                      -- filled after "Approve & Create Client"
  handled_by        text,
  handled_at        timestamptz,
  created_at        timestamptz not null default now()
);
create index if not exists pk_signup_status on public.pk_signup_requests (status, created_at desc);
create index if not exists pk_signup_email  on public.pk_signup_requests (lower(email));
alter table public.pk_signup_requests enable row level security;
-- Visitors never read this table (the server writes it); only the Super Admin sees / updates / deletes requests.
drop policy if exists signup_admin_read on public.pk_signup_requests;
create policy signup_admin_read on public.pk_signup_requests for select to authenticated using ((select public.is_admin()));
drop policy if exists signup_admin_update on public.pk_signup_requests;
create policy signup_admin_update on public.pk_signup_requests for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists signup_admin_delete on public.pk_signup_requests;
create policy signup_admin_delete on public.pk_signup_requests for delete to authenticated using ((select public.is_admin()));
grant select, insert, update, delete on public.pk_signup_requests to service_role;
grant select, update, delete on public.pk_signup_requests to authenticated;
revoke all on public.pk_signup_requests from anon;

-- ---------- 2. Customer Support card (public: shown in the portal and, if chosen, on the Sign-In page) ----------
alter table public.app_settings add column if not exists support_enabled  boolean not null default false;  -- ON / OFF
alter table public.app_settings add column if not exists support_on_login boolean not null default true;   -- also on Sign-In page
alter table public.app_settings add column if not exists support_whatsapp text;
alter table public.app_settings add column if not exists support_phone    text;
alter table public.app_settings add column if not exists support_email    text;
alter table public.app_settings add column if not exists support_quote    text;
-- app_settings is already readable by everyone (login page logo) and editable only by the Super Admin.
grant select on public.app_settings to anon, authenticated;

-- ---------- 3. Speed ----------
-- 3a. indexes used by every page load (bills already have them)
create index if not exists items_client_idx      on public.items (client_id, name);
create index if not exists parties_client_idx    on public.parties (client_id, name);
create index if not exists warehouses_client_idx on public.warehouses (client_id);

-- 3b. RLS: wrap the helper functions in (select …) so Postgres runs them ONCE per query, not once per row.
--     Exactly the same rules as before (only policies that already exist with these names are changed).
do $$
declare r record;
begin
  for r in select * from (values
    ('clients',    'clients_admin_all',    '(select public.is_admin())', '(select public.is_admin())'),
    ('clients',    'clients_self_read',    'id::text = (select public.my_client_id())', null),
    ('warehouses', 'warehouses_admin_all', '(select public.is_admin())', '(select public.is_admin())'),
    ('warehouses', 'warehouses_own_read',  'client_id::text = (select public.my_client_id())', null),
    ('warehouses', 'warehouses_own_ins',   null, 'client_id::text = (select public.my_client_id())'),
    ('warehouses', 'warehouses_own_upd',   'client_id::text = (select public.my_client_id())', 'client_id::text = (select public.my_client_id())'),
    ('warehouses', 'warehouses_owner_del', 'client_id::text = (select public.my_client_id()) and (select public.my_role()) = ''client''', null),
    ('items',      'items_admin_all',      '(select public.is_admin())', '(select public.is_admin())'),
    ('items',      'items_own_read',       'client_id::text = (select public.my_client_id())', null),
    ('items',      'items_own_ins',        null, 'client_id::text = (select public.my_client_id())'),
    ('items',      'items_own_upd',        'client_id::text = (select public.my_client_id())', 'client_id::text = (select public.my_client_id())'),
    ('items',      'items_owner_del',      'client_id::text = (select public.my_client_id()) and (select public.my_role()) = ''client''', null),
    ('parties',    'parties_admin_all',    '(select public.is_admin())', '(select public.is_admin())'),
    ('parties',    'parties_own_read',     'client_id::text = (select public.my_client_id())', null),
    ('parties',    'parties_own_ins',      null, 'client_id::text = (select public.my_client_id())'),
    ('parties',    'parties_own_upd',      'client_id::text = (select public.my_client_id())', 'client_id::text = (select public.my_client_id())'),
    ('parties',    'parties_owner_del',    'client_id::text = (select public.my_client_id()) and (select public.my_role()) = ''client''', null),
    ('payments',   'payments_admin_all',   '(select public.is_admin())', '(select public.is_admin())'),
    ('payments',   'payments_own_read',    'client_id::text = (select public.my_client_id())', null),
    ('payments',   'payments_own_ins',     null, 'client_id::text = (select public.my_client_id())'),
    ('bills',      'bills_admin_all',      '(select public.is_admin())', '(select public.is_admin())'),
    ('bills',      'bills_own_read',       'client_id::text = (select public.my_client_id())', null),
    ('bills',      'bills_own_ins',        null, 'client_id::text = (select public.my_client_id())'),
    ('profiles',   'profiles_read',        'user_id = (select auth.uid()) or (select public.is_admin())', null),
    ('app_settings','app_settings_admin',  '(select public.is_admin())', '(select public.is_admin())'),
    ('pk_invoice_retired', 'retired_read', '(select public.is_admin()) or client_id = (select public.my_client_id())', null),
    ('wallet_txns', 'wallet_read',         '(select public.is_admin()) or (client_id = (select public.my_client_id()) and (select public.my_role()) = ''client'')', null)
  ) as t(tbl, pol, use_expr, check_expr)
  loop
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = r.tbl and policyname = r.pol) then
      execute format('alter policy %I on public.%I', r.pol, r.tbl)
        || coalesce(' using (' || r.use_expr || ')', '')
        || coalesce(' with check (' || r.check_expr || ')', '');
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
select 'v7 upgrade done' as status,
       (select count(*) from public.pk_signup_requests where status = 'new') as new_signup_requests,
       (select support_enabled from public.app_settings where id = 1) as support_card_on;


-- =====================================================================
-- v8 (also available alone as supabase/v8-upgrade.sql)
-- =====================================================================
-- ---------- 1. Global settings (Super Admin → AI section) ----------
alter table public.app_settings add column if not exists speak_enabled  boolean not null default false;  -- master switch (OFF until you turn it on)
alter table public.app_settings add column if not exists speak_rate     numeric not null default 0.05;   -- ₹ per spoken reply (before GST)
alter table public.app_settings add column if not exists speak_gst      numeric not null default 18;     -- GST % on speaking
alter table public.app_settings add column if not exists speak_greeting text;                             -- null = built-in Hindi greeting

-- ---------- 2. Per client (Super Admin → Client Management / AI / Add Fund) ----------
alter table public.clients add column if not exists speak_enabled boolean not null default true;   -- works only while the master switch is ON
alter table public.clients add column if not exists speak_rate    numeric;                           -- null = default charge
alter table public.clients add column if not exists ai_enabled    boolean not null default true;   -- AI chat + mic for this shop

-- ---------- 3. Wallet ledger: 'speak' entries ----------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'wallet_txns_kind_check' and conrelid = 'public.wallet_txns'::regclass) then
    alter table public.wallet_txns drop constraint wallet_txns_kind_check;
  end if;
  alter table public.wallet_txns add constraint wallet_txns_kind_check check (kind in ('credit', 'debit', 'ai', 'adjust', 'speak'));
end $$;

/* One spoken reply = speaking charge + GST, taken from the shop's AI wallet.
   Only the server (api/ai-chat.js, service key) can call this. */
create or replace function public.pk_wallet_charge_speak(p_client text, p_user uuid, p_by text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c record; s record; v_fee numeric; v_bal numeric;
begin
  select * into s from public.app_settings where id = 1;
  if not coalesce(s.speak_enabled, false) then raise exception 'SPEAK_OFF' using errcode = 'P0001'; end if;
  select * into c from public.clients where id::text = p_client for update;
  if not found then raise exception 'Shop not found'; end if;
  if c.speak_enabled is false then raise exception 'SPEAK_OFF' using errcode = 'P0001'; end if;
  v_fee := round(coalesce(c.speak_rate, s.speak_rate, 0.05) * (1 + coalesce(s.speak_gst, 18) / 100), 4);
  if v_fee <= 0 then return jsonb_build_object('fee', 0, 'balance', c.wallet_balance); end if;
  if coalesce(c.wallet_balance, 0) < v_fee then raise exception 'WALLET_EMPTY' using errcode = 'P0001'; end if;
  update public.clients set wallet_balance = round(wallet_balance - v_fee, 4) where id = c.id returning wallet_balance into v_bal;
  insert into public.wallet_txns (client_id, kind, amount, balance_after, note, by_user, by_name)
  values (p_client, 'speak', -v_fee, v_bal, left(coalesce(p_note, 'AI speaking'), 200), p_user, left(p_by, 60));
  return jsonb_build_object('fee', v_fee, 'balance', v_bal);
end $$;
revoke all on function public.pk_wallet_charge_speak(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.pk_wallet_charge_speak(text, uuid, text, text) to service_role;   -- never callable from browsers

notify pgrst, 'reload schema';
select 'v8 upgrade done' as status,
       (select speak_enabled from public.app_settings where id = 1) as speaking_master_on,
       (select count(*) from public.clients) as clients;

-- =====================================================================
-- v9 (also available alone as supabase/v9-upgrade.sql)
-- =====================================================================
-- ---------- 1. Tables ----------
create table if not exists public.pk_error_log (
  id        bigserial primary key,
  sig       text not null,                       -- same error = same row (count goes up)
  source    text not null default 'browser',     -- browser | app | csp | server
  message   text not null,
  detail    text,
  page      text,
  client_id text,
  user_id   uuid,
  login_id  text,
  role      text,
  ua        text,
  build     text,
  ip        text,
  hits      integer not null default 1,
  first_at  timestamptz not null default now(),
  last_at   timestamptz not null default now()
);
create unique index if not exists pk_error_log_sig on public.pk_error_log (sig);
create index if not exists pk_error_log_last on public.pk_error_log (last_at desc);

create table if not exists public.pk_doctor_runs (
  id       bigserial primary key,
  at       timestamptz not null default now(),
  by_name  text,
  score    integer not null,
  fails    integer not null default 0,
  warns    integer not null default 0,
  summary  jsonb
);
create index if not exists pk_doctor_runs_at on public.pk_doctor_runs (at desc);

create table if not exists public.pk_rate (
  key          text primary key,
  window_start timestamptz not null default now(),
  hits         integer not null default 0
);

alter table public.pk_error_log   enable row level security;
alter table public.pk_doctor_runs enable row level security;
alter table public.pk_rate        enable row level security;
revoke all on public.pk_error_log, public.pk_doctor_runs, public.pk_rate from anon, authenticated;
revoke all on sequence public.pk_error_log_id_seq, public.pk_doctor_runs_id_seq from anon, authenticated;
grant all on public.pk_error_log, public.pk_doctor_runs, public.pk_rate to service_role;
grant usage, select on sequence public.pk_error_log_id_seq, public.pk_doctor_runs_id_seq to service_role;

-- ---------- 2. Request limiter: true = allowed ----------
create or replace function public.pk_rate_hit(p_key text, p_limit integer, p_window integer)
returns boolean language plpgsql security definer set search_path = public as $$
declare v integer;
begin
  insert into public.pk_rate as r (key, window_start, hits) values (left(p_key, 200), now(), 1)
  on conflict (key) do update set
    hits         = case when r.window_start < now() - make_interval(secs => p_window) then 1 else r.hits + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window) then now() else r.window_start end
  returning hits into v;
  if random() < 0.02 then delete from public.pk_rate where window_start < now() - interval '1 day'; end if;
  return v <= p_limit;
end $$;

-- ---------- 3. Error log (grouped) ----------
create or replace function public.pk_error_add(p_source text, p_message text, p_detail text, p_page text, p_client text, p_user uuid,
  p_login text, p_role text, p_ua text, p_build text, p_ip text)
returns void language plpgsql security definer set search_path = public as $$
declare v_src text := case when p_source in ('browser', 'app', 'csp', 'server') then p_source else 'browser' end;
        v_msg text := left(coalesce(nullif(trim(p_message), ''), '(no message)'), 400);
        v_sig text;
begin
  -- numbers / ids are ignored when grouping ("Bill 123 failed" = "Bill 456 failed")
  v_sig := md5(v_src || '|' || regexp_replace(lower(v_msg), '[0-9a-f]{8}-[0-9a-f-]{27,}|[0-9]+', '#', 'g') || '|' || coalesce(split_part(p_page, '?', 1), ''));
  insert into public.pk_error_log as e (sig, source, message, detail, page, client_id, user_id, login_id, role, ua, build, ip)
  values (v_sig, v_src, v_msg, left(p_detail, 1500), left(p_page, 120), left(p_client, 64), p_user, left(p_login, 80), left(p_role, 20), left(p_ua, 200), left(p_build, 12), left(p_ip, 64))
  on conflict (sig) do update set hits = e.hits + 1, last_at = now(), message = excluded.message,
    detail = coalesce(excluded.detail, e.detail), client_id = coalesce(excluded.client_id, e.client_id), user_id = coalesce(excluded.user_id, e.user_id),
    login_id = coalesce(excluded.login_id, e.login_id), role = coalesce(excluded.role, e.role), ua = coalesce(excluded.ua, e.ua),
    build = coalesce(excluded.build, e.build), ip = coalesce(excluded.ip, e.ip);
  if random() < 0.05 then
    delete from public.pk_error_log where id in (select id from public.pk_error_log order by last_at desc offset 2000);
  end if;
end $$;

-- ---------- 4. Doctor: full checkup (read-only) ----------
create or replace function public.pk_doctor_scan()
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  r jsonb := '{}'::jsonb; v jsonb; n bigint;
  sensitive text[] := array['profiles', 'clients', 'wallet_txns', 'client_ewb_credentials', 'app_settings', 'ewb_config', 'pk_sessions', 'pk_otp',
                            'pk_trusted_devices', 'pk_security_log', 'pk_protected_emails', 'pk_blocked_devices', 'pk_error_log', 'pk_doctor_runs', 'pk_rate'];
  has_anon boolean := exists (select 1 from pg_roles where rolname = 'anon');
  has_auth boolean := exists (select 1 from pg_roles where rolname = 'authenticated');
begin
  -- versions + required pieces
  r := r || jsonb_build_object('versions', jsonb_build_object(
    'v6', to_regclass('public.pk_sessions') is not null and to_regclass('public.wallet_txns') is not null,
    'v7', to_regclass('public.pk_signup_requests') is not null,
    'v8', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'app_settings' and column_name = 'speak_enabled'),
    'v9', true));
  select coalesce(jsonb_agg(x.t || '.' || x.c), '[]') into v from (values
      ('bills', 'invoice_no'), ('bills', 'payment_status'), ('bills', 'paid_amount'), ('clients', 'wallet_balance'), ('clients', 'invoice_prefix'),
      ('profiles', 'can_edit_bills'), ('app_settings', 'plans'), ('app_settings', 'support_enabled'), ('app_settings', 'speak_enabled'), ('clients', 'ai_enabled')) x(t, c)
    where not exists (select 1 from information_schema.columns i where i.table_schema = 'public' and i.table_name = x.t and i.column_name = x.c);
  r := r || jsonb_build_object('missing_columns', v);
  select coalesce(jsonb_agg(f), '[]') into v from unnest(array['is_admin', 'pk_create_sale', 'pk_record_payment', 'pk_next_invoice', 'pk_session_register',
      'pk_session_ping', 'pk_wallet_charge_ai', 'pk_wallet_charge_speak', 'pk_wallet_adjust', 'pk_rate_hit', 'pk_error_add']) f
    where not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f);
  r := r || jsonb_build_object('missing_functions', v);
  r := r || jsonb_build_object('settings_row', exists (select 1 from public.app_settings where id = 1));

  -- security: RLS, open policies, risky write policies
  select coalesce(jsonb_agg(c.relname order by c.relname), '[]') into v from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity;
  r := r || jsonb_build_object('no_rls', v);
  select coalesce(jsonb_agg(jsonb_build_object('table', tablename, 'policy', policyname, 'cmd', cmd, 'roles', roles::text) order by tablename), '[]') into v
    from pg_policies where schemaname = 'public' and ('anon' = any (roles) or 'public' = any (roles)) and not (tablename = 'app_settings' and cmd = 'SELECT');
  r := r || jsonb_build_object('open_policies', v);
  select coalesce(jsonb_agg(jsonb_build_object('table', tablename, 'policy', policyname, 'cmd', cmd) order by tablename), '[]') into v
    from pg_policies where schemaname = 'public' and tablename = any (sensitive) and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
      and coalesce(qual, '') || coalesce(with_check, '') not like '%is_admin%';
  r := r || jsonb_build_object('risky_write_policies', v);
  r := r || jsonb_build_object('ewb_creds_readable', exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'client_ewb_credentials' and cmd in ('SELECT', 'ALL')));
  select coalesce(jsonb_agg(p.oid::regprocedure::text), '[]') into v from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');
  r := r || jsonb_build_object('definer_no_path', v);
  select coalesce(jsonb_agg(p.proname), '[]') into v from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in ('pk_wallet_charge_ai', 'pk_wallet_charge_speak', 'pk_doctor_scan', 'pk_doctor_repair', 'pk_error_add', 'pk_rate_hit')
      and ((has_anon and has_function_privilege('anon', p.oid, 'EXECUTE')) or (has_auth and has_function_privilege('authenticated', p.oid, 'EXECUTE')));
  r := r || jsonb_build_object('open_money_functions', v);
  if has_anon then
    select coalesce(jsonb_agg(c.relname order by c.relname), '[]') into v from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and has_table_privilege('anon', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE');
  else v := '[]'; end if;
  r := r || jsonb_build_object('anon_write_grants', v);
  if has_auth then
    select coalesce(jsonb_agg(c.relname order by c.relname), '[]') into v from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'TRUNCATE');
  else v := '[]'; end if;
  r := r || jsonb_build_object('truncate_grants', v);
  select count(*) into n from public.profiles where role = 'admin';
  r := r || jsonb_build_object('admins', n);
  if to_regclass('public.pk_protected_emails') is not null then
    execute 'select count(*) from public.pk_protected_emails' into n; r := r || jsonb_build_object('protected_emails', n);
  end if;
  -- logins without a Pree Khata profile (e.g. someone used Supabase's public sign-up)
  select count(*), coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'email', u.email)) filter (where u.rn <= 15), '[]') into n, v
    from (select au.id, au.email, row_number() over (order by au.id) rn from auth.users au where not exists (select 1 from public.profiles p where p.user_id = au.id)) u;
  r := r || jsonb_build_object('orphan_auth', jsonb_build_object('count', n, 'list', v));
  select count(*) into n from public.profiles p where not exists (select 1 from auth.users u where u.id = p.user_id);
  r := r || jsonb_build_object('profiles_without_login', n);

  -- data integrity (read only)
  select coalesce(jsonb_agg(x), '[]') into v from (
    select c.id, c.business_name as name, c.wallet_balance as balance, t.balance_after as ledger
    from public.clients c
    join lateral (select w.balance_after from public.wallet_txns w where w.client_id = c.id::text order by w.id desc limit 1) t on true
    where abs(coalesce(c.wallet_balance, 0) - coalesce(t.balance_after, 0)) > 0.01 limit 20) x;
  r := r || jsonb_build_object('wallet_mismatch', v);
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', business_name, 'balance', wallet_balance)), '[]') into v from public.clients where coalesce(wallet_balance, 0) < 0;
  r := r || jsonb_build_object('wallet_negative', v);
  select count(*) into n from public.items where stock < 0;
  select coalesce(jsonb_agg(x), '[]') into v from (select i.name as item, i.stock, c.business_name as shop from public.items i left join public.clients c on c.id::text = i.client_id::text where i.stock < 0 order by i.stock limit 10) x;
  r := r || jsonb_build_object('negative_stock', jsonb_build_object('count', n, 'list', v));
  select coalesce(jsonb_agg(jsonb_build_object('login', p.login_id, 'role', p.role)), '[]') into v from public.profiles p
    where p.role in ('client', 'staff') and (p.client_id is null or not exists (select 1 from public.clients c where c.id::text = p.client_id::text));
  r := r || jsonb_build_object('orphan_profiles', v);
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.business_name)), '[]') into v from public.clients c
    where not exists (select 1 from public.profiles p where p.role = 'client' and p.client_id::text = c.id::text);
  r := r || jsonb_build_object('clients_without_owner', v);
  r := r || jsonb_build_object('orphan_rows', jsonb_build_object(
    'bills',    (select count(*) from public.bills b    where not exists (select 1 from public.clients c where c.id::text = b.client_id::text)),
    'items',    (select count(*) from public.items b    where not exists (select 1 from public.clients c where c.id::text = b.client_id::text)),
    'parties',  (select count(*) from public.parties b  where not exists (select 1 from public.clients c where c.id::text = b.client_id::text)),
    'payments', (select count(*) from public.payments b where not exists (select 1 from public.clients c where c.id::text = b.client_id::text))));
  r := r || jsonb_build_object('bills_no_invoice', (select count(*) from public.bills where invoice_no is null));

  -- logins / devices / housekeeping
  if to_regclass('public.pk_sessions') is not null then
    r := r || jsonb_build_object('sessions', jsonb_build_object(
      'online',  (select count(*) from public.pk_sessions where revoked_at is null and ended_at is null and last_seen > now() - interval '3 minutes'),
      'active',  (select count(*) from public.pk_sessions where revoked_at is null and ended_at is null and last_seen > now() - interval '12 hours'),
      'stale',   (select count(*) from public.pk_sessions where revoked_at is null and ended_at is null and last_seen <= now() - interval '12 hours'),
      'blocked', (select count(*) from public.pk_blocked_devices),
      'otp_old', (select count(*) from public.pk_otp where expires_at < now() - interval '1 day'),
      'trusted_old', (select count(*) from public.pk_trusted_devices where expires_at < now()),
      'otp_wrong_24h', (select coalesce(sum(attempts), 0) from public.pk_otp where created_at > now() - interval '24 hours')));
    select coalesce(jsonb_object_agg(action, c), '{}') into v from (select action, count(*) c from public.pk_security_log where at > now() - interval '24 hours' group by action) x;
    r := r || jsonb_build_object('security_24h', v);
  end if;
  if to_regclass('public.pk_signup_requests') is not null then
    r := r || jsonb_build_object('signups_new', (select count(*) from public.pk_signup_requests where status = 'new'));
  end if;
  r := r || jsonb_build_object('errors_24h', jsonb_build_object(
    'server',  (select coalesce(sum(hits), 0) from public.pk_error_log where source = 'server' and last_at > now() - interval '24 hours'),
    'browser', (select coalesce(sum(hits), 0) from public.pk_error_log where source <> 'server' and last_at > now() - interval '24 hours'),
    'csp',     (select coalesce(sum(hits), 0) from public.pk_error_log where source = 'csp' and last_at > now() - interval '24 hours'),
    'groups',  (select count(*) from public.pk_error_log)));
  r := r || jsonb_build_object('db_size_mb', round(pg_database_size(current_database()) / 1048576.0, 1));
  select coalesce(jsonb_agg(x), '[]') into v from (
    select c.relname as table, round(pg_total_relation_size(c.oid) / 1048576.0, 2) as mb, greatest(c.reltuples, 0)::bigint as rows
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by pg_total_relation_size(c.oid) desc limit 6) x;
  r := r || jsonb_build_object('big_tables', v);
  return r;
end $$;

-- ---------- 5. Doctor: safe repairs (never touch bills, stock, parties or money) ----------
create or replace function public.pk_doctor_repair(p_fix text)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $$
declare t record; n integer := 0; m integer := 0; skipped text[] := '{}';
  has_anon boolean := exists (select 1 from pg_roles where rolname = 'anon');
  has_auth boolean := exists (select 1 from pg_roles where rolname = 'authenticated');
begin
  case p_fix
  when 'reload_schema' then
    perform pg_notify('pgrst', 'reload schema'); n := 1;
  when 'enable_rls' then            -- service key (server) is not affected; browsers see only what a policy allows
    for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity loop
      execute format('alter table public.%I enable row level security', t.relname); n := n + 1;
    end loop;
  when 'drop_open_policies' then    -- anonymous (not logged in) access to business tables
    for t in select tablename, policyname from pg_policies where schemaname = 'public' and ('anon' = any (roles) or 'public' = any (roles))
             and not (tablename = 'app_settings' and cmd = 'SELECT') loop
      execute format('drop policy %I on public.%I', t.policyname, t.tablename); n := n + 1;
    end loop;
  when 'revoke_anon_writes' then    -- nobody writes without logging in (sign-up goes through the server)
    if has_anon then execute 'revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon'; n := n + 1; end if;
    if has_auth then execute 'revoke truncate, references, trigger on all tables in schema public from authenticated'; n := n + 1; end if;
    begin
      if has_anon then execute 'alter default privileges in schema public revoke insert, update, delete, truncate, references, trigger on tables from anon'; end if;
      if has_auth then execute 'alter default privileges in schema public revoke truncate, references, trigger on tables from authenticated'; end if;
    exception when others then skipped := array_append(skipped, 'default privileges: ' || sqlerrm); end;
  when 'fix_search_path' then
    for t in select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
             and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%') loop
      begin execute format('alter function %s set search_path = public', t.f); n := n + 1;
      exception when others then skipped := array_append(skipped, t.f || ': ' || sqlerrm); end;
    end loop;
  when 'lock_money_functions' then
    for t in select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = 'public'::regnamespace
             and p.proname in ('pk_wallet_charge_ai', 'pk_wallet_charge_speak', 'pk_doctor_scan', 'pk_doctor_repair', 'pk_error_add', 'pk_rate_hit') loop
      execute format('revoke all on function %s from public', t.f);
      if has_anon then execute format('revoke all on function %s from anon', t.f); end if;
      if has_auth then execute format('revoke all on function %s from authenticated', t.f); end if;
      begin execute format('grant execute on function %s to service_role', t.f); exception when others then null; end;
      n := n + 1;
    end loop;
  when 'expire_idle_sessions' then
    update public.pk_sessions set revoked_at = now(), revoke_reason = 'idle', revoked_by = 'Doctor'
      where revoked_at is null and ended_at is null and last_seen <= now() - interval '12 hours';
    get diagnostics n = row_count;
  when 'purge_expired' then
    delete from public.pk_otp where expires_at < now() - interval '1 day'; get diagnostics n = row_count;
    delete from public.pk_trusted_devices where expires_at < now(); get diagnostics m = row_count; n := n + m;
    delete from public.pk_rate where window_start < now() - interval '1 day'; get diagnostics m = row_count; n := n + m;
    delete from public.pk_error_log where last_at < now() - interval '60 days'; get diagnostics m = row_count; n := n + m;
  when 'analyze' then               -- fresh statistics = faster queries
    for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' loop
      execute format('analyze public.%I', t.relname); n := n + 1;
    end loop;
  when 'clear_errors' then
    delete from public.pk_error_log; get diagnostics n = row_count;
  else
    raise exception 'Unknown repair: %', p_fix;
  end case;
  return jsonb_build_object('fix', p_fix, 'changed', n, 'skipped', to_jsonb(skipped));
end $$;

revoke all on function public.pk_rate_hit(text, integer, integer) from public, anon, authenticated;
revoke all on function public.pk_error_add(text, text, text, text, text, uuid, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.pk_doctor_scan() from public, anon, authenticated;
revoke all on function public.pk_doctor_repair(text) from public, anon, authenticated;
grant execute on function public.pk_rate_hit(text, integer, integer) to service_role;
grant execute on function public.pk_error_add(text, text, text, text, text, uuid, text, text, text, text, text) to service_role;
grant execute on function public.pk_doctor_scan() to service_role;
grant execute on function public.pk_doctor_repair(text) to service_role;

-- ---------- 6. Security tightening (safe for the app: nothing in the app needs these) ----------
-- TRUNCATE ignores Row Level Security → no browser role may ever have it; not-logged-in visitors never write.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke truncate, references, trigger on all tables in schema public from authenticated';
  end if;
end $$;
-- money functions: server only (repeated from v6/v8 in case they were re-granted)
select public.pk_doctor_repair('lock_money_functions');

notify pgrst, 'reload schema';
select 'v9 upgrade done' as status,
       (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity) as tables_without_rls,
       (select count(*) from public.pk_error_log) as error_groups;

-- =====================================================================
-- v10 (also available alone as supabase/v10-upgrade.sql)
-- =====================================================================
create table if not exists public.pk_voice_notes (
  id          uuid primary key,
  client_id   text not null,
  user_id     uuid not null,
  login_id    text,
  path        text not null,
  mime        text,
  bytes       integer,
  duration_ms integer not null default 0,
  peaks       jsonb not null default '[]'::jsonb,
  transcript  text,
  created_at  timestamptz not null default now()
);
create index if not exists pk_voice_notes_owner on public.pk_voice_notes (client_id, user_id, created_at desc);
alter table public.pk_voice_notes enable row level security;
revoke all on public.pk_voice_notes from anon, authenticated;
grant all on public.pk_voice_notes to service_role;

-- Private bucket (no public link, no browser policies → only the server key can read / write)
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('voice-notes', 'voice-notes', false, 3145728,
            array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/mpeg', 'audio/wav', 'audio/flac'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  end if;
end $$;

notify pgrst, 'reload schema';
select 'v10 upgrade done' as status,
       (select count(*) from public.pk_voice_notes) as voice_notes,
       (case when to_regclass('storage.buckets') is null then 'no storage schema'
             else (select coalesce(max(case when public then 'PUBLIC (fix!)' else 'private' end), 'missing') from storage.buckets where id = 'voice-notes') end) as bucket;

-- =====================================================================
-- v11 (also available alone as supabase/v11-upgrade.sql)
-- =====================================================================
-- ---------- 1. Staff approval ----------
alter table public.profiles add column if not exists approval      text not null default 'approved';
alter table public.profiles add column if not exists requested_at  timestamptz;
alter table public.profiles add column if not exists approval_at   timestamptz;
alter table public.profiles add column if not exists approval_by   text;
alter table public.profiles add column if not exists approval_note text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_approval_chk') then
    alter table public.profiles add constraint profiles_approval_chk check (approval in ('approved', 'pending', 'rejected'));
  end if;
end $$;
create index if not exists profiles_pending on public.profiles (requested_at) where approval = 'pending';

-- ---------- 2. AI Fee ----------
-- what the CLIENT pays: Gemini charge (default here, per-client override) + service charge (clients.ai_rate) + GST (clients.ai_gst)
alter table public.app_settings add column if not exists ai_gemini_rate numeric not null default 0;   -- ₹ Gemini charge per AI message (before GST)
alter table public.clients      add column if not exists ai_gemini_rate numeric;                      -- null = default above

-- what the SUPER ADMIN pays Google (Gemini price list, editable) — admin only, NOT in app_settings (that table is public)
create table if not exists public.pk_ai_cost (
  id         int primary key default 1 check (id = 1),
  in_usd     numeric not null default 0.30,   -- $ per 1M input tokens (text)
  audio_usd  numeric not null default 1.00,   -- $ per 1M input tokens (audio / voice)
  out_usd    numeric not null default 2.50,   -- $ per 1M output tokens
  usd_inr    numeric not null default 86,     -- ₹ per $
  updated_at timestamptz not null default now()
);
insert into public.pk_ai_cost (id) values (1) on conflict (id) do nothing;

-- one row per Gemini call (chat or voice → text), written by the server only
create table if not exists public.pk_ai_usage (
  id           bigserial primary key,
  client_id    text,
  user_id      uuid,
  kind         text not null check (kind in ('chat', 'transcribe')),
  model        text,
  in_tokens    int not null default 0,
  audio_tokens int not null default 0,
  out_tokens   int not null default 0,
  cost_inr     numeric not null default 0,     -- the Super Admin's real Gemini cost
  free         boolean not null default false, -- Super Admin's own use (client not charged)
  created_at   timestamptz not null default now()
);
create index if not exists pk_ai_usage_time on public.pk_ai_usage (created_at desc);
create index if not exists pk_ai_usage_client on public.pk_ai_usage (client_id, created_at desc);

alter table public.pk_ai_cost  enable row level security;
alter table public.pk_ai_usage enable row level security;
drop policy if exists ai_cost_admin on public.pk_ai_cost;
create policy ai_cost_admin on public.pk_ai_cost for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists ai_usage_admin on public.pk_ai_usage;
create policy ai_usage_admin on public.pk_ai_usage for select to authenticated using (public.is_admin());
revoke all on public.pk_ai_cost, public.pk_ai_usage from anon;
revoke truncate, references, trigger on public.pk_ai_cost, public.pk_ai_usage from authenticated;
grant select, update on public.pk_ai_cost to authenticated;           -- RLS: Super Admin only
grant select on public.pk_ai_usage to authenticated;                  -- RLS: Super Admin only
grant select, insert, update, delete on public.pk_ai_cost, public.pk_ai_usage to service_role;
grant usage, select on sequence public.pk_ai_usage_id_seq to service_role;

-- AI message charge = (Gemini charge + service charge) + GST · the split is kept in the ledger
create or replace function public.pk_wallet_charge_ai(p_client text, p_user uuid, p_by text, p_note text default null, p_meta jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c record; v_gm numeric; v_sv numeric; v_gst numeric; v_fee numeric; v_bal numeric;
begin
  select * into c from public.clients where id::text = p_client for update;
  if not found then raise exception 'Shop not found'; end if;
  v_gm  := coalesce(c.ai_gemini_rate, (select ai_gemini_rate from public.app_settings where id = 1), 0);
  v_sv  := coalesce(c.ai_rate, 0.10);
  v_gst := coalesce(c.ai_gst, 18);
  v_fee := round((v_gm + v_sv) * (1 + v_gst / 100), 4);
  if v_fee <= 0 then return jsonb_build_object('fee', 0, 'balance', c.wallet_balance); end if;
  if coalesce(c.wallet_balance, 0) < v_fee then raise exception 'WALLET_EMPTY' using errcode = 'P0001'; end if;
  update public.clients set wallet_balance = round(wallet_balance - v_fee, 4) where id = c.id returning wallet_balance into v_bal;
  insert into public.wallet_txns (client_id, kind, amount, balance_after, note, by_user, by_name, meta)
  values (p_client, 'ai', -v_fee, v_bal, left(coalesce(p_note, 'AI message'), 200), p_user, left(p_by, 60),
          coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('gemini', v_gm, 'service', v_sv, 'gst', v_gst));
  return jsonb_build_object('fee', v_fee, 'balance', v_bal, 'gemini', v_gm, 'service', v_sv, 'gst', v_gst);
end $$;
revoke all on function public.pk_wallet_charge_ai(text, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.pk_wallet_charge_ai(text, uuid, text, text, jsonb) to service_role;   -- never callable from browsers

select 'v11 upgrade done' as status,
  (select count(*) from public.profiles where approval = 'pending') as staff_pending,
  (select count(*) from pg_tables t where t.schemaname = 'public' and not t.rowsecurity) as tables_without_rls;

-- =====================================================================
-- v12 (also available alone as supabase/v12-upgrade.sql)
-- =====================================================================
create or replace function public.pk_set_my_gst(p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cid text; v_role text; v_on boolean;
begin
  select p.role into v_role from public.profiles p where p.user_id = auth.uid();
  v_cid := public.my_client_id();                       -- null unless this login is live and the shop is not suspended
  if v_cid is null or v_role is distinct from 'client' then
    raise exception 'Sirf shop owner GST badal sakta hai' using errcode = '42501';
  end if;
  update public.clients set gst_enabled = coalesce(p_on, false) where id::text = v_cid returning gst_enabled into v_on;
  return jsonb_build_object('gst_enabled', v_on);
end $$;
revoke all on function public.pk_set_my_gst(boolean) from public, anon;
grant execute on function public.pk_set_my_gst(boolean) to authenticated;

select 'v12 upgrade done' as status,
  (select count(*) from pg_tables t where t.schemaname = 'public' and not t.rowsecurity) as tables_without_rls;
