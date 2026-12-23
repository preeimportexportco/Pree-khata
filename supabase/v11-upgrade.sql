-- =====================================================================
-- Pree Khata — v11 upgrade (run ONCE in Supabase → SQL Editor, after v10)
--   1. Staff approval: staff added by a shop owner waits for the Super Admin
--   2. AI Fee: client fee = Gemini charge + service charge + GST (all editable)
--      + the Super Admin's real Gemini cost per AI call (server-only, never shown to clients)
-- Safe to run again. Changes no existing data, rates or balances.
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
