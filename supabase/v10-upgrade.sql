-- =====================================================================
-- Pree Bolta Sunta Khata — v10 upgrade (run ONCE in Supabase → SQL Editor, after v9-upgrade.sql)
-- Safe to run again. Adds NO demo data. Changes NO business data.
--   Voice notes (WhatsApp-style): every mic recording can be played again later in the chat.
--   • Audio files: private Storage bucket "voice-notes" (max 3 MB per file, audio only)
--   • List: table pk_voice_notes
--   Both are SERVER-ONLY: browsers get a 5-minute private link from /api/transcribe, only for
--   their own notes (Super Admin: the shop being viewed). Notes older than 30 days are removed.
-- =====================================================================

create table if not exists public.pk_voice_notes (
  id          uuid primary key,
  client_id   text not null,
  user_id     uuid not null,
  login_id    text,
  path        text not null,
  mime        text,
  bytes       integer,
  duration_ms integer not null default 0,
  peaks       jsonb not null default '[]'::jsonb,
  transcript  text,
  created_at  timestamptz not null default now()
);
create index if not exists pk_voice_notes_owner on public.pk_voice_notes (client_id, user_id, created_at desc);
alter table public.pk_voice_notes enable row level security;
revoke all on public.pk_voice_notes from anon, authenticated;
grant all on public.pk_voice_notes to service_role;

-- Private bucket (no public link, no browser policies → only the server key can read / write)
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('voice-notes', 'voice-notes', false, 3145728,
            array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/mpeg', 'audio/wav', 'audio/flac'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  end if;
end $$;

notify pgrst, 'reload schema';
select 'v10 upgrade done' as status,
       (select count(*) from public.pk_voice_notes) as voice_notes,
       (case when to_regclass('storage.buckets') is null then 'no storage schema'
             else (select coalesce(max(case when public then 'PUBLIC (fix!)' else 'private' end), 'missing') from storage.buckets where id = 'voice-notes') end) as bucket;
