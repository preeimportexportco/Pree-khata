-- =====================================================================
-- Pree Khata — v26 upgrade (build 50) · FIXED price per instruction
--   • clients.ai_price_mode  'fixed' = fixed ₹ per instruction (+GST)  ·  'cost' = old way (AI cost + service + GST)
--   • clients.ai_rate_voice  ₹ per voice → text step (before GST)
--   • clients.ai_rate_cmd    ₹ per command (typed, spoken-then-understood, or understood without AI) (before GST)
--   • Each step is charged separately: a voice command = voice → text (voice rate) + understanding (command rate).
--   • Commands understood WITHOUT AI (offline reader) are charged the command rate too (AI cost ₹0 → all profit).
--   • Every charge is kept in pk_ai_usage: real AI cost · what the client paid · GST — the Super Admin sees the profit.
--   • ALL existing shops → fixed ₹0.35 voice + ₹0.35 command + their GST (18% default); chat + voice charging ON.
--   Safe to run more than once (the switch-over of existing shops runs only the first time).
-- =====================================================================
alter table public.clients
  add column if not exists ai_price_mode text,
  add column if not exists ai_rate_voice numeric,
  add column if not exists ai_rate_cmd   numeric;

do $$ begin
  -- first run only: every existing shop → fixed ₹0.35 per step, chat + voice charging ON
  if exists (select 1 from public.clients where ai_price_mode is null) then
    update public.clients set ai_price_mode = 'fixed', ai_rate_voice = 0.35, ai_rate_cmd = 0.35,
      ai_charge_chat = true, ai_charge_voice = true, ai_gst = coalesce(ai_gst, 18)
    where ai_price_mode is null;
  end if;
end $$;
alter table public.clients alter column ai_price_mode set default 'fixed';
alter table public.clients alter column ai_rate_voice set default 0.35;
alter table public.clients alter column ai_rate_cmd   set default 0.35;
alter table public.clients alter column ai_charge_voice set default true;
update public.clients set ai_price_mode = 'fixed' where ai_price_mode is null;
alter table public.clients alter column ai_price_mode set not null;
alter table public.clients drop constraint if exists clients_ai_price_mode_check;
alter table public.clients add constraint clients_ai_price_mode_check check (ai_price_mode in ('fixed', 'cost'));

-- usage log: also 'command' (understood without AI) and 'speak'
alter table public.pk_ai_usage drop constraint if exists pk_ai_usage_kind_check;
alter table public.pk_ai_usage add constraint pk_ai_usage_kind_check check (kind in ('chat', 'transcribe', 'speak', 'command'));

/* charge one AI step.  fixed mode: voice rate / command rate (+GST) · cost mode: (token cost + service) + GST.
   Server only.  Never takes the wallet below ₹0. */
create or replace function public.pk_wallet_charge_tokens(p_client text, p_user uuid, p_by text, p_note text, p_kind text,
  p_token_inr numeric, p_usage_id bigint default null, p_meta jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c record; v_on boolean; v_fixed boolean; v_tok numeric; v_sv numeric; v_gst numeric; v_pre numeric; v_fee numeric; v_take numeric; v_bal numeric; v_ref text;
begin
  select * into c from public.clients where id::text = p_client for update;
  if not found then raise exception 'Shop not found'; end if;
  v_on := case when p_kind = 'transcribe' then coalesce(c.ai_charge_voice, false) else coalesce(c.ai_charge_chat, true) end;
  v_fixed := coalesce(c.ai_price_mode, 'fixed') = 'fixed';
  if v_fixed then
    v_tok := 0;
    v_sv  := case when not v_on then 0 when p_kind = 'transcribe' then coalesce(c.ai_rate_voice, 0.35) else coalesce(c.ai_rate_cmd, 0.35) end;
  else
    v_tok := case when v_on and coalesce(c.ai_token_on, true) then round(greatest(coalesce(p_token_inr, 0), 0), 6) else 0 end;
    v_sv  := case when v_on and coalesce(c.ai_service_on, true) then coalesce(c.ai_rate, 0.10) else 0 end;
  end if;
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
          coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('pre', v_pre, 'gst', v_gst, 'kind', p_kind, 'usage', p_usage_id, 'mode', case when v_fixed then 'fixed' else 'cost' end, 'v', 26))
  returning id::text into v_ref;
  if p_usage_id is not null then
    update public.pk_ai_usage set charged = true, charge_token_inr = v_tok, charge_service_inr = v_sv, charge_gst_pct = v_gst,
      charge_gst_inr = round(v_fee - v_pre, 4), charge_total_inr = v_take, charge_short_inr = round(v_fee - v_take, 4), txn_ref = v_ref
    where id = p_usage_id;
  end if;
  return jsonb_build_object('fee', v_take, 'due', v_fee, 'balance', v_bal, 'token', v_tok, 'service', v_sv, 'gst', v_gst, 'txn', v_ref, 'mode', case when v_fixed then 'fixed' else 'cost' end);
end $$;
revoke all on function public.pk_wallet_charge_tokens(text, uuid, text, text, text, numeric, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.pk_wallet_charge_tokens(text, uuid, text, text, text, numeric, bigint, jsonb) to service_role;

/* a command understood WITHOUT AI (offline reader) → command rate + GST (fixed mode only).
   Logged in pk_ai_usage with AI cost ₹0.  Wallet empty → the command still works; the unpaid amount is kept as "short". */
create or replace function public.pk_wallet_charge_command(p_client text, p_user uuid, p_by text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c record; v_sv numeric; v_gst numeric; v_fee numeric; v_take numeric; v_bal numeric; v_ref text; v_id bigint;
begin
  select * into c from public.clients where id::text = p_client for update;
  if not found then raise exception 'Shop not found'; end if;
  if coalesce(c.ai_price_mode, 'fixed') <> 'fixed' or not coalesce(c.ai_charge_chat, true) then
    return jsonb_build_object('fee', 0, 'balance', c.wallet_balance, 'off', true);
  end if;
  v_sv  := coalesce(c.ai_rate_cmd, 0.35);
  v_gst := coalesce(c.ai_gst, 18);
  v_fee := round(v_sv * (1 + v_gst / 100), 4);
  insert into public.pk_ai_usage (client_id, user_id, kind, model, cost_inr, free, user_name, note)
  values (p_client, p_user, 'command', 'Offline (no AI)', 0, false, left(p_by, 60), left(coalesce(p_note, 'Command'), 120))
  returning id into v_id;
  if v_fee <= 0 then return jsonb_build_object('fee', 0, 'balance', c.wallet_balance); end if;
  v_take := least(v_fee, greatest(coalesce(c.wallet_balance, 0), 0));
  if v_take > 0 then
    update public.clients set wallet_balance = round(wallet_balance - v_take, 4) where id = c.id returning wallet_balance into v_bal;
    insert into public.wallet_txns (client_id, kind, amount, balance_after, note, by_user, by_name, meta)
    values (p_client, 'ai', -v_take, v_bal, left('Command: ' || coalesce(p_note, ''), 200), p_user, left(p_by, 60),
            jsonb_build_object('pre', v_sv, 'gst', v_gst, 'kind', 'command', 'usage', v_id, 'mode', 'fixed', 'v', 26))
    returning id::text into v_ref;
  else v_bal := c.wallet_balance; end if;
  update public.pk_ai_usage set charged = v_take > 0, charge_service_inr = v_sv, charge_gst_pct = v_gst,
    charge_gst_inr = round(v_take - v_take / (1 + v_gst / 100), 4), charge_total_inr = v_take, charge_short_inr = round(v_fee - v_take, 4), txn_ref = v_ref
  where id = v_id;
  return jsonb_build_object('fee', v_take, 'due', v_fee, 'balance', v_bal, 'service', v_sv, 'gst', v_gst, 'txn', v_ref, 'mode', 'fixed');
end $$;
revoke all on function public.pk_wallet_charge_command(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.pk_wallet_charge_command(text, uuid, text, text) to service_role;   -- never callable from browsers

notify pgrst, 'reload schema';
select 'v26 ok' as result,
  (select count(*) from public.clients where ai_price_mode = 'fixed') as fixed_shops,
  (select count(*) from public.clients) as all_shops,
  (select string_agg(distinct ai_rate_voice::text || '/' || ai_rate_cmd::text, ', ') from public.clients) as rates;
