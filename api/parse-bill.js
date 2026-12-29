// POST /api/parse-bill — optional AI understanding of a spoken / typed bill (Gemini).
// Used only when the offline parser in parser.js is unsure. Needs GEMINI_API_KEY in Vercel env.
// body: { action?: 'status', text, items:[{name,unit,rate}], parties:[{name}] }
// The browser maps the returned names back to real stock items with the same fuzzy matcher.
import { handler, getCaller, HttpError } from './_lib/common.js';

const MODELS = () => [...new Set([process.env.GEMINI_MODEL, 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-2.5-flash'].filter(Boolean))];
const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, n);

function prompt(text, items, parties) {
  return `You read short sales messages from small Indian shopkeepers (Hindi, Hinglish, English, Devanagari or Roman script, often voice-typed).
Extract ONE bill or ONE payment. Reply with JSON only, no prose, in exactly this shape:
{"intent":"sale"|"payment"|"unknown","party_name":string|null,"payment_mode":"cash"|"credit"|null,"amount":number|null,
 "lines":[{"item":string,"qty":number,"unit":string|null,"amount":number|null,"amount_kind":"rate"|"total"|null}]}
Rules:
- Ignore filler words (aaj, kal, humne, maine, ko, ke, ka, ki, diye, diya, bheja, becha, bill banao, rupay, rs...).
- party_name = the customer (e.g. "ramesh ko" → "Ramesh"). Prefer a name from KNOWN PARTIES when it clearly refers to one.
- item = the product. Prefer the exact name from SHOP ITEMS when it clearly refers to one; otherwise give the spoken product name.
- Convert number words: das=10, bees=20, sau=100, hazaar=1000, lakh=100000, "das hazaar"=10000, 1.5k=1500.
- amount_kind: "rate" for per-unit price ("380 ka", "per piece", "@ 50", "rate 65", "8 rupaye ke hisaab se", "aath rupaye ka ek"); "total" for whole amount ("total", "kul", "mein", "for 2500").
  If unclear, use null.
- payment: "X ne 2000 jama kiye", "X se 5000 mile", "received 2000 from X" → intent "payment", amount = money received, lines = [].
- payment_mode "cash" if cash/nakad/UPI/paid is said, "credit" if udhaar/baaki is said, else null.
SHOP ITEMS: ${JSON.stringify(items)}
KNOWN PARTIES: ${JSON.stringify(parties)}
MESSAGE: ${JSON.stringify(text)}`;
}

function sanitize(j) {
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v) * 1000) / 1000 : null);
  const out = {
    intent: ['sale', 'payment', 'unknown'].includes(j.intent) ? j.intent : 'unknown',
    party_name: j.party_name ? clip(j.party_name, 60) : null,
    payment_mode: ['cash', 'credit'].includes(j.payment_mode) ? j.payment_mode : null,
    amount: num(j.amount),
    lines: [],
  };
  for (const l of Array.isArray(j.lines) ? j.lines.slice(0, 20) : []) {
    if (!l || !l.item) continue;
    out.lines.push({ item: clip(l.item, 100), qty: num(l.qty) || 1, unit: l.unit ? clip(l.unit, 20) : null, amount: num(l.amount), amount_kind: ['rate', 'total'].includes(l.amount_kind) ? l.amount_kind : null });
  }
  return out;
}

export default handler(async (req, body) => {
  await getCaller(req); // only logged-in Pree Khata users can use the AI
  const key = process.env.GEMINI_API_KEY;
  if (body.action === 'status') return { ai: !!key, model: key ? MODELS()[0] : null };
  if (!key) { const e = new HttpError(501, 'AI parsing is not configured (add GEMINI_API_KEY in Vercel)'); e.code = 'NO_AI'; throw e; }

  const text = clip(body.text, 600).trim();
  if (!text) throw new HttpError(400, 'text required');
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 400).map((i) => ({ name: clip(i.name, 80), unit: clip(i.unit, 16) }));
  const parties = (Array.isArray(body.parties) ? body.parties : []).slice(0, 400).map((p) => clip(p.name, 60));

  let lastErr = 'AI did not respond';
  for (const model of MODELS()) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 9000);
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt(text, items, parties) }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } }),
      });
      if (r.status === 404) { lastErr = `model ${model} not found`; continue; }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { lastErr = (j.error && j.error.message) || `Gemini HTTP ${r.status}`; if (r.status === 400 || r.status === 403) break; continue; }
      const txt = ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).map((p) => p.text || '').join('').replace(/^```(?:json)?|```$/gm, '').trim();
      let parsed; try { parsed = JSON.parse(txt); } catch { lastErr = 'AI returned invalid JSON'; continue; }
      return { ok: true, model, result: sanitize(parsed) };
    } catch (e) {
      lastErr = e.name === 'AbortError' ? 'AI timed out' : e.message;
    } finally { clearTimeout(timer); }
  }
  throw new HttpError(502, `AI parsing failed: ${lastErr}`);
});
