-- =====================================================================
-- Pree Khata — v14 upgrade (run ONCE in Supabase → SQL Editor, after v13)
--   AI Fee by TOKENS (official Gemini price list):
--   • pk_ai_prices   — Google's official price per model, by date (Super Admin edits it)
--   • pk_ai_usage    — every Gemini call now also keeps: $ cost, rates used, cached tokens, who,
--                      and what the client was charged (token part · service part · GST · total)
--   • clients        — 4 switches per shop: chat charge · voice charge · token part · service part
--   • pk_wallet_charge_tokens() — server-only: charge = (token cost + service) + GST, never below ₹0
--   Changes no existing data. Old fixed "Gemini charge ₹/message" is no longer used for new messages.
-- =====================================================================
create table if not exists public.pk_ai_prices (
  model      text not null,
  from_date  date not null default date '2000-01-01',
  in_usd     numeric not null,              -- $ per 1M input tokens (text / image / video)
  audio_usd  numeric not null,              -- $ per 1M input tokens (audio)
  out_usd    numeric not null,              -- $ per 1M output tokens (answer + thinking)
  cache_usd  numeric not null default 0,    -- $ per 1M cached input tokens
  note       text,
  updated_at timestamptz not null default now(),
  primary key (model, from_date)
);
-- Official list (ai.google.dev/gemini-api/docs/pricing · Standard paid tier · checked 23 Dec 2026)
insert into public.pk_ai_prices (model, from_date, in_usd, audio_usd, out_usd, cache_usd, note) values
  ('gemini-3.6-flash',      date '2000-01-01', 0.75, 0.75, 3.75, 0.075, 'Intro price till 31 Dec 2026'),
  ('gemini-3.6-flash',      date '2027-01-01', 1.50, 1.50, 7.50, 0.15,  'Standard price from 1 Jan 2027'),
  ('gemini-3.8-flash',      date '2000-01-01', 0.75, 0.75, 3.75, 0.075, 'Intro price till 31 Dec 2026'),
  ('gemini-3.8-flash',      date '2027-01-01', 1.50, 1.50, 7.50, 0.15,  'Standard price from 1 Jan 2027'),
  ('gemini-3.7-flash',      date '2000-01-01', 0.75, 0.75, 3.75, 0.075, 'Intro price till 31 Dec 2026'),
  ('gemini-3.7-flash',      date '2027-01-01', 1.50, 1.50, 7.50, 0.15,  'Standard price from 1 Jan 2027'),
  ('gemini-3.5-flash',      date '2000-01-01', 1.50, 1.50, 9.00, 0.15,  null),
  ('gemini-3.1-flash-lite', date '2000-01-01', 0.25, 0.50, 1.50, 0.025, null),
  ('gemini-2.5-flash',      date '2000-01-01', 0.30, 1.00, 2.50, 0.03,  null),
  ('gemini-2.5-flash-lite', date '2000-01-01', 0.10, 0.30, 0.40, 0.01,  null)
on conflict (model, from_date) do nothing;
alter table public.pk_ai_prices enable row level security;
drop policy if exists ai_prices_admin on public.pk_ai_prices;
create policy ai_prices_admin on public.pk_ai_prices for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.pk_ai_prices from anon;
grant select, insert, update, delete on public.pk_ai_prices to authenticated;   -- RLS: Super Admin only
grant select, insert, update, delete on public.pk_ai_prices to service_role;

alter table public.pk_ai_usage
  add column if not exists cached_tokens      int     not null default 0,
  add column if not exists cost_usd           numeric not null default 0,
  add column if not exists rate_in            numeric,
  add column if not exists rate_audio         numeric,
  add column if not exists rate_out           numeric,
  add column if not exists rate_cache         numeric,
  add column if not exists usd_inr            numeric,
  add column if not exists user_name          text,
  add column if not exists note               text,
  add column if not exists charged            boolean not null default false,
  add column if not exists charge_token_inr   numeric not null default 0,
  add column if not exists charge_service_inr numeric not null default 0,
  add column if not exists charge_gst_pct     numeric not null default 0,
  add column if not exists charge_gst_inr     numeric not null default 0,
  add column if not exists charge_total_inr   numeric not null default 0,
  add column if not exists charge_short_inr   numeric not null default 0,   -- wallet ran out mid-message
  add column if not exists txn_ref            text;

alter table public.clients
  add column if not exists ai_charge_chat  boolean not null default true,    -- charge AI chat messages
  add column if not exists ai_charge_voice boolean not null default false,   -- charge mic → text
  add column if not exists ai_token_on     boolean not null default true,    -- include Gemini token cost
  add column if not exists ai_service_on   boolean not null default true;    -- include service charge

/* charge one Gemini call: (token cost + service) + GST.  Server only.  Never takes the wallet below ₹0. */
create or replace function public.pk_wallet_charge_tokens(p_client text, p_user uuid, p_by text, p_note text, p_kind text,
  p_token_inr numeric, p_usage_id bigint default null, p_meta jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c record; v_on boolean; v_tok numeric; v_sv numeric; v_gst numeric; v_pre numeric; v_fee numeric; v_take numeric; v_bal numeric; v_ref text;
begin
  select * into c from public.clients where id::text = p_client for update;
  if not found then raise exception 'Shop not found'; end if;
  v_on := case when p_kind = 'transcribe' then coalesce(c.ai_charge_voice, false) else coalesce(c.ai_charge_chat, true) end;
  v_tok := case when v_on and coalesce(c.ai_token_on, true) then round(greatest(coalesce(p_token_inr, 0), 0), 6) else 0 end;
  v_sv  := case when v_on and coalesce(c.ai_service_on, true) then coalesce(c.ai_rate, 0.10) else 0 end;
  v_gst := coalesce(c.ai_gst, 18);
  v_pre := v_tok + v_sv;
  v_fee := round(v_pre * (1 + v_gst / 100), 4);
  if v_fee <= 0 then
    if p_usage_id is not null then update public.pk_ai_usage set charged = false where id = p_usage_id; end if;
    return jsonb_build_object('fee', 0, 'balance', c.wallet_balance, 'off', not v_on);
  end if;
  v_take := least(v_fee, greatest(coalesce(c.wallet_balance, 0), 0));
  if v_take <= 0 then raise exception 'WALLET_EMPTY' using errcode = 'P0001'; end if;
  update public.clients set wallet_balance = round(wallet_balance - v_take, 4) where id = c.id returning wallet_balance into v_bal;
  insert into public.wallet_txns (client_id, kind, amount, balance_after, note, by_user, by_name, meta)
  values (p_client, 'ai', -v_take, v_bal, left(coalesce(p_note, 'AI message'), 200), p_user, left(p_by, 60),
          coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('pre', v_pre, 'gst', v_gst, 'kind', p_kind, 'usage', p_usage_id, 'v', 14))
  returning id::text into v_ref;
  if p_usage_id is not null then
    update public.pk_ai_usage set charged = true, charge_token_inr = v_tok, charge_service_inr = v_sv, charge_gst_pct = v_gst,
      charge_gst_inr = round(v_fee - v_pre, 4), charge_total_inr = v_take, charge_short_inr = round(v_fee - v_take, 4), txn_ref = v_ref
    where id = p_usage_id;
  end if;
  return jsonb_build_object('fee', v_take, 'due', v_fee, 'balance', v_bal, 'token', v_tok, 'service', v_sv, 'gst', v_gst, 'txn', v_ref);
end $$;
revoke all on function public.pk_wallet_charge_tokens(text, uuid, text, text, text, numeric, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.pk_wallet_charge_tokens(text, uuid, text, text, text, numeric, bigint, jsonb) to service_role;   -- never callable from browsers

select 'v14 upgrade done' as status, (select count(*) from public.pk_ai_prices) as price_rows,
  (select count(*) from pg_tables t where t.schemaname = 'public' and not t.rowsecurity) as tables_without_rls;
