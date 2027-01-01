-- =====================================================================
-- Pree Khata v28 — payments with a date (money received / paid on an earlier day)
-- Safe to re-run. Inserts NO data. Changes no existing function.
--   pk_record_payment_on(...)  = pk_record_payment + the day it was received
--   pk_pay_supplier_on(...)    = pk_pay_supplier   + the day it was paid
-- Only today or a past day (never a future day). Time = the time of entry (IST).
-- =====================================================================

create or replace function public.pk_when_on(p_date date) returns timestamptz
language plpgsql stable set search_path = public as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if p_date is null or p_date = v_today then return now(); end if;
  if p_date > v_today then raise exception 'Aage ki date nahi chalegi — aaj ya pehle ki date chuniye'; end if;
  if p_date < v_today - 3650 then raise exception 'Date bahut purani hai'; end if;
  return (p_date + (now() at time zone 'Asia/Kolkata')::time) at time zone 'Asia/Kolkata';
end $$;

/* Sale side: "Payment mila" on a chosen day. Same checks and effects as pk_record_payment. */
create or replace function public.pk_record_payment_on(p_client text, p_invoice text, p_party_name text, p_amount numeric,
                                                       p_mode text default 'cash', p_note text default null, p_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_at timestamptz := public.pk_when_on(p_date); v_res jsonb;
begin
  v_res := public.pk_record_payment(p_client, p_invoice, p_party_name, p_amount, p_mode, p_note);
  if v_at <> now() then
    -- the row(s) this call just wrote carry this transaction's now() — move them to the chosen day
    update public.payments set created_at = v_at
     where client_id::text = p_client and created_at = now() and amount = p_amount
       and lower(trim(party_name)) = lower(trim(coalesce(nullif(p_party_name, ''), party_name)));
  end if;
  return v_res || jsonb_build_object('paid_on', to_char(v_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD'));
end $$;

/* Purchase side: "Supplier ko diya" on a chosen day. Same checks and effects as pk_pay_supplier. */
create or replace function public.pk_pay_supplier_on(p_client text, p_supplier text, p_amount numeric, p_currency text default 'INR',
                                                     p_mode text default 'cash', p_note text default null, p_purchase bigint default null, p_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_at timestamptz := public.pk_when_on(p_date); v_res jsonb;
begin
  v_res := public.pk_pay_supplier(p_client, p_supplier, p_amount, p_currency, p_mode, p_note, p_purchase);
  if v_at <> now() then
    update public.supplier_payments set created_at = v_at where client_id::text = p_client and created_at = now();
  end if;
  return v_res || jsonb_build_object('paid_on', to_char(v_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD'));
end $$;

revoke all on function public.pk_when_on(date) from public, anon, authenticated;
revoke all on function public.pk_record_payment_on(text, text, text, numeric, text, text, date),
  public.pk_pay_supplier_on(text, text, numeric, text, text, text, bigint, date) from public, anon;
grant execute on function public.pk_record_payment_on(text, text, text, numeric, text, text, date),
  public.pk_pay_supplier_on(text, text, numeric, text, text, text, bigint, date) to authenticated, service_role;

notify pgrst, 'reload schema';
