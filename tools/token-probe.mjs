// Pree Khata · token probe (build 67) — Super Admin / technician tool, runs ON the server only.
// Sends ONE real AI-brain request for a shop's real data and prints the tokens and the provider cost.
// It does NOT charge the wallet, does NOT write pk_ai_usage and does NOT change any data.
//
//   node tools/token-probe.mjs "<shop name>" "<message>" [--old /opt/pree-khata/app] [--model gemini-3.5-flash-lite]
//
// --old <app folder>  also sends the request the way that app folder builds it (build 66 rules / all tools),
//                     so the two can be compared on the same shop and message.
// --model <name>      try one Gemini model instead of the chosen brain (uses the saved Gemini key).
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const oldDir = opt('--old'), forceModel = opt('--model');
const [shopName, message] = args;
if (!shopName || !message) { console.error('usage: node tools/token-probe.mjs "<shop>" "<message>" [--old <dir>] [--model <gemini model>]'); process.exit(2); }

const here = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const load = (dir, f) => import(pathToFileURL(path.join(dir, f)).href);
const NEW = await load(here, 'api/ai-chat.js');
const { serviceClient } = await load(here, 'api/_lib/common.js');
const P = await load(here, 'api/_lib/ai-providers.js');
const G = await load(here, 'api/_lib/gemini.js');

const sb = serviceClient();
const { data: shops, error } = await sb.from('clients').select('id,business_name').ilike('business_name', `%${shopName}%`).limit(5);
if (error) throw error;
if (!shops || shops.length !== 1) { console.error('shop not found / not unique:', (shops || []).map((s) => s.business_name)); process.exit(2); }
const shop = shops[0], cid = shop.id;
const [wh, it, pa, bl] = await Promise.all([
  sb.from('warehouses').select('id,name').eq('client_id', cid).limit(100),
  sb.from('items').select('name,unit').eq('client_id', cid).limit(2000),
  sb.from('parties').select('name').eq('client_id', cid).limit(2000),
  sb.from('bills').select('invoice_no,party_name,total_amount').eq('client_id', cid).not('invoice_no', 'is', null).order('sale_date', { ascending: false }).limit(60),
]);
const recent = new Map();
for (const b of bl.data || []) { const g = recent.get(b.invoice_no) || { p: b.party_name, t: 0 }; g.t += Number(b.total_amount) || 0; recent.set(b.invoice_no, g); }
console.log(`shop: ${shop.business_name} (id ${cid}) · items ${(it.data || []).length} · parties ${(pa.data || []).length} · godowns ${(wh.data || []).length}`);
console.log(`message: ${message}\n`);

const setup = await P.loadSetup(sb, { fresh: true });
const rates = await G.costRates(sb);

async function send(label, system, turn, tools) {
  const est = Math.round((system.length + JSON.stringify(tools).length + turn.length) / 3.6);
  let out;
  if (forceModel) {
    const g = setup.providers ? Object.values(setup.providers).find((p) => p.kind === 'gemini' && p.key) : null;
    const { model, json } = await G.geminiGenerate({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: turn }] }],
      tools: [{ functionDeclarations: tools }], toolConfig: { functionCallingConfig: { mode: 'ANY' } }, generationConfig: { temperature: 0 } }, { key: g ? g.key : '', models: [forceModel] });
    const t = G.usageOf(json), k = G.costOf(t, rates, model);
    out = { model, tokens: t, inr: k.inr, calls: NEW.callsFrom(json) };
  } else {
    const res = await P.runJob(sb, setup, 'brain', async (p) => {
      if (p.kind !== 'gemini') { const r = await P.openAiChat(p, { system, message: turn, tools }); return { raw: r, model: r.model, tokens: r.tokens }; }
      const { model, json } = await G.geminiGenerate({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: turn }] }],
        tools: [{ functionDeclarations: tools }], toolConfig: { functionCallingConfig: { mode: 'ANY' } }, generationConfig: { temperature: 0 } }, { key: p.key, models: P.geminiModelsFor(p, 'brain', G.geminiModels()) });
      return { json, model };
    });
    if (res.json) { const t = G.usageOf(res.json), k = G.costOf(t, rates, res.model); out = { model: res.model, tokens: t, inr: k.inr, calls: NEW.callsFrom(res.json) }; }
    else { const k = await P.costOfProvider(sb, res.provider, { tokens: res.tokens }); out = { model: res.model, tokens: res.tokens, inr: k ? k.inr : null, calls: NEW.callsFrom(null, res.raw) }; }
  }
  const t = out.tokens || {};
  console.log(`── ${label} · ${out.model}`);
  console.log(`   estimate ~${est} · input ${t.in ?? '?'} + cached ${t.cached ?? 0} + audio ${t.audio ?? 0} · output ${t.out ?? '?'} · provider cost ₹${out.inr === null || out.inr === undefined ? '?' : Number(out.inr).toFixed(4)}`);
  const fixed = NEW.tidyCalls ? NEW.tidyCalls(NEW.fixSale(out.calls, message), {}, message, it.data || [], pa.data || []) : NEW.fixSale(out.calls, message);
  console.log(`   tools sent: ${tools.length} · ${fixed.map((c) => `${c.name} ${JSON.stringify(c.args)}`).join(' · ').slice(0, 400)}\n`);
  return out;
}

if (oldDir) {
  const OLD = await load(oldDir, 'api/ai-chat.js');
  const ctx = { shop: String(shop.business_name).slice(0, 80), role: 'client', history: '', purchase: false, pending: '',
    items: OLD.pickFor(message, it.data || [], (i) => i.name).map((i) => `${String(i.name).slice(0, 60)}|${String(i.unit || '').slice(0, 12)}`),
    parties: OLD.pickFor(message, pa.data || [], (p) => p.name, { all: 40, max: 15 }).map((p) => String(p.name).slice(0, 50)),
    warehouses: (wh.data || []).slice(0, 20).map((w) => String(w.name).slice(0, 40)), bills: [] };
  await send('OLD (live app)', OLD.RULES, OLD.userTurn(ctx, message), OLD.TOOLS);
}
const tools = NEW.toolsFor(message);
const ctx = { shop: String(shop.business_name).slice(0, 80), role: 'client', history: '', purchase: false, pending: '',
  items: NEW.pickFor(message, it.data || [], (i) => i.name, { all: 8, max: 8 }).map((i) => `${String(i.name).slice(0, 50)}${i.unit ? `/${String(i.unit).slice(0, 10)}` : ''}`),
  parties: NEW.pickFor(message, pa.data || [], (p) => p.name, { all: 8, max: 8 }).map((p) => String(p.name).slice(0, 40)), warehouses: [], bills: [] };
const turn = NEW.userTurn(ctx, message);
await send('NEW (build 67 preview)', NEW.rulesFor(tools), turn, tools);
console.log('shop data sent (new):\n' + turn);
process.exit(0);
