-- =====================================================================
-- Pree Khata — Supabase setup (run once in Supabase → SQL Editor)
-- Safe to re-run. It:
--   1. adds GST / address / E-Way columns
--   2. creates profiles (logins + roles), app_settings (your brand logo),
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
  add column if not exists eway_mode       text;   -- production / sandbox / simulator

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
      role       text not null check (role in ('admin','client')),
      client_id  %s references public.clients(id) on delete cascade,
      login_id   text not null unique,
      created_at timestamptz not null default now(),
      check (role = 'admin' or client_id is not null)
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

create table if not exists public.app_settings (
  id         int primary key default 1 check (id = 1),
  brand_name text not null default 'Pree Khata',
  logo_url   text,
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (1) on conflict (id) do nothing;

-- ---------- 3. Role helpers ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where user_id = auth.uid() and role = 'admin');
$$;

-- client_id of the logged-in client (as text). NULL if admin, unknown, or plan Suspended.
create or replace function public.my_client_id() returns text
language sql stable security definer set search_path = public as $$
  select p.client_id::text
  from public.profiles p join public.clients c on c.id = p.client_id
  where p.user_id = auth.uid() and p.role = 'client'
    and coalesce(c.plan_status, '') <> 'Suspended';
$$;

revoke all on function public.is_admin()     from anon;
revoke all on function public.my_client_id() from anon;

-- ---------- 4. Drop ALL old policies on these tables ----------
do $$
declare r record;
begin
  for r in select schemaname, tablename, policyname from pg_policies
           where schemaname = 'public'
             and tablename in ('clients','warehouses','items','parties','bills','profiles','app_settings','client_ewb_credentials')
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
alter table public.app_settings           enable row level security;
alter table public.client_ewb_credentials enable row level security;  -- no policies = server only

-- Anonymous visitors: nothing except the brand logo on the login page
revoke all on public.clients, public.warehouses, public.items, public.parties, public.bills,
              public.profiles, public.client_ewb_credentials from anon;
revoke all on public.client_ewb_credentials from authenticated;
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

create policy items_admin_all on public.items for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy items_own_read  on public.items for select to authenticated using (client_id::text = public.my_client_id());
create policy items_own_ins   on public.items for insert to authenticated with check (client_id::text = public.my_client_id());
create policy items_own_upd   on public.items for update to authenticated using (client_id::text = public.my_client_id()) with check (client_id::text = public.my_client_id());

create policy parties_admin_all on public.parties for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy parties_own_read  on public.parties for select to authenticated using (client_id::text = public.my_client_id());
create policy parties_own_ins   on public.parties for insert to authenticated with check (client_id::text = public.my_client_id());
create policy parties_own_upd   on public.parties for update to authenticated using (client_id::text = public.my_client_id()) with check (client_id::text = public.my_client_id());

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

-- ---------- 6. Make YOURSELF the Super Admin ----------
-- 1) Supabase → Authentication → Users → "Add user" → your email + strong password, tick "Auto Confirm User".
-- 2) Replace the email below and run this line:
-- insert into public.profiles (user_id, role, login_id)
--   select id, 'admin', 'admin' from auth.users where email = 'you@preeimport.com'
--   on conflict (user_id) do update set role = 'admin';

-- ---------- 7. Recommended Auth settings (Dashboard → Authentication) ----------
-- • Sign In / Providers → Email: turn OFF "Allow new users to sign up" (only you create logins)
-- • Realtime: Database → Publications → supabase_realtime → enable "bills" for live bill refresh
