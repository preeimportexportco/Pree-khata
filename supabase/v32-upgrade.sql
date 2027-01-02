-- =====================================================================
-- Pree Khata v32 — a date on the manual sale bill (bill of an earlier day)
-- Safe to re-run. Inserts NO data. Changes no existing function.
--   pk_bill_date_new(p_client, p_invoice, p_date)
--   = moves a bill that was JUST saved (last 15 minutes, by the same login) to the chosen day,
--     together with the payment saved with it. Only today or a past day (never a future day).
--   Older bills keep using Edit bill (which has its own permission).
-- =====================================================================

create or replace function public.pk_bill_date_new(p_client text, p_invoice text, p_date date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_at timestamptz; v_n int; v_p int;
begin
  if not public.pk_can_act(p_client) then raise exception 'Not allowed for this shop' using errcode = '42501'; end if;
  if nullif(trim(p_invoice), '') is null then raise exception 'Bill number nahi mila'; end if;
  v_at := public.pk_when_on(p_date);                    -- no future day, not older than 10 years
  update public.bills set sale_date = p_date, created_at = v_at
   where client_id::text = p_client and invoice_no = p_invoice
     and created_at > now() - interval '15 minutes'
     and (created_by_user_id is null or created_by_user_id = auth.uid());
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'Bill ki date sirf abhi bane bill par lagti hai — purane bill ke liye Edit bill kholiye'; end if;
  update public.payments set created_at = v_at
   where client_id::text = p_client and invoice_no = p_invoice
     and created_at > now() - interval '15 minutes'
     and (created_by_user_id is null or created_by_user_id = auth.uid());
  get diagnostics v_p = row_count;
  return jsonb_build_object('invoice_no', p_invoice, 'sale_date', p_date, 'lines', v_n, 'payments', v_p);
end $$;

revoke all on function public.pk_bill_date_new(text, text, date) from public, anon;
grant execute on function public.pk_bill_date_new(text, text, date) to authenticated, service_role;

notify pgrst, 'reload schema';
