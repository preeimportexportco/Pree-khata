/* =====================================================================
   Pree Khata — api/_lib/ai-providers.js (v26) · which AI does which job (server only)
   Jobs:  stt   = voice → text (mic)
          brain = understanding the message → actions (bill, payment, stock …)
   Providers: Google Gemini (key from the panel, else GEMINI_API_KEY), Sarvam AI, and any
   OpenAI-compatible service added in Super Admin → AI Setup keys (OpenAI, Groq, DeepSeek …).
   Keys are sealed with the Password Manager vault (AES-256-GCM, server key) and never leave the server.
   One choice for all shops (pk_ai_setup). When the chosen AI fails → alert (bell + email to the
   protected emails, at most once an hour per provider/job) and, if switched on, Gemini as backup.
   Before v20 SQL everything simply stays on Gemini.
   ===================================================================== */
import { seal, open } from './vault.js';
import { geminiKey, costRates } from './gemini.js';
import { sendMail } from './mailer.js';

export const SARVAM_BASE = 'https://api.sarvam.ai';
/** what the panel shows for each built-in provider (prices in ₹, editable in the panel) */
export const CATALOG = {
  gemini: {
    label: 'Google Gemini', kind: 'gemini', jobs: ['stt', 'brain'],
    blurb: 'Abhi wala AI. Voice → text aur samajhna, dono. Hindi / Hinglish / English. Key nahi daali to Vercel ka GEMINI_API_KEY chalta hai.',
    keyUrl: 'https://aistudio.google.com/apikey',
    steps: ['aistudio.google.com/apikey kholiye (Google account se login)', '"Create API key" dabaiye → project chuniye', 'Key copy karke yahan daaliye → Save → Test'],
    models: {
      stt: [['auto', 'Auto (3.6 Flash → 3.8 → 3.5)'], ['gemini-3.1-flash-lite', '3.1 Flash-Lite — sabse sasta ($0.25 in / $1.50 out)'], ['gemini-3.5-flash-lite', '3.5 Flash-Lite — sasta ($0.30 in / $2.50 out)'], ['gemini-3.6-flash', '3.6 Flash ($1.50 in / $7.50 out)'], ['gemini-3.8-flash', '3.8 Flash'], ['gemini-3.5-flash', '3.5 Flash']],
      brain: [['saver', 'Saver — 3.1 Flash-Lite pehle, shak ho to 3.6 Flash (sabse kam kharcha)'], ['auto', 'Auto (3.6 Flash → 3.8 → 3.5)'], ['gemini-3.1-flash-lite', '3.1 Flash-Lite — sabse sasta ($0.25 in / $1.50 out)'], ['gemini-3.5-flash-lite', '3.5 Flash-Lite — sasta ($0.30 in / $2.50 out)'], ['gemini-3.6-flash', '3.6 Flash ($1.50 in / $7.50 out)'], ['gemini-3.8-flash', '3.8 Flash'], ['gemini-3.5-flash', '3.5 Flash']],
    },
    priceNote: 'Gemini ka rate AI Fee → Google price list se lagta hai.',
  },
  sarvam: {
    label: 'Sarvam AI (Indian)', kind: 'sarvam', jobs: ['stt', 'brain'],
    blurb: 'Bharat ka AI — Hindi / Hinglish + 10 Indian bhashayein. Ek hi key se voice → text (Saaras) aur samajhna (Sarvam 105B). Voice note 30 second tak (lamba ho to Gemini).',
    keyUrl: 'https://dashboard.sarvam.ai',
    steps: ['dashboard.sarvam.ai kholiye → Sign up / Login (₹100 free credit milta hai)', 'API Keys → "Create new key"', 'Key (sk_…) copy karke yahan daaliye → Save → Test'],
    models: {
      stt: [['saaras:v3', 'Saaras v3'], ['saaras:v4', 'Saaras v4 (latest)']],
      brain: [['sarvam-105b', 'Sarvam 105B'], ['sarvam-105b-conversations', 'Sarvam 105B Chat']],
    },
    modes: [['translit', 'Roman Hinglish — "Ramesh ko 2 bori cement" (recommended)'], ['codemix', 'Code-mix (Hindi Devanagari + English words)'], ['transcribe', 'Devanagari Hindi']],
    price: { in: 10, cache: 0.25, out: 25, min: 0.49 },
    priceNote: 'Sarvam ka 105B rate "introductory" hai (2026 ke end tak) — badle to yahan rate update kariye.',
  },
  openai: {
    label: 'OpenAI-compatible', kind: 'openai', jobs: ['stt', 'brain'],
    blurb: 'Koi bhi OpenAI-style API — OpenAI, Groq, DeepSeek, Together, OpenRouter … Base URL + key + model daaliye.',
    steps: ['Provider ki website par API key banaiye', 'Base URL daaliye (jaise https://api.openai.com/v1 · https://api.groq.com/openai/v1)', 'Model ka naam daaliye (brain: gpt-… / llama-…, voice: whisper-…)', 'Apna rate (₹) daaliye → Save → Test'],
    examples: [['https://api.openai.com/v1', 'gpt-4.1-mini', 'whisper-1'], ['https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile', 'whisper-large-v3']],
  },
};
export const JOB_LABEL = { stt: 'Voice → text', brain: 'AI brain (samajhna)' };

const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const missingTable = (e) => /pk_ai_(keys|setup|alerts)|schema cache|does not exist|relation/i.test(String((e && e.message) || e));

/* ---------------- setup (cached 30 s per server instance) ---------------- */
let cache = null, cacheAt = 0;
export const resetAiSetup = () => { cache = null; cacheAt = 0; };
function infoOf(row) {
  const kind = row.kind || (row.provider === 'gemini' ? 'gemini' : row.provider === 'sarvam' ? 'sarvam' : 'openai');
  const cat = CATALOG[kind] || CATALOG.openai, dp = cat.price || {};
  let key = '';
  try { key = row.enc ? open(row.enc) : ''; } catch (e) { key = ''; }
  const num = (v, d) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));
  return {
    id: row.provider, kind, label: row.label || cat.label, key, keySource: key ? 'panel' : null, keyTail: row.key_tail || '',
    base: kind === 'sarvam' ? `${SARVAM_BASE}/v1` : String(row.base_url || '').replace(/\/+$/, ''),
    stt_model: row.stt_model || (cat.models ? cat.models.stt[0][0] : ''), brain_model: row.brain_model || (cat.models ? cat.models.brain[0][0] : ''),
    stt_mode: row.stt_mode || 'translit', enabled: row.enabled !== false,
    price: { in: num(row.price_in, dp.in ?? 0), cache: num(row.price_cache, dp.cache ?? 0), out: num(row.price_out, dp.out ?? 0), min: num(row.price_min, dp.min ?? 0) },
    row,
  };
}
const envGemini = (s) => { const g = s.providers.gemini; if (g && g.keySource !== 'panel') { g.key = geminiKey(); g.keySource = g.key ? 'env' : null; } return s; };
export async function loadSetup(sb, { fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cacheAt < 30000) return envGemini(cache);   // the Vercel key is always read fresh
  const out = { ready: false, stt: 'gemini', brain: 'gemini', backup: true, providers: {} };
  try {
    const [s, k] = await Promise.all([sb.from('pk_ai_setup').select('*').eq('id', 1).maybeSingle(), sb.from('pk_ai_keys').select('*')]);
    if (s.error || k.error) { if (!missingTable(s.error || k.error)) throw s.error || k.error; }
    else {
      out.ready = true;
      if (s.data) Object.assign(out, { stt: s.data.stt_provider || 'gemini', brain: s.data.brain_provider || 'gemini', backup: s.data.backup_gemini !== false, updated_at: s.data.updated_at, updated_by: s.data.updated_by });
      for (const r of k.data || []) out.providers[r.provider] = infoOf(r);
    }
  } catch (e) { /* the AI must keep working even if this read fails → Gemini */ }
  // Gemini always exists: panel key if saved, else the Vercel key
  out.providers.gemini = out.providers.gemini || infoOf({ provider: 'gemini', kind: 'gemini' });
  cache = out; cacheAt = Date.now();
  return envGemini(out);
}
/** can this provider do this job right now? */
export function usable(p, job) {
  if (!p || !p.enabled || !p.key) return false;
  if (p.kind === 'openai') return !!(p.base && (job === 'stt' ? p.stt_model : p.brain_model));
  return true;
}
/** v70 Saver: the cheap model answers first; ai-chat asks the strong one only when that answer looks unsure */
export const SAVER_FIRST = 'gemini-3.1-flash-lite', SAVER_CHECK = 'gemini-3.6-flash';
export const geminiModelsFor = (p, job, defaults) => {
  const m = job === 'stt' ? p.stt_model : p.brain_model;
  if (m === 'saver') return [...new Set([SAVER_FIRST, ...defaults])];
  return !m || m === 'auto' ? defaults : [...new Set([m, ...defaults])];
};
/** the AI that should do this job + the Gemini backup (null when not possible) */
export function plan(setup, job) {
  const chosen = setup.providers[setup[job]] || setup.providers.gemini, g = setup.providers.gemini;
  const primary = usable(chosen, job) ? chosen : null;
  const backup = setup.backup && g !== primary && usable(g, job) ? g : null;
  return { chosen, primary, backup, gemini: usable(g, job) ? g : null };
}
export function jobReady(setup, job) { const p = plan(setup, job); return !!(p.primary || p.backup); }
export function jobLabel(setup, job) { const p = plan(setup, job); return (p.primary || p.backup || { label: 'Gemini' }).label; }

/* ---------------- run one job with alert + backup ----------------
   skipPrimary: the chosen AI cannot take this input (e.g. Sarvam voice notes over 30 s) → Gemini does it, no alert */
export async function runJob(sb, setup, job, run, { skipPrimary = false } = {}) {
  const p = plan(setup, job);
  const order = [];
  if (skipPrimary && p.primary && p.primary !== p.gemini) { if (p.gemini) order.push(p.gemini); }
  else {
    if (p.primary) order.push(p.primary);
    if (p.backup) order.push(p.backup);
    if (!p.primary && p.chosen) {
      await alertFail(sb, { provider: p.chosen.id, label: p.chosen.label, job, error: !p.chosen.enabled ? 'Provider band hai (Enabled OFF)' : !p.chosen.key ? 'API key save nahi hai' : 'Model / Base URL adhoora hai', backupUsed: order.length > 0 });
    }
  }
  if (!order.length) { const e = new Error(`${JOB_LABEL[job]} ke liye koi AI tayyar nahi — Super Admin → AI Setup keys dekhiye`); e.code = 'NO_AI'; e.status = 501; throw e; }
  let last;
  for (let i = 0; i < order.length; i++) {
    const prov = order[i];
    try {
      const r = await run(prov);
      markOk(sb, prov);
      return { ...r, provider: prov, backup: prov !== p.primary };
    } catch (e) {
      if (e.noAlert) throw e;                   // e.g. Gemini wants WAV audio → the browser converts and retries
      last = e;
      await alertFail(sb, { provider: prov.id, label: prov.label, job, error: e.message, backupUsed: i < order.length - 1 });
    }
  }
  throw last;
}
async function markOk(sb, p) {
  const r = p.row || {};
  const okAt = r.last_ok_at ? Date.parse(r.last_ok_at) : 0, errAt = r.last_error_at ? Date.parse(r.last_error_at) : 0;
  if (!r.provider || (Date.now() - okAt < 10 * 60000 && errAt <= okAt)) return;
  const now = new Date().toISOString();
  try { await sb.from('pk_ai_keys').update({ last_ok_at: now }).eq('provider', r.provider); r.last_ok_at = now; } catch (e) { /* best effort */ }
}
export async function alertFail(sb, { provider, label, job, error, backupUsed }) {
  const err = clip(error, 300) || 'Unknown error';
  try {
    const now = new Date().toISOString();
    const since = new Date(Date.now() - 3600e3).toISOString();
    const { data: recent } = await sb.from('pk_ai_alerts').select('id').eq('provider', provider).eq('job', job).eq('mailed', true).gte('at', since).limit(1);
    let mailed = false;
    if (!recent || !recent.length) {
      try {
        const { data: em } = await sb.from('pk_protected_emails').select('email');
        const to = (em || []).map((x) => x.email).filter(Boolean);
        if (to.length) {
          const what = `${label || provider} — ${JOB_LABEL[job] || job}`;
          await Promise.race([
            sendMail({ to, subject: `⚠ Bolta Sunta Khata: ${what} fail ho raha hai`,
              text: `${what} kaam nahi kar raha.\n\nError: ${err}\n${backupUsed ? 'Abhi Gemini backup se kaam chal raha hai.' : 'Backup nahi chala — shops ko offline parser / error dikh raha hai.'}\n\nTheek karne ke liye: Super Admin → AI Setup keys → key / model check karke "Test" dabaiye.\n(Yeh email ek ghante mein ek hi baar aata hai.)` }),
            new Promise((_, rej) => setTimeout(() => rej(new Error('mail timeout')), 4000)),
          ]);
          mailed = true;
        }
      } catch (e) { /* email not set up — the bell still shows it */ }
    }
    await sb.from('pk_ai_alerts').insert({ provider, job, error: err, backup_used: !!backupUsed, mailed });
    await sb.from('pk_ai_keys').update({ last_error: err, last_error_at: now }).eq('provider', provider);
  } catch (e) { /* alerts never break the AI */ }
}

/* ---------------- cost of a non-Gemini call (₹ → also $ for the AI Fee report) ---------------- */
export async function costOfProvider(sb, p, { tokens, seconds }) {
  const r = await costRates(sb), usdInr = Number(r.usd_inr) || 86;
  const inr = seconds !== undefined
    ? (Math.ceil(Math.max(0, seconds)) / 60) * p.price.min
    : ((tokens.in || 0) * p.price.in + (tokens.cached || 0) * p.price.cache + (tokens.out || 0) * p.price.out) / 1e6;
  const rate = { in: p.price.in / usdInr, audio: 0, out: p.price.out / usdInr, cache: p.price.cache / usdInr };
  return { inr: Math.round(inr * 1e6) / 1e6, usd: Math.round((inr / usdInr) * 1e8) / 1e8, rate, usd_inr: usdInr, listed: true };
}
/** one pk_ai_usage row for a call whose cost we already know · never throws */
export async function logUsageCost(sb, { clientId = null, userId = null, userName = null, note = null, kind, model, tokens, cost, free = false }) {
  try {
    const t = tokens || { in: 0, audio: 0, cached: 0, out: 0 };
    const row = { client_id: clientId === null || clientId === undefined ? null : String(clientId), user_id: userId, kind, model, in_tokens: t.in || 0, audio_tokens: t.audio || 0, out_tokens: t.out || 0, cost_inr: cost.inr, free,
      cached_tokens: t.cached || 0, cost_usd: cost.usd, rate_in: cost.rate.in, rate_audio: cost.rate.audio, rate_out: cost.rate.out, rate_cache: cost.rate.cache, usd_inr: cost.usd_inr,
      user_name: userName ? String(userName).slice(0, 60) : null, note: note ? String(note).slice(0, 120) : null };
    const { data, error } = await sb.from('pk_ai_usage').insert(row).select('id').maybeSingle();
    return { id: data && !error ? data.id : null, tokens: t, cost };
  } catch (e) { return { id: null, tokens: null, cost }; }
}

/* ---------------- OpenAI-style chat (Sarvam + any compatible provider) ---------------- */
const lowerSchema = (s) => {
  if (!s || typeof s !== 'object') return s;
  const o = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'type') o.type = String(v).toLowerCase();
    else if (k === 'properties') o.properties = Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, lowerSchema(pv)]));
    else if (k === 'items') o.items = lowerSchema(v);
    else o[k] = v;
  }
  return o;
};
export const toOpenAiTools = (tools) => tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: lowerSchema(t.parameters || { type: 'OBJECT', properties: {} }) } }));
async function postJson(url, headers, body, timeoutMs) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctl.signal });
    const j = await r.json().catch(() => ({}));
    return { r, j };
  } catch (e) { throw Object.assign(new Error(e.name === 'AbortError' ? 'AI ne time par jawab nahi diya' : e.message), { status: 504 }); }
  finally { clearTimeout(timer); }
}
const errText = (j, r) => clip((j && (j.error && (j.error.message || j.error.code || (typeof j.error === 'string' && j.error)) || j.message || j.detail)) || `HTTP ${r.status}`, 240);
const authHeaders = (p) => (p.kind === 'sarvam' ? { 'api-subscription-key': p.key, Authorization: `Bearer ${p.key}` } : { Authorization: `Bearer ${p.key}` });
/** → { calls: [{name, args}], text, tokens, model } (raw — the caller sanitizes) */
/* v66: no "thinking" for bill commands — the answer is one short function call.
   Sarvam 105B: reasoning_effort null · OpenRouter: reasoning.effort "none" · others: reasoning_effort "none".
   A provider / model that rejects it is remembered (per server, 6 h) and called without it. */
const NO_THINK_BAD = new Map();
function noThink(p) {
  const k = `${p.id}|${p.brain_model}`, at = NO_THINK_BAD.get(k);
  if (at && Date.now() - at < 6 * 3600e3) return null;
  if (p.kind === 'sarvam') return /conversations/.test(String(p.brain_model)) ? null : { reasoning_effort: null };
  if (/openrouter\.ai/i.test(p.base)) return { reasoning: { effort: 'none', exclude: true } };
  return { reasoning_effort: 'none' };
}
const thinkRejected = (r, j) => (r.status === 400 || r.status === 422) && /reason|think|effort|unrecognized|unsupported|not support|extra/i.test(errText(j, r));
export async function openAiChat(p, { system, message, tools, timeoutMs = 25000, maxTokens = 800 }) {
  const url = `${p.base}/chat/completions`;
  const nt = noThink(p);
  // v66: static system text first (cacheable), the shop's data + message in the user turn
  const base = { model: p.brain_model, messages: [{ role: 'system', content: system }, { role: 'user', content: message }], tools: toOpenAiTools(tools), tool_choice: 'required', temperature: 0, max_tokens: maxTokens };
  let body = nt ? { ...base, ...nt } : base;
  let { r, j } = await postJson(url, authHeaders(p), body, timeoutMs);
  if (nt && thinkRejected(r, j)) { NO_THINK_BAD.set(`${p.id}|${p.brain_model}`, Date.now()); body = base; ({ r, j } = await postJson(url, authHeaders(p), body, timeoutMs)); }
  if (r.status === 400 && /tool_choice|required/i.test(errText(j, r))) ({ r, j } = await postJson(url, authHeaders(p), { ...body, tool_choice: 'auto' }, timeoutMs));
  // thinking ate the whole budget (model cannot switch it off) → one retry with more room
  if (r.ok && j.choices && j.choices[0] && j.choices[0].finish_reason === 'length' && !((j.choices[0].message || {}).tool_calls || []).length) ({ r, j } = await postJson(url, authHeaders(p), { ...body, max_tokens: 2048 }, timeoutMs));
  if (!r.ok) {
    const e = new Error(`${p.label}: ${errText(j, r)}`); e.status = r.status;
    if (r.status === 401 || r.status === 403) e.code = 'AI_KEY';
    throw e;
  }
  const msg = (j.choices && j.choices[0] && j.choices[0].message) || {};
  const calls = (msg.tool_calls || []).map((tc) => {
    const f = tc.function || {}; let args = f.arguments;
    if (typeof args === 'string') { try { args = JSON.parse(args || '{}'); } catch (e) { args = {}; } }
    return { name: f.name, args };
  });
  const u = j.usage || {};
  const cached = Number((u.prompt_tokens_details || {}).cached_tokens) || 0;
  const tokens = { in: Math.max(0, (Number(u.prompt_tokens) || 0) - cached), audio: 0, cached, out: Number(u.completion_tokens) || 0 };
  const content = typeof msg.content === 'string' ? msg.content : '';
  if (!calls.length && content) calls.push(...callsInText(content));   // v57: some models write the call as text
  return { calls, text: content, tokens, model: j.model || p.brain_model };
}

/* v57: a function call written as TEXT — [{"name":"add_item","parameters":{...}}], {"name":..,"arguments":..},
   in ``` fences, cut off, or with a runaway number (an HSN of 40 digits). → [{ name, args }] */
export function callsInText(text) {
  let t = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/gi, '').trim();
  const at = t.search(/[[{]/); if (at < 0 || !/"name"\s*:/.test(t)) return [];
  t = t.slice(at).replace(/(\d{12})\d{4,}/g, '$1');              // stop a looping number
  const tryParse = (x) => { try { return JSON.parse(x); } catch (e) { return undefined; } };
  let v = tryParse(t);
  if (v === undefined) {                                           // close what was left open
    let s = t.replace(/,\s*$/, ''), inStr = false, esc = false; const stack = [];
    for (const ch of s) {
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true; else if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']'); else if (ch === '}' || ch === ']') stack.pop();
    }
    if (inStr) s += '"';
    s = s.replace(/,\s*"[^"]*"\s*:?\s*"?$/, '').replace(/[,:]\s*$/, '');
    v = tryParse(s + stack.reverse().join(''));
    if (v === undefined) {                                         // last try: the last complete key
      const cut = s.lastIndexOf(',');
      if (cut > 0) v = tryParse(s.slice(0, cut) + stack.join(''));
    }
  }
  if (v === undefined) {                                           // flat fields by pattern
    const name = (t.match(/"name"\s*:\s*"([a-z_]+)"/) || [])[1]; if (!name) return [];
    const args = {}; const body = t.slice(t.search(/"(parameters|arguments|args)"/) + 1 || 0);
    for (const m of body.matchAll(/"([a-z_]+)"\s*:\s*("((?:[^"\\]|\\.)*)"|-?\d+(?:\.\d+)?|true|false)/g)) if (m[1] !== 'name' || args.name === undefined) args[m[1]] = m[3] !== undefined ? m[3] : JSON.parse(m[2]);
    delete args.parameters; return [{ name, args }];
  }
  const list = Array.isArray(v) ? v : v && Array.isArray(v.tool_calls) ? v.tool_calls : [v];
  return list.filter((c) => c && typeof c === 'object').map((c) => {
    const f = c.function || c; let args = f.parameters ?? f.arguments ?? f.args ?? {};
    if (typeof args === 'string') args = tryParse(args) || {};
    return { name: f.name, args };
  }).filter((c) => typeof c.name === 'string');
}

/* ---------------- speech-to-text (Sarvam Saaras + OpenAI-style /audio/transcriptions) ---------------- */
const EXT = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/mp3': 'mp3', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/flac': 'flac' };
async function postForm(url, headers, fd, timeoutMs) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { method: 'POST', headers, body: fd, signal: ctl.signal });
    const j = await r.json().catch(() => ({}));
    return { r, j };
  } catch (e) { throw Object.assign(new Error(e.name === 'AbortError' ? 'AI ne time par jawab nahi diya' : e.message), { status: 504 }); }
  finally { clearTimeout(timer); }
}
/** → { text, model } */
export async function speechToText(p, { buf, mime, lang, hint = '', timeoutMs = 25000 }) {
  const type = mime === 'audio/mp3' ? 'audio/mpeg' : mime;
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type }), `voice.${EXT[mime] || 'webm'}`);
  let url, headers;
  if (p.kind === 'sarvam') {
    url = `${SARVAM_BASE}/speech-to-text`; headers = { 'api-subscription-key': p.key };
    fd.append('model', p.stt_model || 'saaras:v3');
    fd.append('mode', ['translit', 'transcribe', 'codemix'].includes(p.stt_mode) ? p.stt_mode : 'translit');
    fd.append('language_code', lang === 'en-IN' ? 'en-IN' : 'hi-IN');
  } else {
    url = `${p.base}/audio/transcriptions`; headers = { Authorization: `Bearer ${p.key}` };
    fd.append('model', p.stt_model); fd.append('response_format', 'json');
    fd.append('language', lang === 'en-IN' ? 'en' : 'hi');
    if (hint) fd.append('prompt', clip(hint, 800));
  }
  const { r, j } = await postForm(url, headers, fd, timeoutMs);
  if (!r.ok) {
    const e = new Error(`${p.label}: ${errText(j, r)}`); e.status = r.status;
    if (r.status === 401 || r.status === 403) e.code = 'AI_KEY';
    throw e;
  }
  return { text: clip(j.transcript ?? j.text ?? '', 500), model: p.kind === 'sarvam' ? `sarvam ${p.stt_model || 'saaras:v3'}` : p.stt_model };
}
/** 1 second of silence (16 kHz mono WAV) — for the "Test" button */
export function silentWav(ms = 1000) {
  const n = Math.round(16 * ms), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  return b;
}

/* ---------------- panel helpers (Super Admin API) ---------------- */
export function publicView(setup) {
  const list = Object.values(setup.providers).map((p) => ({
    id: p.id, kind: p.kind, label: p.label, builtin: p.id === 'gemini' || p.id === 'sarvam',
    has_key: !!p.key, key_source: p.keySource, key_tail: p.keySource === 'env' ? (p.key || '').slice(-4) : p.keyTail,
    base_url: p.kind === 'openai' ? p.base : '', stt_model: p.stt_model, brain_model: p.brain_model, stt_mode: p.stt_mode, enabled: p.enabled,
    price: p.price, usable: { stt: usable(p, 'stt'), brain: usable(p, 'brain') },
    last_ok_at: p.row.last_ok_at || null, last_error: p.row.last_error || null, last_error_at: p.row.last_error_at || null,
  }));
  if (!setup.providers.sarvam) list.push({ id: 'sarvam', kind: 'sarvam', label: CATALOG.sarvam.label, builtin: true, has_key: false, key_source: null, key_tail: '', stt_model: CATALOG.sarvam.models.stt[0][0], brain_model: CATALOG.sarvam.models.brain[0][0], stt_mode: 'translit', enabled: true, price: { ...CATALOG.sarvam.price }, usable: { stt: false, brain: false } });
  const order = (x) => (x.id === 'gemini' ? 0 : x.id === 'sarvam' ? 1 : 2);
  list.sort((a, b) => order(a) - order(b) || String(a.label).localeCompare(String(b.label)));
  return { ready: setup.ready, stt: setup.stt, brain: setup.brain, backup: setup.backup, updated_at: setup.updated_at || null, updated_by: setup.updated_by || null, providers: list, catalog: CATALOG };
}
const NUM = (v) => (v === '' || v === null || v === undefined ? null : Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) < 1e6 ? Number(v) : NaN);
export async function saveProvider(sb, body, by) {
  let id = String(body.provider || '');
  const isNew = id === 'new';
  if (isNew) id = `c_${Math.random().toString(36).slice(2, 8)}`;
  if (!/^(gemini|sarvam|c_[a-z0-9]{4,12})$/.test(id)) throw Object.assign(new Error('Provider nahi mila'), { status: 400 });
  const kind = id === 'gemini' ? 'gemini' : id === 'sarvam' ? 'sarvam' : 'openai';
  const { data: cur } = await sb.from('pk_ai_keys').select('*').eq('provider', id).maybeSingle();
  if (!isNew && kind === 'openai' && !cur) throw Object.assign(new Error('Provider nahi mila'), { status: 404 });
  const row = { provider: id, kind, updated_at: new Date().toISOString(), updated_by: by };
  if (kind === 'openai') {
    const label = clip(body.label, 40); if (!label) throw Object.assign(new Error('Provider ka naam daaliye (jaise OpenAI, Groq)'), { status: 400 });
    const base = String(body.base_url || '').trim().replace(/\/+$/, '');
    if (!/^https:\/\/[a-z0-9.-]+(:\d+)?(\/[\w./-]*)?$/i.test(base)) throw Object.assign(new Error('Base URL https:// se shuru hona chahiye (jaise https://api.openai.com/v1)'), { status: 400 });
    Object.assign(row, { label, base_url: base });
  }
  const model = (v) => clip(v, 80).replace(/[^\w.:/@-]/g, '');
  if ('stt_model' in body) row.stt_model = model(body.stt_model) || null;
  if ('brain_model' in body) row.brain_model = model(body.brain_model) || null;
  if ('stt_mode' in body) row.stt_mode = ['translit', 'transcribe', 'codemix'].includes(body.stt_mode) ? body.stt_mode : 'translit';
  for (const [k, f] of [['price_in', 'price_in'], ['price_cache', 'price_cache'], ['price_out', 'price_out'], ['price_min', 'price_min']]) {
    if (!(k in body)) continue;
    const v = NUM(body[k]); if (Number.isNaN(v)) throw Object.assign(new Error('Rate sahi number mein daaliye'), { status: 400 }); row[f] = v;
  }
  if ('enabled' in body) row.enabled = body.enabled !== false;
  const key = String(body.api_key || '').trim();
  if (key) {
    if (key.length < 8 || key.length > 400 || /\s/.test(key)) throw Object.assign(new Error('API key sahi nahi lag rahi (khali jagah / bahut chhoti)'), { status: 400 });
    row.enc = seal(key); row.key_tail = key.slice(-4);
  } else if (body.clear_key) { row.enc = null; row.key_tail = null; }
  if (row.enc !== undefined || 'enabled' in body) { row.last_error = null; row.last_error_at = null; }
  const { error } = cur ? await sb.from('pk_ai_keys').update(row).eq('provider', id) : await sb.from('pk_ai_keys').insert(row);
  if (error) throw Object.assign(new Error(missingTable(error) ? 'Pehle supabase/v20-upgrade.sql chalaiye' : error.message), { status: missingTable(error) ? 501 : 500 });
  resetAiSetup();
  return { ok: true, provider: id };
}
