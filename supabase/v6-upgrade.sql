-- =====================================================================
-- Pree Khata (Bolta Sunta Khata) — v6 upgrade
-- Run ONCE in Supabase → SQL Editor → New query → Run.  Safe to run again.
-- Adds: continuous invoice series + prefix, bill edit/delete rules + E-Way lock,
--       per-user bill permissions, device/session tracking + force logout,
--       Super Admin 2-step verification tables, protected emails,
--       monogram badges, 3 subscription plans, AI wallet.
-- Nothing is deleted. Old bills keep their old invoice numbers.
-- =====================================================================

-- ---------- 1. New columns ----------
alter table public.clients
  add column if not exists invoice_prefix text,                    -- e.g. 'GT-'  (GT-0001, GT-0002 …)
  add column if not exists invoice_pad    int     not null default 4,   -- digits: 4 → 0001
  add column if not exists invoice_start  int     not null default 1,   -- first number of the series
  add column if not exists monogram       text,                    -- 'GT' badge instead of a client logo
  add column if not exists plan_tier      text,                    -- null = auto by user count
  add column if not exists wallet_balance numeric not null default 0,
  add column if not exists ai_rate        numeric not null default 0.10,  -- ₹ per AI message (before GST)
  add column if not exists ai_gst         numeric not null default 18;
alter table public.bills    add column if not exists invoice_seq    int;   -- number inside the series (1, 2, 3 …)
alter table public.bills    add column if not exists transporter_id text;
alter table public.bills    add column if not exists vehicle_no     text;
alter table public.bills    add column if not exists transporter_name text;
create index if not exists bills_seq_idx on public.bills (client_id, invoice_seq);
alter table public.profiles add column if not exists can_edit_bills   boolean;   -- null = role default (owner ON, staff OFF)
alter table public.profiles add column if not exists can_delete_bills boolean;
alter table public.app_settings add column if not exists plans jsonb;

-- First letter of each word: 'Gupta Traders' → 'GT' (max 3 letters)
create or replace function public.pk_initials(p text) returns text
language sql immutable as $$
  select coalesce(nullif(upper(left(string_agg(left(t.w, 1), '' order by t.n), 3)), ''), 'PK')
  from regexp_split_to_table(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9 ]', ' ', 'g'), '\s+') with ordinality as t(w, n)
  where t.w <> '';
$$;
update public.clients set monogram = public.pk_initials(business_name) where coalesce(trim(monogram), '') = '';
update public.clients set invoice_prefix = public.pk_initials(business_name) || '-' where invoice_prefix is null;

-- ---------- 2. Invoice series ----------
-- Retired numbers: a bill that had an E-Way Bill was deleted → its number is never used again.
create table if not exists public.pk_invoice_retired (
  client_id  text not null,
  invoice_no text not null,
  seq        int,
  reason     text,
  retired_by text,
  retired_at timestamptz not null default now(),
  primary key (client_id, invoice_no)
);
create index if not exists pk_invoice_retired_seq on public.pk_invoice_retired (client_id, seq);

create or replace function public.pk_invoice_text(p_prefix text, p_pad int, p_seq int) returns text
language sql immutable as $$ select coalesce(p_prefix, '') || lpad(p_seq::text, greatest(coalesce(p_pad, 4), 1), '0') $$;

/* Lowest free number of the series: numbers of deleted bills WITHOUT an E-Way Bill come back;
   retired numbers (deleted WITH an E-Way Bill) are skipped. → {seq, invoice_no} */
create or replace function public.pk_next_invoice(p_client text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c record; n int; v_cnt int; v_no text;
begin
  select * into c from public.clients where id::text = p_client;
  if not found then raise exception 'Shop not found'; end if;
  n := greatest(coalesce(c.invoice_start, 1), 1);
  select count(*) into v_cnt from (
    select invoice_seq from public.bills where client_id::text = p_client and invoice_seq is not null
    union select seq from public.pk_invoice_retired where client_id = p_client and seq is not null) u;
  loop
    select min(g) into n from generate_series(n, n + v_cnt + 1) g
    where not exists (select 1 from public.bills b where b.client_id::text = p_client and b.invoice_seq = g)
      and not exists (select 1 from public.pk_invoice_retired r where r.client_id = p_client and r.seq = g);
    v_no := public.pk_invoice_text(coalesce(c.invoice_prefix, public.pk_initials(c.business_name) || '-'), c.invoice_pad, n);
    exit when not exists (select 1 from public.bills b where b.client_id::text = p_client and b.invoice_no = v_no)
          and not exists (select 1 from public.pk_invoice_retired r where r.client_id = p_client and r.invoice_no = v_no);
    n := n + 1;
  end loop;
  return jsonb_build_object('seq', n, 'invoice_no', v_no);
end $$;

/* Bill permission of the logged-in user: admin always; owner / staff by their switches
   (null = default: owner ON, staff OFF). */
create or replace function public.pk_bill_perm(p_client text, p_kind text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid() and p.client_id::text = p_client and public.my_client_id() = p_client
      and case when p_kind = 'delete' then coalesce(p.can_delete_bills, p.role = 'client')
               else coalesce(p.can_edit_bills, p.role = 'client') end);
$$;

/* Owner / admin sets the series format. Prefix: letters, numbers, - / _ . (max 12). */
create or replace function public.pk_set_invoice_format(p_client text, p_prefix text, p_pad int, p_start int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_prefix text := coalesce(p_prefix, '');
begin
  if not public.pk_can_manage(p_client) then raise exception 'Sirf shop owner ya admin invoice series badal sakta hai' using errcode = '42501'; end if;
  if v_prefix !~ '^[A-Za-z0-9/_.-]{0,12}$' then raise exception 'Prefix mein sirf letters, numbers aur - / _ . (max 12)'; end if;
  if coalesce(p_pad, 0) not between 1 and 8 then raise exception 'Digits 1 se 8 ke beech'; end if;
  if coalesce(p_start, 0) < 1 then raise exception 'Series 1 ya usse upar se shuru hogi'; end if;
  update public.clients set invoice_prefix = upper(v_prefix), invoice_pad = p_pad, invoice_start = p_start where id::text = p_client;
  return public.pk_next_invoice(p_client);
end $$;

/* Create a sale — same as v5 but the invoice number now comes from the continuous series. */
create or replace function public.pk_create_sale(p_client text, p_party_name text, p_lines jsonb, p_payment text default 'pending', p_message text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_client record; v_party record; v_item record; v_line jsonb; v_next jsonb;
  v_inv text; v_seq int; v_status text; v_qty numeric; v_rate numeric; v_taxable numeric; v_tax numeric; v_total numeric := 0;
begin
  if not public.pk_can_act(p_client) then raise exception 'Not allowed for this shop' using errcode = '42501'; end if;
  select * into v_client from public.clients where id::text = p_client for update;   -- one sale at a time per shop → no duplicate numbers
  if not found then raise exception 'Shop not found'; end if;
  if coalesce(trim(p_party_name), '') = '' then raise exception 'Party ka naam zaroori hai'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Bill mein koi item nahi'; end if;
  v_status := case when p_payment in ('udhaar','pending','paid') then p_payment else 'pending' end;
  perform set_config('TimeZone', 'Asia/Kolkata', true);

  v_next := public.pk_next_invoice(p_client);
  v_seq := (v_next->>'seq')::int; v_inv := v_next->>'invoice_no';

  for v_line in select * from jsonb_array_elements(p_lines) loop
    select * into v_item from public.items where id::text = (v_line->>'item_id') and client_id::text = p_client for update;
    if not found then raise exception 'Item stock mein nahi mila (%)', v_line->>'item_id'; end if;
    v_qty := nullif(v_line->>'qty', '')::numeric; v_rate := nullif(v_line->>'rate', '')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantity 0 se zyada honi chahiye (%)', v_item.name; end if;
    if v_rate is null or v_rate < 0 then raise exception 'Rate sahi nahi (%)', v_item.name; end if;
    if coalesce(v_item.stock, 0) < v_qty then raise exception 'Stock kam hai: % — sirf % % bacha hai', v_item.name, coalesce(v_item.stock, 0), coalesce(v_item.unit, ''); end if;
    update public.items set stock = coalesce(stock, 0) - v_qty where id = v_item.id;
    v_taxable := round(v_qty * v_rate, 2);
    v_tax := case when coalesce(v_client.gst_enabled, false) then round(v_taxable * coalesce(v_item.gst_percent, 0) / 100, 2) else 0 end;
    insert into public.bills (client_id, invoice_no, invoice_seq, warehouse_id, party_name, item_name, item_ref, qty, rate, gst_amount, total_amount, whatsapp_message, sale_date, payment_status, paid_amount)
    values (v_client.id, v_inv, v_seq, v_item.warehouse_id, trim(p_party_name), v_item.name, v_item.id::text, v_qty, v_rate, v_tax, v_taxable + v_tax, p_message, now(), v_status, 0);
    v_total := v_total + v_taxable + v_tax;
  end loop;

  select * into v_party from public.parties where client_id::text = p_client and lower(trim(name)) = lower(trim(p_party_name)) limit 1;
  if not found then
    insert into public.parties (client_id, name, udhaar_balance) values (v_client.id, trim(p_party_name), 0) returning * into v_party;
  end if;
  if v_status = 'udhaar' then
    update public.parties set udhaar_balance = coalesce(udhaar_balance, 0) + v_total where id = v_party.id;
  elsif v_status = 'paid' then
    update public.bills set paid_amount = v_total where client_id::text = p_client and invoice_no = v_inv;
    insert into public.payments (client_id, party_id, party_name, invoice_no, amount, mode, note) values (v_client.id, v_party.id::text, v_party.name, v_inv, v_total, 'cash', 'Paid at sale');
  end if;
  return jsonb_build_object('invoice_no', v_inv, 'invoice_seq', v_seq, 'total', v_total, 'status', v_status, 'party_id', v_party.id::text, 'party_name', v_party.name);
end $$;

/* Delete a bill: stock back, udhaar + payments removed.
   • No E-Way Bill → its number becomes free again (the next new bill reuses it).
   • Had an E-Way Bill → its number is RETIRED (never reused). The government E-Way Bill is NOT cancelled by this. */
create or replace function public.pk_delete_invoice(p_client text, p_invoice text, p_bill_id text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; v_item text; v_total numeric := 0; v_paid numeric := 0; v_status text; v_msg text; v_pname text; v_n int := 0;
        v_ewb boolean := false; v_seq int; v_no text; v_who text;
begin
  if not public.pk_bill_perm(p_client, 'delete') then raise exception 'Aapko bill delete karne ki permission nahi hai (Access → permissions)' using errcode = '42501'; end if;
  for r in select * from public.bills where client_id::text = p_client and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id)) for update loop
    v_item := public.pk_item_for_line(p_client, r.item_ref, r.item_name, r.warehouse_id::text);
    if v_item is not null then update public.items set stock = coalesce(stock, 0) + coalesce(r.qty, 0) where id::text = v_item; end if;
    v_total := v_total + coalesce(r.total_amount, 0); v_paid := greatest(v_paid, coalesce(r.paid_amount, 0));
    v_status := r.payment_status; v_msg := r.whatsapp_message; v_pname := r.party_name; v_n := v_n + 1;
    if r.eway_bill_no is not null then v_ewb := true; end if;
    v_seq := coalesce(v_seq, r.invoice_seq); v_no := coalesce(v_no, r.invoice_no);
  end loop;
  if v_n = 0 then raise exception 'Bill nahi mila'; end if;
  if v_ewb and not (public.is_admin() or public.my_role() = 'client') then
    raise exception 'E-Way Bill wala bill sirf shop owner ya Super Admin delete kar sakta hai' using errcode = '42501';
  end if;
  v_status := public.pk_status_of(v_status, v_msg);
  if v_status in ('udhaar', 'partial') then
    update public.parties set udhaar_balance = greatest(0, coalesce(udhaar_balance, 0) - (v_total - v_paid))
    where client_id::text = p_client and lower(trim(name)) = lower(trim(v_pname));
  end if;
  if p_invoice is not null then delete from public.payments where client_id::text = p_client and invoice_no = p_invoice; end if;
  delete from public.bills where client_id::text = p_client and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id));
  if v_ewb and v_no is not null then
    select coalesce(nullif(trim(display_name), ''), login_id) into v_who from public.profiles where user_id = auth.uid();
    insert into public.pk_invoice_retired (client_id, invoice_no, seq, reason, retired_by)
    values (p_client, v_no, v_seq, 'Deleted after E-Way Bill', v_who) on conflict (client_id, invoice_no) do nothing;
  end if;
  return jsonb_build_object('deleted_lines', v_n, 'total', v_total, 'invoice_no', v_no, 'retired', v_ewb and v_no is not null);
end $$;

/* Edit a WHOLE bill: invoice number, date, party, every line (qty / rate), remove lines, add new lines.
   p_data = {"invoice_no":"GT-0007","sale_date":"2026-12-03","party_name":"Ramesh",
             "lines":[{"id":"<row id>","qty":5,"rate":400}, {"item_id":"<item id>","qty":2,"rate":90}]}
   Rows not listed in "lines" are removed (stock goes back). Locked while an E-Way Bill is active
   (then only Vehicle No. / Transport ID can change — via the E-Way screen). */
create or replace function public.pk_edit_bill(p_client text, p_invoice text, p_bill_id text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record; v_line jsonb; v_item record; v_item_id text; v_stock numeric; v_qty numeric; v_rate numeric; v_pct numeric; v_taxable numeric; v_tax numeric;
  v_client record; v_first record; v_has boolean := false; v_ids text[] := '{}'; v_keep text[] := '{}';
  v_old_total numeric := 0; v_new_total numeric := 0; v_paid numeric := 0; v_status text; v_msg text; v_old_party text; v_new_party text; v_party record; v_new_status text; v_editor text;
  v_old_no text; v_new_no text; v_new_seq int; v_old_seq int; v_date text; v_dt timestamptz; v_cnt int;
begin
  if not public.pk_bill_perm(p_client, 'edit') then raise exception 'Aapko bill edit karne ki permission nahi hai (Access → permissions)' using errcode = '42501'; end if;
  select * into v_client from public.clients where id::text = p_client for update;
  if not found then raise exception 'Shop not found'; end if;
  perform set_config('TimeZone', 'Asia/Kolkata', true);
  for r in select * from public.bills where client_id::text = p_client and ((p_invoice is not null and invoice_no = p_invoice) or (p_invoice is null and id::text = p_bill_id)) order by id for update loop
    if r.eway_bill_no is not null and coalesce(r.eway_status, 'ACTIVE') <> 'CANCELLED' then
      raise exception 'Is bill ka E-Way Bill bana hai — ab sirf Vehicle No. aur Transport ID badal sakte hain' using errcode = 'P0001', hint = 'EWB_LOCK';
    end if;
    if not v_has then v_first := r; v_has := true; end if;
    v_ids := v_ids || r.id::text;
    v_old_total := v_old_total + coalesce(r.total_amount, 0); v_paid := greatest(v_paid, coalesce(r.paid_amount, 0));
    v_status := r.payment_status; v_msg := r.whatsapp_message; v_old_party := r.party_name; v_old_no := r.invoice_no; v_old_seq := coalesce(v_old_seq, r.invoice_seq);
  end loop;
  if v_old_party is null then raise exception 'Bill nahi mila'; end if;
  v_status := public.pk_status_of(v_status, v_msg);
  if v_status = 'paid' and v_paid = 0 then v_paid := v_old_total; end if;
  v_new_party := coalesce(nullif(trim(p_data->>'party_name'), ''), v_old_party);
  select coalesce(nullif(trim(display_name), ''), login_id) || case role when 'staff' then ' (staff)' when 'admin' then ' (admin)' else ' (owner)' end
    into v_editor from public.profiles where user_id = auth.uid();

  -- invoice number
  v_new_no := coalesce(nullif(upper(trim(p_data->>'invoice_no')), ''), v_old_no);
  v_new_seq := v_old_seq;
  if v_new_no is distinct from v_old_no then
    if v_new_no !~ '^[A-Z0-9/_.-]{1,30}$' then raise exception 'Invoice number mein sirf letters, numbers aur - / _ . (max 30)'; end if;
    if exists (select 1 from public.bills where client_id::text = p_client and invoice_no = v_new_no) then raise exception 'Invoice number % pehle se kisi aur bill par hai', v_new_no; end if;
    if exists (select 1 from public.pk_invoice_retired where client_id = p_client and invoice_no = v_new_no) then raise exception 'Invoice number % retired hai (E-Way Bill ke saath delete hua tha)', v_new_no; end if;
    v_new_seq := null;
    if coalesce(v_client.invoice_prefix, '') <> '' and left(v_new_no, length(v_client.invoice_prefix)) = upper(v_client.invoice_prefix)
       and substr(v_new_no, length(v_client.invoice_prefix) + 1) ~ '^\d{1,9}$' then
      v_new_seq := substr(v_new_no, length(v_client.invoice_prefix) + 1)::int;
    elsif coalesce(v_client.invoice_prefix, '') = '' and v_new_no ~ '^\d{1,9}$' then
      v_new_seq := v_new_no::int;
    end if;
    if v_new_seq is not null and (exists (select 1 from public.bills where client_id::text = p_client and invoice_seq = v_new_seq and not (id::text = any(v_ids)))
        or exists (select 1 from public.pk_invoice_retired where client_id = p_client and seq = v_new_seq)) then
      raise exception 'Series number % pehle se use ho chuka hai', v_new_seq;
    end if;
  end if;

  -- date
  v_date := nullif(trim(p_data->>'sale_date'), '');
  if v_date is not null then
    if v_date !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Date sahi nahi'; end if;
    v_dt := (v_date || ' 12:00:00+05:30')::timestamptz;
  end if;

  -- lines: update / add
  if p_data ? 'lines' then
    if jsonb_typeof(p_data->'lines') <> 'array' or jsonb_array_length(p_data->'lines') = 0 then raise exception 'Bill mein kam se kam ek item chahiye'; end if;
    for v_line in select * from jsonb_array_elements(p_data->'lines') loop
      v_qty := nullif(v_line->>'qty', '')::numeric; v_rate := nullif(v_line->>'rate', '')::numeric;
      if v_qty is null or v_qty <= 0 or v_rate is null or v_rate < 0 then raise exception 'Qty aur rate sahi daaliye'; end if;
      if v_line ? 'id' and nullif(v_line->>'id', '') is not null then
        select * into r from public.bills where id::text = (v_line->>'id') and id::text = any(v_ids);
        if not found then raise exception 'Bill line nahi mili'; end if;
        v_keep := v_keep || r.id::text;
        if v_qty <> r.qty then
          v_item_id := public.pk_item_for_line(p_client, r.item_ref, r.item_name, r.warehouse_id::text);
          if v_item_id is null then raise exception 'Item "%" ab stock mein nahi hai — qty nahi badal sakte', r.item_name; end if;
          select stock into v_stock from public.items where id::text = v_item_id for update;
          if v_qty - r.qty > coalesce(v_stock, 0) then raise exception 'Stock kam hai: % — sirf % aur bacha hai', r.item_name, coalesce(v_stock, 0); end if;
          update public.items set stock = coalesce(stock, 0) - (v_qty - r.qty) where id::text = v_item_id;
        end if;
        v_pct := case when coalesce(r.total_amount, 0) - coalesce(r.gst_amount, 0) > 0 then coalesce(r.gst_amount, 0) / (r.total_amount - r.gst_amount) * 100 else 0 end;
        v_taxable := round(v_qty * v_rate, 2); v_tax := round(v_taxable * v_pct / 100, 2);
        update public.bills set qty = v_qty, rate = v_rate, gst_amount = v_tax, total_amount = v_taxable + v_tax where id = r.id;
      else
        select * into v_item from public.items where id::text = (v_line->>'item_id') and client_id::text = p_client for update;
        if not found then raise exception 'Naya item stock mein nahi mila'; end if;
        if coalesce(v_item.stock, 0) < v_qty then raise exception 'Stock kam hai: % — sirf % % bacha hai', v_item.name, coalesce(v_item.stock, 0), coalesce(v_item.unit, ''); end if;
        update public.items set stock = coalesce(stock, 0) - v_qty where id = v_item.id;
        v_taxable := round(v_qty * v_rate, 2);
        v_tax := case when coalesce(v_client.gst_enabled, false) then round(v_taxable * coalesce(v_item.gst_percent, 0) / 100, 2) else 0 end;
        insert into public.bills (client_id, invoice_no, invoice_seq, warehouse_id, party_name, item_name, item_ref, qty, rate, gst_amount, total_amount, sale_date, payment_status, paid_amount)
        values (v_client.id, v_old_no, v_old_seq, v_item.warehouse_id, v_old_party, v_item.name, v_item.id::text, v_qty, v_rate, v_tax, v_taxable + v_tax, v_first.sale_date, v_first.payment_status, v_first.paid_amount)
        returning id::text into v_item_id;
        v_ids := v_ids || v_item_id; v_keep := v_keep || v_item_id;
      end if;
    end loop;
    -- removed lines: stock goes back
    for r in select * from public.bills where id::text = any(v_ids) and not (id::text = any(v_keep)) loop
      v_item_id := public.pk_item_for_line(p_client, r.item_ref, r.item_name, r.warehouse_id::text);
      if v_item_id is not null then update public.items set stock = coalesce(stock, 0) + coalesce(r.qty, 0) where id::text = v_item_id; end if;
      delete from public.bills where id = r.id;
    end loop;
    v_ids := v_keep;
  end if;

  select round(sum(total_amount), 2), count(*) into v_new_total, v_cnt from public.bills where id::text = any(v_ids);
  if v_cnt = 0 then raise exception 'Bill mein kam se kam ek item chahiye'; end if;
  if v_new_total + 0.01 < v_paid then raise exception 'Naya total (₹%) mile hue paise (₹%) se kam nahi ho sakta', v_new_total, v_paid; end if;

  select * into v_party from public.parties where client_id::text = p_client and lower(trim(name)) = lower(trim(v_new_party)) limit 1;
  if not found then insert into public.parties (client_id, name, udhaar_balance) values (v_client.id, v_new_party, 0) returning * into v_party; end if;
  v_new_status := case when v_status = 'pending' then 'pending' when v_paid >= v_new_total - 0.01 then 'paid' when v_paid > 0 then 'partial' else 'udhaar' end;
  declare
    v_old_out numeric := case when v_status in ('udhaar', 'partial', 'paid') then v_old_total - v_paid else 0 end;
    v_new_out numeric := case when v_new_status in ('udhaar', 'partial', 'paid') then v_new_total - v_paid else 0 end;
  begin
    if lower(trim(v_old_party)) = lower(trim(v_party.name)) then
      update public.parties set udhaar_balance = greatest(0, coalesce(udhaar_balance, 0) + (v_new_out - v_old_out)) where id = v_party.id;
    else
      update public.parties set udhaar_balance = greatest(0, coalesce(udhaar_balance, 0) - v_old_out)
        where client_id::text = p_client and lower(trim(name)) = lower(trim(v_old_party));
      update public.parties set udhaar_balance = coalesce(udhaar_balance, 0) + v_new_out where id = v_party.id;
    end if;
  end;
  update public.bills set party_name = v_party.name, payment_status = v_new_status, paid_amount = v_paid, invoice_no = v_new_no, invoice_seq = v_new_seq,
         sale_date = coalesce(v_dt, sale_date), edited_at = now(), edited_by_name = v_editor
  where id::text = any(v_ids);
  if v_new_no is distinct from v_old_no and v_old_no is not null then
    update public.payments set invoice_no = v_new_no where client_id::text = p_client and invoice_no = v_old_no;
  end if;
  return jsonb_build_object('total', v_new_total, 'status', v_new_status, 'party_name', v_party.name, 'invoice_no', v_new_no, 'lines', v_cnt);
end $$;

-- older edit function (kept for compatibility) now follows the same permission switch
create or replace function public.pk_edit_invoice(p_client text, p_invoice text, p_bill_id text, p_party_name text, p_lines jsonb)
returns jsonb language sql security definer set search_path = public as $$
  select public.pk_edit_bill(p_client, p_invoice, p_bill_id, jsonb_build_object('party_name', p_party_name, 'lines', coalesce(p_lines, '[]'::jsonb)));
$$;

-- ---------- 3. Device sessions (Access panel, force logout) ----------
-- One row per login (id = Supabase session_id inside the login token).
create table if not exists public.pk_sessions (
  id           uuid primary key,
  user_id      uuid not null,
  role         text,
  client_id    text,
  login_id     text,
  device_id    text,
  device_label text,
  os           text,
  browser      text,
  model        text,
  user_agent   text,
  ip           text,
  mfa_ok       boolean not null default false,   -- Super Admin: 2-step code passed on this login
  created_at   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  ended_at     timestamptz,
  revoked_at   timestamptz,
  revoked_by   text,
  revoke_reason text
);
create index if not exists pk_sessions_user   on public.pk_sessions (user_id);
create index if not exists pk_sessions_client on public.pk_sessions (client_id);
create table if not exists public.pk_blocked_devices (
  device_id  text primary key,
  label      text,
  client_id  text,
  blocked_by text,
  created_at timestamptz not null default now()
);

/* Is THIS login (session) still allowed? Used by every permission check below. */
create or replace function public.pk_session_ok(p_need_mfa boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.pk_sessions s
    where s.id::text = coalesce(auth.jwt()->>'session_id', '') and s.user_id = auth.uid()
      and s.revoked_at is null and s.ended_at is null and (not p_need_mfa or s.mfa_ok));
$$;

-- Role helpers now also require a live session (force logout works instantly), admin also needs 2-step.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where user_id = auth.uid() and role = 'admin') and public.pk_session_ok(true);
$$;
create or replace function public.my_client_id() returns text
language sql stable security definer set search_path = public as $$
  select p.client_id::text
  from public.profiles p join public.clients c on c.id = p.client_id
  where p.user_id = auth.uid() and p.role in ('client','staff')
    and coalesce(c.plan_status, '') <> 'Suspended' and public.pk_session_ok(false);
$$;

/* Called by the browser right after login. */
create or replace function public.pk_session_register(p_device_id text, p_label text, p_os text, p_browser text, p_model text, p_ua text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_sid uuid; v_p record; v_s record;
begin
  v_sid := nullif(auth.jwt()->>'session_id', '')::uuid;
  if v_sid is null or auth.uid() is null then raise exception 'Login session nahi mila'; end if;
  select * into v_p from public.profiles where user_id = auth.uid();
  if not found then raise exception 'Profile nahi mila'; end if;
  if exists (select 1 from public.pk_blocked_devices where device_id = left(coalesce(p_device_id, ''), 64)) then
    raise exception 'DEVICE_BLOCKED: Yeh device block hai — Pree Khata team / shop owner se sampark kariye' using errcode = '42501';
  end if;
  insert into public.pk_sessions as s (id, user_id, role, client_id, login_id, device_id, device_label, os, browser, model, user_agent)
  values (v_sid, auth.uid(), v_p.role, v_p.client_id::text, v_p.login_id, left(p_device_id, 64), left(nullif(trim(p_label), ''), 60), left(p_os, 40), left(p_browser, 40), left(p_model, 60), left(p_ua, 300))
  on conflict (id) do update set last_seen = now(),
    device_id = coalesce(excluded.device_id, s.device_id), device_label = coalesce(excluded.device_label, s.device_label),
    os = coalesce(excluded.os, s.os), browser = coalesce(excluded.browser, s.browser), model = coalesce(excluded.model, s.model), user_agent = coalesce(excluded.user_agent, s.user_agent)
  where s.user_id = auth.uid();
  select * into v_s from public.pk_sessions where id = v_sid;
  return jsonb_build_object('session_id', v_sid, 'role', v_p.role, 'mfa_ok', v_s.mfa_ok, 'revoked', v_s.revoked_at is not null or v_s.ended_at is not null, 'reason', v_s.revoke_reason);
end $$;

/* Heartbeat every minute. Idle for 12 h → this login expires. */
create or replace function public.pk_session_ping() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_sid uuid; v_s record;
begin
  v_sid := nullif(auth.jwt()->>'session_id', '')::uuid;
  select * into v_s from public.pk_sessions where id = v_sid and user_id = auth.uid();
  if not found then return jsonb_build_object('exists', false); end if;
  if v_s.revoked_at is null and v_s.ended_at is null and v_s.last_seen < now() - interval '12 hours' then
    update public.pk_sessions set revoked_at = now(), revoke_reason = 'idle', revoked_by = 'system' where id = v_sid;
    return jsonb_build_object('exists', true, 'revoked', true, 'reason', 'idle');
  end if;
  if v_s.revoked_at is null and v_s.ended_at is null then update public.pk_sessions set last_seen = now() where id = v_sid; end if;
  return jsonb_build_object('exists', true, 'revoked', v_s.revoked_at is not null or v_s.ended_at is not null, 'reason', v_s.revoke_reason, 'mfa_ok', v_s.mfa_ok, 'role', v_s.role);
end $$;

create or replace function public.pk_session_end() returns void
language sql security definer set search_path = public as $$
  update public.pk_sessions set ended_at = now() where id::text = coalesce(auth.jwt()->>'session_id', '') and user_id = auth.uid() and ended_at is null;
$$;

-- ---------- 4. Super Admin security (server-only tables) ----------
create table if not exists public.pk_protected_emails (
  email      text primary key,
  label      text,
  added_by   text,
  created_at timestamptz not null default now()
);
insert into public.pk_protected_emails (email, label, added_by) values ('nickchaudhary3173@gmail.com', 'Primary owner email', 'setup')
on conflict (email) do nothing;
create table if not exists public.pk_otp (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid,
  session_id  text,
  purpose     text not null,           -- 'login' | 'action'
  action_hash text,
  summary     text,
  code_hash   text not null,
  attempts    int not null default 0,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  device      text,
  ip          text,
  created_at  timestamptz not null default now()
);
create table if not exists public.pk_trusted_devices (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null,
  device_id  text not null,
  token_hash text not null,
  label      text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_used  timestamptz
);
create index if not exists pk_trusted_user on public.pk_trusted_devices (user_id, device_id);
create table if not exists public.pk_security_log (
  id       bigserial primary key,
  at       timestamptz not null default now(),
  user_id  uuid,
  login_id text,
  action   text,
  detail   text,
  device   text,
  ip       text
);

-- ---------- 5. Subscription plans (editable by Super Admin) ----------
update public.app_settings set plans = '[
  {"id":"essential","name":"Essential","tagline":"For everyday users who need basic benefits.","min_users":1,"max_users":5,"price":149,"gst":18,"features":["Core Features","Reliable Access","Great Value"],"tone":"blue"},
  {"id":"elite","name":"Elite","tagline":"For users who want more features and privileges.","min_users":6,"max_users":10,"price":129,"gst":18,"features":["All Essential Benefits","Advanced Features","Priority Support"],"tone":"gold"},
  {"id":"exclusive","name":"Exclusive","tagline":"For premium users who expect the best experience.","min_users":11,"max_users":null,"price":111,"gst":18,"features":["All Elite Benefits","Premium Features","Dedicated Support"],"tone":"purple"}
]'::jsonb where id = 1 and plans is null;

-- ---------- 6. AI wallet ----------
create table if not exists public.wallet_txns (
  id            bigserial primary key,
  client_id     text not null,
  kind          text not null check (kind in ('credit', 'debit', 'ai', 'adjust')),
  amount        numeric not null,          -- + money in, − money out
  balance_after numeric not null,
  note          text,
  by_user       uuid,
  by_name       text,
  meta          jsonb,
  created_at    timestamptz not null default now()
);
create index if not exists wallet_txns_client on public.wallet_txns (client_id, created_at desc);

/* Super Admin: add (+) or deduct (−) money. */
create or replace function public.pk_wallet_adjust(p_client text, p_amount numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_bal numeric; v_who text;
begin
  if not public.is_admin() then raise exception 'Sirf Super Admin wallet badal sakta hai' using errcode = '42501'; end if;
  if p_amount is null or p_amount = 0 then raise exception 'Amount daaliye'; end if;
  update public.clients set wallet_balance = round(coalesce(wallet_balance, 0) + p_amount, 4) where id::text = p_client returning wallet_balance into v_bal;
  if not found then raise exception 'Shop not found'; end if;
  select coalesce(nullif(trim(display_name), ''), login_id) into v_who from public.profiles where user_id = auth.uid();
  insert into public.wallet_txns (client_id, kind, amount, balance_after, note, by_user, by_name)
  values (p_client, case when p_amount > 0 then 'credit' else 'debit' end, p_amount, v_bal, left(p_note, 200), auth.uid(), v_who);
  return jsonb_build_object('balance', v_bal);
end $$;

/* Server only (api/ai-chat): charge one AI message = rate + GST. Refuses when the balance is too low. */
create or replace function public.pk_wallet_charge_ai(p_client text, p_user uuid, p_by text, p_note text default null, p_meta jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c record; v_fee numeric; v_bal numeric;
begin
  select * into c from public.clients where id::text = p_client for update;
  if not found then raise exception 'Shop not found'; end if;
  v_fee := round(coalesce(c.ai_rate, 0.10) * (1 + coalesce(c.ai_gst, 18) / 100), 4);
  if v_fee <= 0 then return jsonb_build_object('fee', 0, 'balance', c.wallet_balance); end if;
  if coalesce(c.wallet_balance, 0) < v_fee then raise exception 'WALLET_EMPTY' using errcode = 'P0001'; end if;
  update public.clients set wallet_balance = round(wallet_balance - v_fee, 4) where id = c.id returning wallet_balance into v_bal;
  insert into public.wallet_txns (client_id, kind, amount, balance_after, note, by_user, by_name, meta)
  values (p_client, 'ai', -v_fee, v_bal, left(coalesce(p_note, 'AI message'), 200), p_user, left(p_by, 60), p_meta);
  return jsonb_build_object('fee', v_fee, 'balance', v_bal);
end $$;

-- ---------- 7. Row Level Security + permissions for the new tables ----------
alter table public.pk_invoice_retired  enable row level security;
alter table public.pk_sessions         enable row level security;
alter table public.pk_blocked_devices  enable row level security;
alter table public.pk_protected_emails enable row level security;
alter table public.pk_otp              enable row level security;
alter table public.pk_trusted_devices  enable row level security;
alter table public.pk_security_log     enable row level security;
alter table public.wallet_txns         enable row level security;

drop policy if exists retired_read on public.pk_invoice_retired;
create policy retired_read on public.pk_invoice_retired for select to authenticated using (public.is_admin() or client_id = public.my_client_id());
drop policy if exists wallet_read on public.wallet_txns;
create policy wallet_read on public.wallet_txns for select to authenticated
  using (public.is_admin() or (client_id = public.my_client_id() and public.my_role() = 'client'));
-- pk_sessions, pk_blocked_devices, pk_protected_emails, pk_otp, pk_trusted_devices, pk_security_log:
-- no policies → only the server (api/security.js) and the functions above can use them.

grant select, insert, update, delete on public.pk_invoice_retired, public.pk_sessions, public.pk_blocked_devices, public.pk_protected_emails,
  public.pk_otp, public.pk_trusted_devices, public.pk_security_log, public.wallet_txns to service_role;
grant select on public.pk_invoice_retired, public.wallet_txns to authenticated;
revoke all on public.pk_sessions, public.pk_blocked_devices, public.pk_protected_emails, public.pk_otp, public.pk_trusted_devices, public.pk_security_log from anon, authenticated;
revoke all on public.pk_invoice_retired, public.wallet_txns from anon;
grant usage, select on all sequences in schema public to authenticated, service_role;

revoke all on function public.pk_next_invoice(text), public.pk_bill_perm(text, text), public.pk_set_invoice_format(text, text, int, int),
  public.pk_edit_bill(text, text, text, jsonb), public.pk_session_ok(boolean), public.pk_session_register(text, text, text, text, text, text),
  public.pk_session_ping(), public.pk_session_end(), public.pk_wallet_adjust(text, numeric, text), public.pk_wallet_charge_ai(text, uuid, text, text, jsonb) from public, anon;
grant execute on function public.pk_next_invoice(text), public.pk_bill_perm(text, text), public.pk_set_invoice_format(text, text, int, int),
  public.pk_edit_bill(text, text, text, jsonb), public.pk_session_ok(boolean), public.pk_session_register(text, text, text, text, text, text),
  public.pk_session_ping(), public.pk_session_end(), public.pk_wallet_adjust(text, numeric, text),
  public.pk_create_sale(text, text, jsonb, text, text), public.pk_delete_invoice(text, text, text), public.pk_edit_invoice(text, text, text, text, jsonb),
  public.is_admin(), public.my_client_id(), public.my_role(), public.pk_initials(text), public.pk_invoice_text(text, int, int) to authenticated, service_role;
grant execute on function public.pk_wallet_charge_ai(text, uuid, text, text, jsonb) to service_role;   -- never callable from browsers

notify pgrst, 'reload schema';
select 'v6 upgrade done' as status,
       (select count(*) from public.pk_protected_emails) as protected_emails,
       (select count(*) from public.clients where monogram is not null) as clients_with_badge;
