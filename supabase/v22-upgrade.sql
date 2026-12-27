-- Pree Khata v22 — phone notifications (Web Push) · build 37
-- • pk_push_subs : one row per phone / computer that tapped "Allow notifications"
-- • pk_push_log  : every notification sent (Super Admin history) + one-time keys so nothing is sent twice
-- • pk_push_conf : the signing keys (made by the server itself, private key locked) + automatic on/off switches
-- Only the server (service role) can read or write these tables — never the browser.
-- Safe to run more than once.

create table if not exists public.pk_push_subs (
  id          bigserial primary key,
  user_id     uuid not null,
  client_id   text,
  role        text,
  user_name   text,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  device      text,
  created_at  timestamptz not null default now(),
  last_ok     timestamptz,
  fails       int not null default 0
);
create index if not exists pk_push_subs_client on public.pk_push_subs (client_id);
create index if not exists pk_push_subs_user on public.pk_push_subs (user_id);

create table if not exists public.pk_push_log (
  id          bigserial primary key,
  kind        text not null,                -- custom / update / wallet / plan / staff_bill / test
  client_id   text,                         -- null = all shops
  title       text,
  body        text,
  url         text,
  dedupe_key  text unique,                  -- e.g. wallet:12:2026-12-27 → sent once
  sent        int not null default 0,
  failed      int not null default 0,
  by_name     text,
  created_at  timestamptz not null default now()
);
create index if not exists pk_push_log_at on public.pk_push_log (created_at desc);

create table if not exists public.pk_push_conf (
  id              int primary key default 1 check (id = 1),
  public_key      text,
  private_sealed  text,
  auto_update     boolean not null default true,
  auto_wallet     boolean not null default true,
  auto_plan       boolean not null default true,
  auto_staff_bill boolean not null default true,
  last_build      text,
  last_update_at  timestamptz,
  daily_run       date,
  updated_at      timestamptz not null default now()
);
insert into public.pk_push_conf (id) values (1) on conflict (id) do nothing;

alter table public.pk_push_subs enable row level security;
alter table public.pk_push_log  enable row level security;
alter table public.pk_push_conf enable row level security;
-- no policies → the browser (anon / authenticated) can never read them
do $$ begin
  revoke all on public.pk_push_subs, public.pk_push_log, public.pk_push_conf from anon, authenticated;
exception when others then null; end $$;
grant all on public.pk_push_subs, public.pk_push_log, public.pk_push_conf to service_role;
grant usage, select on sequence public.pk_push_subs_id_seq, public.pk_push_log_id_seq to service_role;

select 'v22 ok' as result,
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('pk_push_subs', 'pk_push_log', 'pk_push_conf')) as tables_ready;
