// Pree Khata · token audit (Super Admin / technician tool, runs ON the server, READ-ONLY).
// 1) The real AI usage log, grouped by job + model: calls, tokens (AVG IN = all input incl. cached · CACHED = share served from the provider cache), our cost, what shops paid, margin.
// 2) Every real chat message of the log replayed through TODAY's prompt builder (with that shop's real items / parties):
//    how many input tokens it would send now, and which messages no longer need the AI at all.
// It sends nothing to any AI and writes nothing.
//
//   node --env-file=/opt/pree-khata/app.env tools/token-audit.mjs [days=30]
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const days = Number(process.argv[2]) || 30;
const here = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const load = (f) => import(pathToFileURL(path.join(here, f)).href);
const A = await load('api/ai-chat.js');
const { serviceClient } = await load('api/_lib/common.js');
const sb = serviceClient();

const since = new Date(Date.now() - days * 864e5).toISOString();
const rows = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await sb.from('pk_ai_usage').select('client_id,kind,model,in_tokens,cached_tokens,audio_tokens,out_tokens,cost_inr,free,charged,charge_total_inr,note,created_at')
    .gte('created_at', since).order('created_at').range(from, from + 999);
  if (error) throw error;
  rows.push(...data);
  if (data.length < 1000) break;
}
const n = (v) => Number(v) || 0, r2 = (v) => Math.round(v * 100) / 100, r4 = (v) => Math.round(v * 1e4) / 1e4;
const pad = (s, w) => String(s).padEnd(w), lpad = (s, w) => String(s).padStart(w);
console.log(`AI usage log · last ${days} days · ${rows.length} calls · ${rows.length ? `${rows[0].created_at.slice(0, 10)} → ${rows[rows.length - 1].created_at.slice(0, 10)}` : ''}\n`);

// ---------- 1) by job + model ----------
const g = new Map();
for (const x of rows) {
  const k = `${x.kind}|${x.model}`;
  const a = g.get(k) || { kind: x.kind, model: x.model, calls: 0, inT: 0, cached: 0, audio: 0, out: 0, cost: 0, paid: 0, paidCalls: 0 };
  a.calls++; a.inT += n(x.in_tokens); a.cached += n(x.cached_tokens); a.audio += n(x.audio_tokens); a.out += n(x.out_tokens); a.cost += n(x.cost_inr);
  if (x.charged) { a.paid += n(x.charge_total_inr); a.paidCalls++; }
  g.set(k, a);
}
console.log(`${pad('JOB', 11)}${pad('MODEL', 24)}${lpad('CALLS', 6)}${lpad('AVG IN', 8)}${lpad('CACHED', 8)}${lpad('AVG OUT', 8)}${lpad('COST/CALL', 11)}${lpad('PAID/CALL', 11)}${lpad('TOTAL COST', 12)}${lpad('TOTAL PAID', 12)}`);
let tc = 0, tp = 0;
for (const a of [...g.values()].sort((p, q) => q.cost - p.cost)) {
  tc += a.cost; tp += a.paid;
  console.log(`${pad(a.kind, 11)}${pad(String(a.model).slice(0, 23), 24)}${lpad(a.calls, 6)}${lpad(Math.round((a.inT + a.cached) / a.calls), 8)}${lpad(`${a.inT + a.cached ? Math.round((a.cached / (a.inT + a.cached)) * 100) : 0}%`, 8)}${lpad(Math.round(a.out / a.calls), 8)}`
    + `${lpad(`₹${r4(a.cost / a.calls)}`, 11)}${lpad(a.paidCalls ? `₹${r4(a.paid / a.paidCalls)}` : '-', 11)}${lpad(`₹${r2(a.cost)}`, 12)}${lpad(`₹${r2(a.paid)}`, 12)}`);
}
console.log(`${pad('', 35)}TOTAL our cost ₹${r2(tc)} · shops paid ₹${r2(tp)} (incl. GST) · profit before GST ≈ ₹${r2(tp / 1.18 - tc)}\n`);

// ---------- 2) every chat message through today's prompt ----------
const chats = rows.filter((x) => x.kind === 'chat' && x.note && !/^\[Saver/.test(x.note));
const shops = [...new Set(chats.map((x) => x.client_id).filter(Boolean))];
const data = new Map();
for (const c of shops) {
  const [it, pa, wh] = await Promise.all([
    sb.from('items').select('name,unit').eq('client_id', c).limit(2000), sb.from('parties').select('name').eq('client_id', c).limit(2000), sb.from('warehouses').select('name').eq('client_id', c).limit(100)]);
  data.set(String(c), { items: it.data || [], parties: pa.data || [], wh: wh.data || [] });
}
const T = (s) => Math.round(String(s).length / 3.3);                        // ≈ tokens (Hinglish + JSON)
const ROMAN_YES = /^(haan|han|ha|haa|hanji|haanji|ji|yes|ok|okay|oke|theek|thik|theek hai|sahi|save|sev|save karo|save kar do|kar do|kardo|karo|confirm|done|nahi|nahin|no|cancel|mat karo|rehne do|ise save karen?|ise sev karen?)[\s.!]*$/i;
const HINDI_YES = /^(हाँ|हां|हा|जी|हाँ जी|ठीक|ठीक है|ओके|सेव|सेव करो|सेव कर दो|सेव कर दीजिए|इसे सेव करें|कर दो|कर दीजिए|नहीं|नही|मत करो|रहने दो|कैंसल|कैंसल करो)[\s।!]*$/;
const LOOKUP = /^(bill|bil|invoice)\s*(no\.?\s*)?[a-z]{0,4}-?\d+\s*(dikhao|kholo|print|chhapo|delete|hatao)?|\b(last|pichla)\s+bill\b|^[a-z]{1,4}-?\d{2,}\s*(dikhao|kholo|print|delete)?$|\b(ka|ki)\s+(stock|udhaar|udhar|baaki)\s*(kitna|kitni)?\s*(hai)?$|^help$/i;
let was = 0, now = 0, local = 0, nAI = 0;
const sample = [];
for (const x of chats) {
  const msg = String(x.note).replace(/^\[[^\]]+\]\s*/, '');
  was += n(x.in_tokens);
  if (ROMAN_YES.test(msg.trim()) || HINDI_YES.test(msg.trim()) || LOOKUP.test(msg.trim())) { local++; continue; }   // now answered in the app, ₹0
  const d = data.get(String(x.client_id)) || { items: [], parties: [], wh: [] };
  const tools = A.toolsFor(msg);
  const ctx = { shop: '', role: 'client', history: '', purchase: false, pending: '',
    items: A.pickFor(msg, d.items, (i) => i.name, { all: 8, max: 8 }).map((i) => `${i.name}${i.unit ? `/${i.unit}` : ''}`),
    parties: A.pickFor(msg, d.parties, (p) => p.name, { all: 8, max: 8 }).map((p) => p.name),
    warehouses: /godown|गोदाम/i.test(msg) ? d.wh.map((w) => w.name) : [], bills: [] };
  const est = T(A.rulesFor(tools)) + T(JSON.stringify(tools)) + T(A.userTurn(ctx, msg)) + 40;   // +40 ≈ provider wrapping
  now += est; nAI++;
  if (sample.length < 12) sample.push(`${lpad(n(x.in_tokens), 6)} → ${lpad(est, 5)}  ${A.toolNames(tools).length} tools  ${msg.slice(0, 70)}`);
}
console.log(`Chat messages in the log: ${chats.length}`);
console.log(`  · now done in the app with NO AI call (yes/no, bill lookups, simple stock / udhaar): ${local} (${chats.length ? Math.round((local / chats.length) * 100) : 0}%)`);
console.log(`  · still sent to the AI: ${nAI} · input tokens then ≈ ${Math.round(was / Math.max(1, chats.length))}/msg → now ≈ ${Math.round(now / Math.max(1, nAI))}/msg (before any cache)`);
console.log(`  · all chat input tokens: ${was} → ${now} (−${was ? Math.round((1 - now / was) * 100) : 0}%)\n  sample (then → now):`);
for (const l of sample) console.log(`   ${l}`);
process.exit(0);
