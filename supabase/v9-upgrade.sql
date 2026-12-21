-- =====================================================================
-- Pree Bolta Sunta Khata — v9 upgrade (run ONCE in Supabase → SQL Editor, after v8-upgrade.sql)
-- Safe to run again: every step checks first. Adds NO demo / dummy data. Changes NO business data.
--   1. Doctor: full checkup (pk_doctor_scan) + safe one-click repairs (pk_doctor_repair)
--   2. Error log: errors from every phone / laptop + server errors, grouped (pk_error_log)
--   3. Checkup history (pk_doctor_runs)
--   4. Request limiter shared by all servers (pk_rate / pk_rate_hit)
--   5. Security tightening: no TRUNCATE / anonymous writes, money functions server-only
-- All new tables and functions are SERVER-ONLY (service key). Browsers cannot read or call them.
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
