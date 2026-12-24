-- =====================================================================
-- Pree Khata — v20 upgrade (run ONCE in Supabase → SQL Editor, after v19)
--   Super Admin → "AI Setup keys": choose which AI does each job for ALL shops
--     • Speech-to-Text (voice → text)   • AI brain (understanding the message → bill / payment …)
--   Providers: Google Gemini, Sarvam AI, and any OpenAI-compatible service you add (OpenAI, Groq …).
--   API keys are stored LOCKED (AES-256-GCM, key only on the server) — closed to every browser.
--   When the chosen AI fails: an alert (bell + email to the protected emails) and, if switched on,
--   Gemini does the job as backup. Until something is changed here, everything stays on Gemini.
--   Changes no existing data.
-- =====================================================================
create table if not exists public.pk_ai_keys (
  provider      text primary key,                 -- 'gemini' | 'sarvam' | 'c_xxxxxx' (OpenAI-compatible, added by you)
  kind          text not null default 'openai' check (kind in ('gemini', 'sarvam', 'openai')),
  label         text,
  enc           text,                             -- the API key, sealed (never readable by a browser)
  key_tail      text,                             -- last 4 characters, to show "•••• d169"
  base_url      text,                             -- OpenAI-compatible only, e.g. https://api.openai.com/v1
  stt_model     text,
  brain_model   text,
  stt_mode      text,                             -- Sarvam: translit (Roman Hinglish) | transcribe | codemix
  price_in      numeric,                          -- ₹ per 1M input tokens   (brain)
  price_cache   numeric,                          -- ₹ per 1M cached input tokens
  price_out     numeric,                          -- ₹ per 1M output tokens
  price_min     numeric,                          -- ₹ per minute of audio    (speech-to-text)
  enabled       boolean not null default true,
  updated_at    timestamptz not null default now(),
  updated_by    text,
  last_ok_at    timestamptz,
  last_error    text,
  last_error_at timestamptz
);
create table if not exists public.pk_ai_setup (
  id            int primary key default 1 check (id = 1),
  stt_provider  text not null default 'gemini',
  brain_provider text not null default 'gemini',
  backup_gemini boolean not null default true,
  updated_at    timestamptz not null default now(),
  updated_by    text
);
insert into public.pk_ai_setup (id) values (1) on conflict (id) do nothing;
create table if not exists public.pk_ai_alerts (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  provider    text,
  job         text,                               -- stt | brain
  error       text,
  backup_used boolean not null default false,
  mailed      boolean not null default false,
  seen        boolean not null default false
);
create index if not exists pk_ai_alerts_at_idx on public.pk_ai_alerts (at desc);

alter table public.pk_ai_keys   enable row level security;    -- no policies → closed to every browser
alter table public.pk_ai_setup  enable row level security;
alter table public.pk_ai_alerts enable row level security;
revoke all on public.pk_ai_keys, public.pk_ai_setup, public.pk_ai_alerts from anon, authenticated;
grant select, insert, update, delete on public.pk_ai_keys, public.pk_ai_setup, public.pk_ai_alerts to service_role;
grant usage, select on sequence public.pk_ai_alerts_id_seq to service_role;

select 'v20 upgrade done' as status,
  (select count(*) from pg_tables t where t.schemaname = 'public' and not t.rowsecurity) as tables_without_rls;
