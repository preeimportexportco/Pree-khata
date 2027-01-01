-- =====================================================================
-- Pree Khata v29 — undo a wrong supplier payment
-- Safe to re-run. Inserts NO data. Changes no existing function.
--   pk_undo_supplier_payment(p_client, p_id): removes one "Supplier ko diya" entry —
--   the purchase bill's paid amount goes down again, the supplier's due goes up again.
--   Shop owner / admin only (not staff).
-- =====================================================================

create or replace function public.pk_undo_supplier_payment(p_client text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_pay public.supplier_payments; v_p public.purchases; v_paid numeric; v_after record;
begin
  if not public.pk_can_manage(p_client) then raise exception 'Sirf shop owner ya admin payment hata sakta hai' using errcode = '42501'; end if;
  select * into v_pay from public.supplier_payments where id = p_id and client_id::text = p_client for update;
  if not found then raise exception 'Payment nahi mila (shayad pehle hi hat gaya)'; end if;
  if v_pay.purchase_id is not null then
    select * into v_p from public.purchases where id = v_pay.purchase_id for update;
    if found then
      v_paid := greatest(0, round(v_p.paid - v_pay.amount, 2));
      update public.purchases set paid = v_paid,
             payment_status = case when v_paid >= total - 0.01 and total > 0 then 'paid' when v_paid > 0 then 'partial' else 'unpaid' end
       where id = v_p.id;
    end if;
  end if;
  if v_pay.supplier_id is not null then perform public.pk_supplier_due(v_pay.supplier_id, v_pay.currency, v_pay.amount); end if;
  delete from public.supplier_payments where id = v_pay.id;
  select due_inr, due_cny into v_after from public.suppliers where id = v_pay.supplier_id;
  return jsonb_build_object('removed', v_pay.amount, 'currency', v_pay.currency, 'supplier_name', v_pay.supplier_name,
                            'ref_no', v_p.ref_no, 'due_inr', coalesce(v_after.due_inr, 0), 'due_cny', coalesce(v_after.due_cny, 0));
end $$;

revoke all on function public.pk_undo_supplier_payment(text, uuid) from public, anon;
grant execute on function public.pk_undo_supplier_payment(text, uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
