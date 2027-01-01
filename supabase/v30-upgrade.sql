-- =====================================================================
-- Pree Khata v30 — natural (Sarvam) voice charges the shop's own speaking fee
-- Safe to re-run. Inserts NO data.
--   pk_wallet_charge_speak(…, p_premium): a shop with its own "₹ / spoken reply" (clients.speak_rate)
--   now pays that rate for the natural voice too; shops without one pay the default
--   natural-voice rate (app_settings.speak_premium_rate) as before. Phone-voice replies: unchanged.
-- =====================================================================
create or replace function public.pk_wallet_charge_speak(p_client text, p_user uuid, p_by text, p_note text default null, p_premium boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c record; s record; v_fee numeric; v_bal numeric;
begin
  select * into s from public.app_settings where id = 1;
  if not coalesce(s.speak_enabled, false) then raise exception 'SPEAK_OFF' using errcode = 'P0001'; end if;
  select * into c from public.clients where id::text = p_client for update;
  if not found then raise exception 'Shop not found'; end if;
  if c.speak_enabled is false then raise exception 'SPEAK_OFF' using errcode = 'P0001'; end if;
  v_fee := round((case when p_premium then coalesce(c.speak_rate, s.speak_premium_rate, 0.10)
                       else coalesce(c.speak_rate, s.speak_rate, 0.05) end) * (1 + coalesce(s.speak_gst, 18) / 100), 4);
  if v_fee <= 0 then return jsonb_build_object('fee', 0, 'balance', c.wallet_balance); end if;
  if coalesce(c.wallet_balance, 0) < v_fee then raise exception 'WALLET_EMPTY' using errcode = 'P0001'; end if;
  update public.clients set wallet_balance = round(wallet_balance - v_fee, 4) where id = c.id returning wallet_balance into v_bal;
  insert into public.wallet_txns (client_id, kind, amount, balance_after, note, by_user, by_name)
  values (p_client, 'speak', -v_fee, v_bal, left(coalesce(p_note, 'AI speaking'), 200), p_user, left(p_by, 60));
  return jsonb_build_object('fee', v_fee, 'balance', v_bal);
end $$;
revoke all on function public.pk_wallet_charge_speak(text, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.pk_wallet_charge_speak(text, uuid, text, text, boolean) to service_role;
notify pgrst, 'reload schema';
