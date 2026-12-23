// Gemini REST helper (server only). The API key comes from process.env.GEMINI_API_KEY and never reaches the browser.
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
export async function geminiGenerate(body, { timeoutMs = 15000, models = geminiModels() } = {}) {
  const key = geminiKey();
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
/** tokens of one generateContent reply: { in, audio, out } (thinking tokens count as output) */
export function usageOf(json) {
  const u = (json && json.usageMetadata) || {};
  const audio = (u.promptTokensDetails || []).filter((d) => d.modality === 'AUDIO').reduce((a, d) => a + (Number(d.tokenCount) || 0), 0);
  const prompt = Number(u.promptTokenCount) || 0;
  return { in: Math.max(0, prompt - audio), audio, out: (Number(u.candidatesTokenCount) || 0) + (Number(u.thoughtsTokenCount) || 0) };
}
export const COST_DEFAULT = { in_usd: 0.30, audio_usd: 1.00, out_usd: 2.50, usd_inr: 86 };
let costCache = null, costAt = 0;
/** Google price list as saved by the Super Admin in pk_ai_cost (cached 60 s) */
export async function costRates(sb) {
  if (costCache && Date.now() - costAt < 60000) return costCache;
  try { const { data } = await sb.from('pk_ai_cost').select('*').eq('id', 1).maybeSingle(); costCache = { ...COST_DEFAULT, ...(data || {}) }; } catch (e) { costCache = { ...COST_DEFAULT }; }
  costAt = Date.now(); return costCache;
}
export const costInr = (t, r) => Math.round(((t.in * Number(r.in_usd) + t.audio * Number(r.audio_usd) + t.out * Number(r.out_usd)) / 1e6) * Number(r.usd_inr) * 1e6) / 1e6;
/** one row in pk_ai_usage · never throws (before v11 SQL the table is missing — the AI still works) */
export async function logUsage(sb, { clientId = null, userId = null, kind, model, json, free = false }) {
  try {
    const t = usageOf(json), r = await costRates(sb);
    await sb.from('pk_ai_usage').insert({ client_id: clientId === null || clientId === undefined ? null : String(clientId), user_id: userId, kind, model, in_tokens: t.in, audio_tokens: t.audio, out_tokens: t.out, cost_inr: costInr(t, r), free });
  } catch (e) { /* usage log is best-effort */ }
}
export const resetCostCache = () => { costCache = null; costAt = 0; };
