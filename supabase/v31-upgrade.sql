-- Pree Khata v31 (build 67) · Gemini 3.5 Flash-Lite price row for the AI Fee / cost column.
-- Official paid-tier Standard price (ai.google.dev pricing, checked 2 Jan 2027), $ per 1M tokens:
--   input (text / image / video / audio) 0.30 · output (incl. thinking) 2.50 · cached input 0.03
-- Safe to run again: it only adds the row if it is missing. Nothing else changes.
insert into public.pk_ai_prices (model, from_date, in_usd, audio_usd, out_usd, cache_usd, note) values
  ('gemini-3.5-flash-lite', date '2000-01-01', 0.30, 0.30, 2.50, 0.03, 'Official paid tier (checked 2 Jan 2027)')
on conflict (model, from_date) do nothing;
