-- =====================================================================
-- Pree Khata — v15 upgrade (run ONCE in Supabase → SQL Editor, after v14)
--   Plan validity by DAYS: the Super Admin gives a shop N days; the shop (owner + staff) works till
--   that date (23:59 India time) and then PAUSES BY ITSELF until the Super Admin gives more days.
--   • clients.plan_until (empty = no end date → works as before) · who set it and when
--   • my_client_id() also checks plan_until → an expired shop's data is closed by the database itself
--   • pk_plan_set()  — Super Admin only: add days / exact end date / pause now / no end date
--   • pk_my_plan()   — the logged-in owner / staff can read their own plan dates (also when paused)
--   Changes no existing data: every shop keeps working until the Super Admin gives it an end date.
-- =====================================================================
alter table public.clients
  add column if not exists plan_until     timestamptz,
  add column if not exists plan_days_last int,
  add column if not exists plan_set_at    timestamptz,
  add column if not exists plan_set_by    text;

create or replace function public.my_client_id() returns text
language sql stable security definer set search_path = public as $$
  select p.client_id::text
  from public.profiles p join public.clients c on c.id = p.client_id
  where p.user_id = auth.uid() and p.role in ('client','staff')
    and coalesce(c.plan_status, '') <> 'Suspended'
    and (c.plan_until is null or c.plan_until > now())          -- v15: plan days over → paused
    and public.pk_session_ok(false);
$$;

/* end of a day in India (23:59:59.999 IST) */
create or replace function public.pk_ist_day_end(p_day date) returns timestamptz
language sql immutable as $$ select ((p_day + 1)::timestamp at time zone 'Asia/Kolkata') - interval '1 millisecond' $$;

/* Super Admin: p_mode = 'add' (p_days more, from the current end date — or from today if already over),
   'from_today' (p_days from today), 'until' (exact last day p_date), 'pause' (stop now), 'clear' (no end date) */
create or replace function public.pk_plan_set(p_client text, p_mode text, p_days int default null, p_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c record; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_base date; v_until timestamptz; v_by text;
begin
  if not public.is_admin() then raise exception 'Sirf Super Admin plan ke din de sakta hai' using errcode = '42501'; end if;
  select * into c from public.clients where id::text = p_client for update;
  if not found then raise exception 'Shop not found'; end if;
  select coalesce(nullif(trim(display_name), ''), login_id) into v_by from public.profiles where user_id = auth.uid();
  if p_mode in ('add', 'from_today') then
    if coalesce(p_days, 0) < 1 or p_days > 3660 then raise exception 'Din 1 se 3660 ke beech daaliye'; end if;
    v_base := case when p_mode = 'add' and c.plan_until is not null and c.plan_until > now()
                   then (c.plan_until at time zone 'Asia/Kolkata')::date else v_today - 1 end;
    v_until := public.pk_ist_day_end(v_base + p_days);
  elsif p_mode = 'until' then
    if p_date is null or p_date < v_today then raise exception 'Aaj ya aage ki date chuniye'; end if;
    v_until := public.pk_ist_day_end(p_date);
  elsif p_mode = 'pause' then v_until := now();
  elsif p_mode = 'clear' then v_until := null;
  else raise exception 'Unknown mode %', p_mode;
  end if;
  update public.clients set plan_until = v_until, plan_days_last = case when p_mode in ('add', 'from_today') then p_days else plan_days_last end,
    plan_set_at = now(), plan_set_by = left(coalesce(v_by, 'Super Admin'), 60)
  where id = c.id;
  return jsonb_build_object('plan_until', v_until, 'mode', p_mode, 'days', p_days);
end $$;
revoke all on function public.pk_plan_set(text, text, int, date) from public, anon;
grant execute on function public.pk_plan_set(text, text, int, date) to authenticated;   -- refuses anyone but the Super Admin

/* owner / staff: my plan (works while paused, so the app can say WHY it stopped) */
create or replace function public.pk_my_plan() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('business', c.business_name, 'plan_status', c.plan_status, 'plan_until', c.plan_until,
    'expired', c.plan_until is not null and c.plan_until <= now(),
    'days_left', case when c.plan_until is null then null else greatest(0, ((c.plan_until at time zone 'Asia/Kolkata')::date - (now() at time zone 'Asia/Kolkata')::date) + case when c.plan_until > now() then 1 else 0 end) end)
  from public.profiles p join public.clients c on c.id = p.client_id
  where p.user_id = auth.uid() and p.role in ('client','staff') and public.pk_session_ok(false);
$$;
revoke all on function public.pk_my_plan() from public, anon;
grant execute on function public.pk_my_plan() to authenticated;

select 'v15 upgrade done' as status,
  (select count(*) from public.clients where plan_until is not null) as shops_with_end_date,
  (select count(*) from pg_tables t where t.schemaname = 'public' and not t.rowsecurity) as tables_without_rls;
