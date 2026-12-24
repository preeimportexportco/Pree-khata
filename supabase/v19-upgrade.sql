-- =====================================================================
-- Pree Khata — v19 upgrade (run ONCE in Supabase → SQL Editor, after v18)
--   Invoice series takes ANY format the shop writes:
--     K/Bag/508 · 508/24-25 · INV 2024 #0012 · Bill-12-A · 2024-25/0001 …
--   The counting number can be anywhere: text BEFORE it (prefix) + number + text AFTER it (suffix).
--   New column clients.invoice_suffix ('' for every shop now → nothing changes until a shop sets one).
--   Bill numbers keep exactly what was typed (letters, spaces, symbols), up to 30 characters.
--   Changes no existing data.
-- =====================================================================
alter table public.clients add column if not exists invoice_suffix text not null default '';

-- next number = prefix + number + suffix (only this one line of pk_next_invoice changes)
do $do$
declare d text; o text := $q$v_no := public.pk_invoice_text(coalesce(c.invoice_prefix, public.pk_initials(c.business_name) || '-'), c.invoice_pad, n);$q$;
begin
  d := pg_get_functiondef('public.pk_next_invoice(text)'::regprocedure);
  if position(o in d) = 0 then
    if position('invoice_suffix' in d) > 0 then return; end if;     -- already done
    raise exception 'pk_next_invoice is different from expected — not changed';
  end if;
  execute replace(d, o, $q$v_no := public.pk_invoice_text(coalesce(c.invoice_prefix, public.pk_initials(c.business_name) || '-'), c.invoice_pad, n) || coalesce(c.invoice_suffix, '');$q$);
end $do$;

-- bill edit form: keep the number as typed (no forced capitals), any characters up to 30
do $do$
declare d text;
  o1 text := $q$v_new_no := coalesce(nullif(upper(trim(p_data->>'invoice_no')), ''), v_old_no);$q$;
  o2 text := $q$if v_new_no !~ '^[A-Z0-9/_.-]{1,30}$' then raise exception 'Invoice number mein sirf letters, numbers aur - / _ . (max 30)'; end if;$q$;
begin
  d := pg_get_functiondef('public.pk_edit_bill(text,text,text,jsonb)'::regprocedure);
  if position(o1 in d) = 0 or position(o2 in d) = 0 then
    if position('[[:cntrl:]]' in d) > 0 then return; end if;          -- already done
    raise exception 'pk_edit_bill is different from expected — not changed';
  end if;
  execute replace(replace(d, o1, $q$v_new_no := coalesce(nullif(trim(p_data->>'invoice_no'), ''), v_old_no);$q$),
                  o2, $q$if length(v_new_no) > 30 or v_new_no ~ '[[:cntrl:]]' then raise exception 'Invoice number 30 akshar tak ho sakta hai'; end if;$q$);
end $do$;

-- Access → Invoice series: prefix + digits + start + suffix
create or replace function public.pk_set_invoice_format(p_client text, p_prefix text, p_pad int, p_start int, p_suffix text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_prefix text := ltrim(coalesce(p_prefix, '')); v_suffix text := rtrim(coalesce(p_suffix, ''));
begin
  if not public.pk_can_manage(p_client) then raise exception 'Sirf shop owner ya admin invoice series badal sakta hai' using errcode = '42501'; end if;
  if length(v_prefix) > 20 or v_prefix ~ '[[:cntrl:]]' then raise exception 'Number se pehle ka hissa 20 akshar tak'; end if;
  if length(v_suffix) > 20 or v_suffix ~ '[[:cntrl:]]' then raise exception 'Number ke baad ka hissa 20 akshar tak'; end if;
  if coalesce(p_pad, 0) not between 1 and 8 then raise exception 'Digits 1 se 8 ke beech'; end if;
  if coalesce(p_start, 0) < 1 then raise exception 'Series 1 ya usse upar se shuru hogi'; end if;
  if length(v_prefix) + greatest(p_pad, length(p_start::text)) + length(v_suffix) > 30 then raise exception 'Poora bill number 30 akshar tak ho sakta hai'; end if;
  update public.clients set invoice_prefix = v_prefix, invoice_pad = p_pad, invoice_start = p_start, invoice_suffix = v_suffix where id::text = p_client;
  return public.pk_next_invoice(p_client);
end $$;
-- the old 4-box call keeps the shop's current suffix
create or replace function public.pk_set_invoice_format(p_client text, p_prefix text, p_pad int, p_start int)
returns jsonb language sql security definer set search_path = public as $$
  select public.pk_set_invoice_format(p_client, p_prefix, p_pad, p_start, (select coalesce(invoice_suffix, '') from public.clients where id::text = p_client));
$$;
revoke all on function public.pk_set_invoice_format(text, text, int, int, text) from public, anon;
grant execute on function public.pk_set_invoice_format(text, text, int, int, text) to authenticated, service_role;

-- new bill with the shop's own number: any format; the series continues from it
-- (counting number = the longest group of digits; if two are equally long, the last one)
create or replace function public.pk_rename_invoice(p_client text, p_old text, p_new text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_new text := trim(coalesce(p_new, '')); v_old text := trim(coalesce(p_old, ''));
  v_n int; v_ok int; v_prefix text; v_suffix text; v_digits text; v_seq int; v_series boolean := false;
  i int := 1; v_p int; v_g text; v_bp int := 0; v_bg text;
begin
  if not public.pk_can_act(p_client) then raise exception 'Not allowed for this shop' using errcode = '42501'; end if;
  if v_new = '' or length(v_new) > 30 or v_new ~ '[[:cntrl:]]' then raise exception 'Bill number 1–30 akshar ka ho sakta hai' using errcode = '22023'; end if;
  perform 1 from public.clients where id::text = p_client for update;          -- same lock as a new sale → no clash
  if not found then raise exception 'Shop not found'; end if;
  -- "just saved": made by this user in the last 10 minutes (created_at; sale_date where there is no created_at), no E-Way Bill
  select count(*), count(*) filter (where b.created_by_user_id = auth.uid() and coalesce(b.eway_bill_no, '') = ''
      and coalesce(to_jsonb(b)->>'created_at', to_jsonb(b)->>'sale_date')::timestamptz > now() - interval '10 minutes')
    into v_n, v_ok from public.bills b where b.client_id::text = p_client and b.invoice_no = v_old;
  if v_n = 0 then raise exception 'Bill % nahi mila', v_old; end if;
  if v_ok <> v_n then raise exception 'Yeh bill abhi aapne nahi banaya — Live Bills → Edit se number badaliye' using errcode = '42501'; end if;
  if v_new = v_old then return jsonb_build_object('invoice_no', v_old, 'same', true); end if;
  if exists (select 1 from public.bills where client_id::text = p_client and upper(invoice_no) = upper(v_new) and invoice_no <> v_old)
     or exists (select 1 from public.pk_invoice_retired where client_id = p_client and upper(invoice_no) = upper(v_new)) then
    raise exception 'Bill number % pehle se use ho chuka hai — doosra number daaliye', v_new using errcode = '23505';
  end if;
  loop
    v_p := regexp_instr(v_new, '[0-9]+', 1, i); exit when v_p = 0;
    v_g := regexp_substr(v_new, '[0-9]+', 1, i);
    if length(v_g) <= 8 and length(v_g) >= coalesce(length(v_bg), 0) then v_bp := v_p; v_bg := v_g; end if;
    i := i + 1;
  end loop;
  if v_bg is not null and v_bg::int >= 1 then
    v_prefix := left(v_new, v_bp - 1); v_suffix := substr(v_new, v_bp + length(v_bg));
    if length(v_prefix) <= 20 and length(v_suffix) <= 20 then
      v_series := true; v_digits := v_bg; v_seq := v_digits::int;
      if exists (select 1 from public.bills where client_id::text = p_client and invoice_seq = v_seq and invoice_no <> v_old)
         or exists (select 1 from public.pk_invoice_retired where client_id = p_client and seq = v_seq) then v_seq := null; end if;
    end if;
  end if;
  update public.bills set invoice_no = v_new, invoice_seq = v_seq where client_id::text = p_client and invoice_no = v_old;
  update public.payments set invoice_no = v_new where client_id::text = p_client and invoice_no = v_old;
  if v_series then
    update public.clients set invoice_prefix = v_prefix, invoice_pad = length(v_digits), invoice_start = v_digits::int + 1, invoice_suffix = v_suffix where id::text = p_client;
  end if;
  return jsonb_build_object('invoice_no', v_new, 'old', v_old, 'series', v_series, 'next', (public.pk_next_invoice(p_client))->>'invoice_no');
end $$;

notify pgrst, 'reload schema';
select 'v19 upgrade done' as status;
