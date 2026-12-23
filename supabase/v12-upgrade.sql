-- =====================================================================
-- Pree Khata — v12 upgrade (run ONCE in Supabase → SQL Editor, after v11)
--   Shop owner can switch GST ON / OFF for HIS OWN shop (sidebar switch).
--   Only the owner (role 'client') of a live login; staff and other shops are refused.
--   Changes no existing data.
-- =====================================================================
create or replace function public.pk_set_my_gst(p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cid text; v_role text; v_on boolean;
begin
  select p.role into v_role from public.profiles p where p.user_id = auth.uid();
  v_cid := public.my_client_id();                       -- null unless this login is live and the shop is not suspended
  if v_cid is null or v_role is distinct from 'client' then
    raise exception 'Sirf shop owner GST badal sakta hai' using errcode = '42501';
  end if;
  update public.clients set gst_enabled = coalesce(p_on, false) where id::text = v_cid returning gst_enabled into v_on;
  return jsonb_build_object('gst_enabled', v_on);
end $$;
revoke all on function public.pk_set_my_gst(boolean) from public, anon;
grant execute on function public.pk_set_my_gst(boolean) to authenticated;

select 'v12 upgrade done' as status,
  (select count(*) from pg_tables t where t.schemaname = 'public' and not t.rowsecurity) as tables_without_rls;
