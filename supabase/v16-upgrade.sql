-- =====================================================================
-- Pree Khata — v16 upgrade (run ONCE in Supabase → SQL Editor, after v15)
--   Password Manager: a locked (AES-256-GCM, server-key) copy of every password set for a shop
--   OWNER or STAFF login from now on. Only the server (service role) can read this table —
--   no browser, not even a Super Admin browser, can query it directly; the Super Admin sees a
--   password only through /api/admin (logged: who opened it and when).
--   Super Admin passwords are never kept. Changes no existing data.
-- =====================================================================
create table if not exists public.pk_pw_vault (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  client_id  text,
  role       text not null check (role in ('client', 'staff')),
  login_id   text,
  enc        text not null,
  set_at     timestamptz not null default now(),
  set_by     text,
  viewed_at  timestamptz,
  viewed_by  text,
  views      int not null default 0
);
alter table public.pk_pw_vault enable row level security;          -- no policies → closed to every browser
revoke all on public.pk_pw_vault from anon, authenticated;
grant select, insert, update, delete on public.pk_pw_vault to service_role;

select 'v16 upgrade done' as status,
  (select count(*) from pg_tables t where t.schemaname = 'public' and not t.rowsecurity) as tables_without_rls;
