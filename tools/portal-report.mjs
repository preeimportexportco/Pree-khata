// Pree Khata · portal health + AI report (Super Admin / technician tool, runs ON the server, READ-ONLY).
//   node --env-file=/opt/pree-khata/app.env tools/portal-report.mjs <section> [since ISO]
// sections: health · ai · calls · shops · data   (since = start of the AI window, default: last 24 h)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execSync } from 'node:child_process';
import { readdirSync, statSync, existsSync } from 'node:fs';

const [section = 'health', sinceArg] = process.argv.slice(2);
const here = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { serviceClient } = await import(pathToFileURL(path.join(here, 'api/_lib/common.js')).href);
const sb = serviceClient();
const since = sinceArg || new Date(Date.now() - 864e5).toISOString();
const n = (v) => Number(v) || 0, r2 = (v) => Math.round(v * 100) / 100, r4 = (v) => Math.round(v * 1e4) / 1e4;
const sh = (c) => { try { return execSync(c, { encoding: 'utf8', timeout: 15000 }).trim(); } catch (e) { return `(${String(e.message).split('\n')[0]})`; } };
const ist = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
async function all(q) { const out = []; for (let f = 0; ; f += 1000) { const { data, error } = await q().range(f, f + 999); if (error) throw error; out.push(...data); if (data.length < 1000) return out; } }

if (section === 'health') {
  console.log('SERVICE', sh('systemctl is-active pree-khata'), '· since', sh("systemctl show pree-khata -p ActiveEnterTimestamp --value"));
  console.log('BUILD', sh(`curl -s https://khata.preetech.in/api/doctor --resolve khata.preetech.in:443:127.0.0.1 -H 'content-type: application/json' -d '{"action":"ping"}'`));
  console.log('DISK', sh("df -h / | tail -1 | awk '{print $3\" used of \"$2\" (\"$5\")\"}'"), '· MEM', sh("free -m | awk '/Mem/{print $3\" MB used of \"$2\" MB\"}'"), '· LOAD', sh('cut -d" " -f1-3 /proc/loadavg'));
  console.log('CONTAINERS', sh("docker ps --format '{{.Names}}:{{.Status}}' | grep -i supabase | sed 's/ (healthy)/ ok/' | tr '\\n' ' '"));
  console.log('DB SIZE', sh(`docker exec supabase-db psql -U supabase_admin -d postgres -At -c "select pg_size_pretty(pg_database_size('postgres'))"`));
  const bd = '/opt/pree-khata/backup';
  if (existsSync(bd)) { const f = readdirSync(bd).filter((x) => x.endsWith('.dump')).map((x) => ({ x, t: statSync(path.join(bd, x)).mtimeMs })).sort((a, b) => b.t - a.t);
    console.log('DB BACKUPS', f.length, 'files · newest', f[0] ? `${f[0].x} (${Math.round((Date.now() - f[0].t) / 36e5)} h ago)` : '-'); }
  const daily = sh('ls -t /opt/pree-khata/daily 2>/dev/null | head -1'); console.log('DAILY BACKUP', daily || '-', daily ? `(${sh(`stat -c %y /opt/pree-khata/daily/${daily.split('\n')[0]} | cut -c1-16`)})` : '');
  const cb = '/opt/pree-khata/client-backups'; console.log('CLIENT BACKUPS (72 h)', existsSync(cb) ? readdirSync(cb).filter((x) => x.endsWith('.json.gz')).length : 0);
  const { data: el, error: ee } = await sb.from('pk_error_log').select('message,source,page,build,hits,last_at').gte('last_at', since).order('last_at', { ascending: false }).limit(50);
  console.log('APP ERRORS (phones) since', ist(since), ee ? ee.message : `${(el || []).length} kinds · ${(el || []).reduce((s, e) => s + n(e.hits), 0)} times`);
  for (const e of (el || []).slice(0, 8)) console.log(`   ${n(e.hits)}× b${e.build || '?'} ${String(e.page || e.source || '').slice(0, 14)} ${String(e.message || '').slice(0, 90)} (last ${ist(e.last_at)})`);
  const { data: al } = await sb.from('pk_ai_alerts').select('at,provider,job,error').gte('at', since).order('at', { ascending: false }).limit(20);
  console.log('AI PROVIDER FAILURES', (al || []).length); for (const a of (al || []).slice(0, 5)) console.log(`   ${ist(a.at)} ${a.provider}/${a.job}: ${String(a.error).slice(0, 90)}`);
  console.log('HTTP 5xx (24 h)', sh("docker logs --since 24h supabase-envoy 2>&1 | grep -cE '\" 5[0-9]{2} '"), '· API errors in service log (24 h)', sh("journalctl -u pree-khata --since '-24 hours' --no-pager | grep -ciE 'error|unhandled|exception'"));
}

if (section === 'ai') {
  const rows = await all(() => sb.from('pk_ai_usage').select('kind,model,in_tokens,cached_tokens,out_tokens,cost_inr,charged,charge_total_inr,user_name,note').gte('created_at', since).order('created_at'));
  console.log(`AI since ${ist(since)} · ${rows.length} rows`);
  const g = new Map();
  for (const x of rows) { const k = `${x.kind}|${x.model}`; const a = g.get(k) || { c: 0, i: 0, ca: 0, o: 0, cost: 0, paid: 0, pc: 0 }; a.c++; a.i += n(x.in_tokens); a.ca += n(x.cached_tokens); a.o += n(x.out_tokens); a.cost += n(x.cost_inr); if (x.charged) { a.paid += n(x.charge_total_inr); a.pc++; } g.set(k, a); }
  let tc = 0, tp = 0;
  for (const [k, a] of [...g].sort((p, q) => q[1].cost - p[1].cost)) { tc += a.cost; tp += a.paid;
    console.log(`${k.padEnd(38)} ${String(a.c).padStart(4)} calls · in ${Math.round((a.i + a.ca) / a.c)} (${a.i + a.ca ? Math.round((a.ca / (a.i + a.ca)) * 100) : 0}% cached) · out ${Math.round(a.o / a.c)} · cost ₹${r4(a.cost / a.c)}/call · paid ₹${a.pc ? r4(a.paid / a.pc) : 0}/call · tot ₹${r2(a.cost)} / ₹${r2(a.paid)}`); }
  console.log(`TOTAL cost ₹${r2(tc)} · paid ₹${r2(tp)} (incl GST) · profit before GST ₹${r2(tp / 1.18 - tc)} · saver checks ${rows.filter((x) => x.user_name === 'Saver check').length}`);
}

if (section === 'calls') {
  const rows = await all(() => sb.from('pk_ai_usage').select('created_at,client_id,kind,model,in_tokens,cached_tokens,out_tokens,cost_inr,charge_total_inr,note').gte('created_at', since).order('created_at'));
  const { data: cl } = await sb.from('clients').select('id,business_name'); const nm = new Map((cl || []).map((c) => [String(c.id), c.business_name]));
  for (const x of rows) console.log(`${ist(x.created_at)} ${String(nm.get(String(x.client_id)) || '-').slice(0, 14).padEnd(14)} ${String(x.kind).slice(0, 5).padEnd(5)} ${String(x.model).replace('gemini-', 'g').replace('sarvam ', '').slice(0, 18).padEnd(18)} ${String(n(x.in_tokens) + n(x.cached_tokens)).padStart(5)}/${String(n(x.cached_tokens)).padStart(4)}c ₹${r4(n(x.cost_inr)).toFixed(4)} ₹${r2(n(x.charge_total_inr)).toFixed(2)} ${String(x.note || '').replace(/\s+/g, ' ').slice(0, 58)}`);
}

if (section === 'shops') {
  const s30 = sinceArg || new Date(Date.now() - 30 * 864e5).toISOString();
  const rows = await all(() => sb.from('pk_ai_usage').select('client_id,cost_inr,charged,charge_total_inr,kind').gte('created_at', s30));
  const { data: cl } = await sb.from('clients').select('id,business_name,wallet_balance,ai_enabled,ai_price_mode,plan_status');
  const g = new Map(); for (const x of rows) { const a = g.get(String(x.client_id)) || { c: 0, cost: 0, paid: 0 }; a.c++; a.cost += n(x.cost_inr); if (x.charged) a.paid += n(x.charge_total_inr); g.set(String(x.client_id), a); }
  console.log(`Shops · AI since ${ist(s30)}`);
  for (const c of (cl || []).sort((a, b) => (g.get(String(b.id)) || { cost: 0 }).cost - (g.get(String(a.id)) || { cost: 0 }).cost)) {
    const a = g.get(String(c.id)) || { c: 0, cost: 0, paid: 0 };
    console.log(`${String(c.business_name).slice(0, 26).padEnd(26)} ${String(c.plan_status || '').slice(0, 8).padEnd(8)} AI ${c.ai_enabled === false ? 'off' : 'on '} ${String(c.ai_price_mode || '-').padEnd(6)} wallet ₹${r2(n(c.wallet_balance)).toFixed(2).padStart(8)} · calls ${String(a.c).padStart(4)} · cost ₹${r2(a.cost).toFixed(2).padStart(6)} · paid ₹${r2(a.paid).toFixed(2).padStart(6)} · profit ₹${r2(a.paid / 1.18 - a.cost).toFixed(2)}`);
  }
}

if (section === 'data') {
  for (const t of ['clients', 'profiles', 'bills', 'payments', 'parties', 'items', 'warehouses', 'purchases', 'suppliers', 'wallet_txns', 'pk_ai_usage', 'pk_history']) {
    const { count, error } = await sb.from(t).select('*', { count: 'exact', head: true });
    console.log(`${t.padEnd(14)} ${error ? error.message : count}`);
  }
}
process.exit(0);
