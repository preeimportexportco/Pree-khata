-- Pree Khata v34 (build 71) · natural voice: "charge the reply fee on a repeated (already made) reply too"
-- Safe to re-run. Inserts NO data. Changes no function. Default ON (the Super Admin can switch it off).
alter table public.app_settings add column if not exists speak_charge_repeat boolean not null default true;
notify pgrst, 'reload schema';
