-- =====================================================================
-- Pree Bolta Sunta Khata — v8 upgrade (run ONCE in Supabase → SQL Editor, after v7-upgrade.sql)
-- Safe to run again: every step checks first. Adds NO demo / dummy data.
--   1. AI Speaking (voice replies): master ON/OFF, default charge + GST, Hindi login greeting
--   2. Per client: Speaking ON/OFF, own speaking charge, AI chat & mic ON/OFF
--   3. Wallet: new ledger kind 'speak' + server-only charge function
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
