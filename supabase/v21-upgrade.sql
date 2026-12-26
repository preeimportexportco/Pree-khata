-- Pree Khata v21 — "Remember me" logins (build 30)
-- A remembered login stays until Logout: it is not expired after 12 hours idle.
-- Safe to run more than once.

alter table public.pk_sessions add column if not exists remember boolean not null default false;

create or replace function public.pk_session_remember(p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_sid uuid;
begin
  v_sid := nullif(auth.jwt()->>'session_id', '')::uuid;
  update public.pk_sessions set remember = coalesce(p_on, false)
    where id = v_sid and user_id = auth.uid() and revoked_at is null and ended_at is null;
  return jsonb_build_object('ok', found, 'remember', coalesce(p_on, false));
end $$;
revoke all on function public.pk_session_remember(boolean) from public;
do $$ begin revoke all on function public.pk_session_remember(boolean) from anon; exception when others then null; end $$;
grant execute on function public.pk_session_remember(boolean) to authenticated;

-- Heartbeat + Doctor: skip remembered logins when expiring idle ones (patched in place).
do $$
declare d text;
begin
  d := pg_get_functiondef('public.pk_session_ping()'::regprocedure);
  if position('v_s.remember' in d) = 0 then
    d := replace(d, $q$v_s.last_seen < now() - interval '12 hours' then$q$, $q$v_s.last_seen < now() - interval '12 hours' and not coalesce(v_s.remember, false) then$q$);
    execute d;
  end if;
  if to_regprocedure('public.pk_doctor_repair(text)') is not null then
    d := pg_get_functiondef('public.pk_doctor_repair(text)'::regprocedure);
    if position('and not remember' in d) = 0 then
      d := replace(d, $q$last_seen <= now() - interval '12 hours';$q$, $q$last_seen <= now() - interval '12 hours' and not remember;$q$);
      execute d;
    end if;
  end if;
end $$;

select 'v21 ok' as result,
  position('v_s.remember' in pg_get_functiondef('public.pk_session_ping()'::regprocedure)) > 0 as ping_patched,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'pk_sessions' and column_name = 'remember') as column_added;
