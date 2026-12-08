-- =====================================================================
-- Pree Bolta Sunta Khata — v7 upgrade (run ONCE in Supabase → SQL Editor, after v6-upgrade.sql)
-- Safe to run again: every step checks first. Adds NO demo / dummy data.
--   1. Sign-In page: "Show Subscription Plans" toggle + public Sign-Up / plan request leads
--   2. Customer Support card (WhatsApp / phone / email / quote / ON-OFF) — edited by the Super Admin
--   3. Speed: indexes for items / parties / warehouses, and Row Level Security rules that are
--      checked ONCE per query instead of once per row (same rules, same names — only faster)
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
