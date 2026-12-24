-- =====================================================================
-- Pree Khata — v17 upgrade (run ONCE in Supabase → SQL Editor, after v16)
--   Custom bill number on a NEW bill + the series continues from it.
--   pk_rename_invoice(): right after a bill is saved, by the same person, within 10 minutes,
--   the bill gets the number the shop typed (1–16 letters/digits, - and /, must be new).
--   If the number ends in digits (GT-125, INV/24/050) the shop's automatic series moves on from it:
--   next bill without a typed number = GT-126 / INV/24/051. Otherwise only this bill changes.
--   The automatic number the bill first got is freed (no gap). Old bills: Live Bills → Edit (unchanged).
--   Also: pk_invoice_text no longer cuts long numbers (pad 3 at 1000 gave "100"; now "1000").
--   Changes no existing data.
-- =====================================================================
create or replace function public.pk_invoice_text(p_prefix text, p_pad int, p_seq int) returns text
language sql immutable as $$
  select coalesce(p_prefix, '') || case when length(p_seq::text) >= greatest(coalesce(p_pad, 4), 1) then p_seq::text
                                        else lpad(p_seq::text, greatest(coalesce(p_pad, 4), 1), '0') end $$;

create or replace function public.pk_rename_invoice(p_client text, p_old text, p_new text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_new text := upper(trim(coalesce(p_new, ''))); v_old text := trim(coalesce(p_old, ''));
  v_n int; v_ok int; v_prefix text; v_digits text; v_seq int; v_series boolean := false;
begin
  if not public.pk_can_act(p_client) then raise exception 'Not allowed for this shop' using errcode = '42501'; end if;
  if v_new !~ '^[A-Z0-9/-]{1,16}$' then raise exception 'Bill number: 1–16 akshar — sirf A-Z, 0-9, - aur /' using errcode = '22023'; end if;
  perform 1 from public.clients where id::text = p_client for update;          -- same lock as a new sale → no clash
  if not found then raise exception 'Shop not found'; end if;
  -- "just saved": made by this user in the last 10 minutes (created_at; sale_date where there is no created_at), no E-Way Bill
  select count(*), count(*) filter (where b.created_by_user_id = auth.uid() and coalesce(b.eway_bill_no, '') = ''
      and coalesce(to_jsonb(b)->>'created_at', to_jsonb(b)->>'sale_date')::timestamptz > now() - interval '10 minutes')
    into v_n, v_ok from public.bills b where b.client_id::text = p_client and b.invoice_no = v_old;
  if v_n = 0 then raise exception 'Bill % nahi mila', v_old; end if;
  if v_ok <> v_n then raise exception 'Yeh bill abhi aapne nahi banaya — Live Bills → Edit se number badaliye' using errcode = '42501'; end if;
  if v_new = upper(v_old) then return jsonb_build_object('invoice_no', v_old, 'same', true); end if;
  if exists (select 1 from public.bills where client_id::text = p_client and upper(invoice_no) = v_new)
     or exists (select 1 from public.pk_invoice_retired where client_id = p_client and upper(invoice_no) = v_new) then
    raise exception 'Bill number % pehle se use ho chuka hai — doosra number daaliye', v_new using errcode = '23505';
  end if;
  -- the series continues from a number that ends in digits
  v_digits := substring(v_new from '([0-9]{1,8})$');
  v_prefix := left(v_new, length(v_new) - coalesce(length(v_digits), 0));
  if v_digits is not null and length(v_prefix) <= 12 and v_digits::int >= 1 and length(v_new) - length(v_prefix) = length(v_digits) then
    v_series := true; v_seq := v_digits::int;
    if exists (select 1 from public.bills where client_id::text = p_client and invoice_seq = v_seq and invoice_no <> v_old)
       or exists (select 1 from public.pk_invoice_retired where client_id = p_client and seq = v_seq) then v_seq := null; end if;
  end if;
  update public.bills set invoice_no = v_new, invoice_seq = v_seq where client_id::text = p_client and invoice_no = v_old;
  update public.payments set invoice_no = v_new where client_id::text = p_client and invoice_no = v_old;
  if v_series then
    update public.clients set invoice_prefix = v_prefix, invoice_pad = length(v_digits), invoice_start = v_digits::int + 1 where id::text = p_client;
  end if;
  return jsonb_build_object('invoice_no', v_new, 'old', v_old, 'series', v_series, 'next', (public.pk_next_invoice(p_client))->>'invoice_no');
end $$;
revoke all on function public.pk_rename_invoice(text, text, text) from public, anon;
grant execute on function public.pk_rename_invoice(text, text, text) to authenticated;

notify pgrst, 'reload schema';
select 'v17 upgrade done' as status;
