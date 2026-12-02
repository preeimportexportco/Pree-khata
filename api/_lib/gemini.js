// Gemini REST helper (server only). The API key comes from process.env.GEMINI_API_KEY and never reaches the browser.
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_MODEL = 'gemini-2.5-flash';

/** Model order: GEMINI_MODEL (if set) → gemini-2.5-flash → newer flash models (used only if Google retires a model, HTTP 404). */
export const geminiModels = () => [...new Set([process.env.GEMINI_MODEL, DEFAULT_MODEL, 'gemini-3.5-flash', 'gemini-3.6-flash'].filter(Boolean))];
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
      const b = { ...body };
      if (/^gemini-2\.5-flash/.test(model)) b.generationConfig = { ...(b.generationConfig || {}), thinkingConfig: { thinkingBudget: 0 } }; // fast replies
      const r = await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(b),
      });
      const j = await r.json().catch(() => ({}));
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
