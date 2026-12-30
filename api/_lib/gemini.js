// Gemini REST helper (server only). The API key comes from process.env.GEMINI_API_KEY and never reaches the browser.
import { walletLow } from './push.js';
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_MODEL = 'gemini-2.5-flash';

/** Model order: GEMINI_MODEL (if set) → gemini-3.6-flash (Google sends 3.5-flash there) → 3.8-flash → 2.5-flash.
 *  v11.4: gemini-2.5-flash is retired (HTTP 404) — trying it first cost one extra round trip on every call. */
export const geminiModels = () => [...new Set([process.env.GEMINI_MODEL, 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.5-flash', DEFAULT_MODEL].filter(Boolean))];
/** "No thinking" for each model family — thinking tokens eat maxOutputTokens (v11.4: voice transcripts were cut off on 3.x) */
export const thinkOff = (model) => (/^gemini-2\.5-flash/.test(model) ? { thinkingBudget: 0 } : /^gemini-3[\d.]*-flash/.test(model) ? { thinkingLevel: 'minimal' } : null);
export const geminiKey = () => (process.env.GEMINI_API_KEY || '').trim();

/**
 * Calls generateContent, trying the next model only when a model is not found.
 * @returns {Promise<{model:string, json:object}>}
 */
export async function geminiGenerate(body, { timeoutMs = 15000, models = geminiModels(), key: keyIn = '' } = {}) {
  const key = String(keyIn || '').trim() || geminiKey();     // v26: a key saved in Super Admin → AI Setup keys wins over GEMINI_API_KEY
  if (!key) { const e = new Error('GEMINI_API_KEY is not set'); e.code = 'NO_AI'; e.status = 501; throw e; }
  let last = 'Gemini did not respond';
  for (const model of models) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const b = { ...body }, t = thinkOff(model);
      if (t) b.generationConfig = { ...(b.generationConfig || {}), thinkingConfig: t };     // fast replies, full answer
      const post = (x) => fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(x),
      });
      let r = await post(b);
      let j = await r.json().catch(() => ({}));
      if (r.status === 400 && t && /think/i.test((j.error && j.error.message) || '')) {   // a model that does not know this setting → once without it
        const { thinkingConfig, ...gc } = b.generationConfig; b.generationConfig = gc;
        r = await post(b); j = await r.json().catch(() => ({}));
      }
      if (r.status === 404) { last = `model ${model} not found`; continue; }
      if (!r.ok) {
        last = (j.error && j.error.message) || `Gemini HTTP ${r.status}`;
        const e = new Error(last); e.status = r.status;
        if (r.status === 400 || r.status === 401 || r.status === 403) { e.code = 'AI_KEY'; throw e; }   // bad key / bad request: no point retrying
        continue;
      }
      return { model, json: j };
    } catch (e) {
      if (e.code === 'AI_KEY') throw e;
      last = e.name === 'AbortError' ? 'Gemini timed out' : e.message;
    } finally { clearTimeout(timer); }
  }
  const e = new Error(last); e.status = 502; throw e;
}

/** Light check used by /api/health: is the key valid and the model reachable? */
export async function geminiVerify() {
  const key = geminiKey();
  if (!key) return { ok: false, missing: true };
  for (const model of geminiModels()) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 6000);
    try {
      const r = await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}`, { headers: { 'x-goog-api-key': key }, signal: ctl.signal });
      if (r.ok) return { ok: true, model };
      if (r.status === 404) continue;
      const j = await r.json().catch(() => ({}));
      return { ok: false, model, error: (j.error && j.error.message) || `HTTP ${r.status}` };
    } catch (e) {
      return { ok: false, model, error: e.name === 'AbortError' ? 'Gemini did not answer in 6 s' : e.message };
    } finally { clearTimeout(timer); }
  }
  return { ok: false, error: 'No Gemini model available for this key' };
}

/* ---------- v11: the Super Admin's real Gemini cost (server only, never sent to clients) ---------- */
/** tokens of one generateContent reply: { in, audio, cached, out } (thinking tokens count as output) */
export function usageOf(json) {
  const u = (json && json.usageMetadata) || {};
  const audio = (u.promptTokensDetails || []).filter((d) => d.modality === 'AUDIO').reduce((a, d) => a + (Number(d.tokenCount) || 0), 0);
  const prompt = Number(u.promptTokenCount) || 0, cached = Math.min(Number(u.cachedContentTokenCount) || 0, prompt);
  return { in: Math.max(0, prompt - audio - cached), audio, cached, out: (Number(u.candidatesTokenCount) || 0) + (Number(u.thoughtsTokenCount) || 0) };
}
export const COST_DEFAULT = { in_usd: 0.30, audio_usd: 1.00, out_usd: 2.50, usd_inr: 86 };
let costCache = null, costAt = 0, priceCache = null;
/** ₹ per $ and the fallback price (pk_ai_cost) + the official per-model list (pk_ai_prices, v14) · cached 60 s */
export async function costRates(sb) {
  if (costCache && Date.now() - costAt < 60000) return costCache;
  try { const { data } = await sb.from('pk_ai_cost').select('*').eq('id', 1).maybeSingle(); costCache = { ...COST_DEFAULT, ...(data || {}) }; } catch (e) { costCache = { ...COST_DEFAULT }; }
  try { const { data, error } = await sb.from('pk_ai_prices').select('*'); priceCache = error ? [] : data || []; } catch (e) { priceCache = []; }
  costAt = Date.now(); return costCache;
}
const istDay = (d = new Date()) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
/** the official price row for this model on this day (exact name, else the longest listed name it starts with) */
export function priceFor(model, list = priceCache || [], day = istDay()) {
  const m = String(model || '').replace(/^models\//, '').toLowerCase();
  const names = [...new Set(list.map((r) => String(r.model).toLowerCase()))].filter((n) => m === n || m.startsWith(`${n}-`)).sort((a, b) => b.length - a.length);
  if (!names.length) return null;
  const rows = list.filter((r) => String(r.model).toLowerCase() === names[0] && String(r.from_date).slice(0, 10) <= day).sort((a, b) => String(b.from_date).localeCompare(String(a.from_date)));
  return rows[0] || null;
}
/** exact cost of one call → { usd, inr, rate:{in,audio,out,cache}, usd_inr } */
export function costOf(t, r, model) {
  const p = priceFor(model) || { in_usd: r.in_usd, audio_usd: r.audio_usd, out_usd: r.out_usd, cache_usd: Number(r.in_usd) / 10 };
  const rate = { in: Number(p.in_usd) || 0, audio: Number(p.audio_usd) || 0, out: Number(p.out_usd) || 0, cache: Number(p.cache_usd) || 0 };
  const usd = (t.in * rate.in + t.audio * rate.audio + (t.cached || 0) * rate.cache + t.out * rate.out) / 1e6;
  return { usd: Math.round(usd * 1e8) / 1e8, inr: Math.round(usd * Number(r.usd_inr) * 1e6) / 1e6, rate, usd_inr: Number(r.usd_inr), listed: !!priceFor(model) };
}
export const costInr = (t, r, model) => costOf(t, r, model).inr;
/** one row in pk_ai_usage → { id, cost } · never throws (the AI still works if the log fails) */
export async function logUsage(sb, { clientId = null, userId = null, userName = null, note = null, kind, model, json, free = false }) {
  try {
    const t = usageOf(json), r = await costRates(sb), k = costOf(t, r, model);
    const base = { client_id: clientId === null || clientId === undefined ? null : String(clientId), user_id: userId, kind, model, in_tokens: t.in, audio_tokens: t.audio, out_tokens: t.out, cost_inr: k.inr, free };
    const v14 = { ...base, cached_tokens: t.cached, cost_usd: k.usd, rate_in: k.rate.in, rate_audio: k.rate.audio, rate_out: k.rate.out, rate_cache: k.rate.cache, usd_inr: k.usd_inr, user_name: userName ? String(userName).slice(0, 60) : null, note: note ? String(note).slice(0, 120) : null };
    let { data, error } = await sb.from('pk_ai_usage').insert(v14).select('id').maybeSingle();
    if (error && /column|schema cache/i.test(error.message)) ({ data, error } = await sb.from('pk_ai_usage').insert(base).select('id').maybeSingle());   // before v14 SQL
    return { id: data && !error ? data.id : null, tokens: t, cost: k };
  } catch (e) { return { id: null, tokens: null, cost: null }; }
}
/** v14: charge the shop for one Gemini call (token cost + service + GST).  null = not charged / before v14 SQL */
export async function chargeTokens(sb, { client, caller, kind, usage, note, meta }) {
  if (!client || caller.profile.role === 'admin' || !usage) return null;
  if (!usage.cost && client.ai_price_mode !== 'fixed') return null;     // v50: fixed price needs no token cost
  const { data, error } = await sb.rpc('pk_wallet_charge_tokens', { p_client: String(client.id), p_user: caller.user.id,
    p_by: `${(caller.profile.display_name || '').trim() || caller.profile.login_id}`, p_note: note, p_kind: kind,
    p_token_inr: usage.cost ? usage.cost.inr : 0, p_usage_id: usage.id, p_meta: meta || {} });
  if (error) return { error: /WALLET_EMPTY/.test(error.message) ? 'WALLET_EMPTY' : error.message, missing: /pk_wallet_charge_tokens|does not exist|schema cache/i.test(error.message) };
  if (data && data.balance !== undefined && data.balance !== null) await walletLow(sb, client, Number(data.balance), WALLET_LOW_AT);   // v37: phone notification, once a day
  return data;
}
export const WALLET_LOW_AT = 20;
export const resetCostCache = () => { costCache = null; costAt = 0; priceCache = null; };
