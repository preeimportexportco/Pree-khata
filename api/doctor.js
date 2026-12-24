// POST /api/doctor — v9 "Doctor": checkup, troubleshooting and safe repairs for the whole portal.
// Anyone:            ping (speed / version / clock check), report (browser errors → error log; login optional)
// Super Admin only:  scan, repair, errors, error_solve, runs, save_run
// Repairs NEVER touch bills, stock, parties, payments or wallet money. Everything is written to the security log.
import { handler, requireAdmin, getCaller, serviceClient, HttpError, envInfo, clientIp, rateLimit, redact, LOGIN_DOMAIN } from './_lib/common.js';
import { geminiVerify } from './_lib/gemini.js';
import { verifyMailer } from './_lib/mailer.js';
import { loadEwbConfig } from './_lib/nic-ewb.js';
import { twoStepActive, logEvent } from './_lib/guard.js';

export const API_BUILD = '22';
const DB_FIXES = ['reload_schema', 'enable_rls', 'drop_open_policies', 'revoke_anon_writes', 'fix_search_path', 'lock_money_functions',
  'expire_idle_sessions', 'purge_expired', 'analyze', 'clear_errors'];
const FIX_LABEL = {
  reload_schema: 'Database cache refresh', enable_rls: 'Row Level Security ON', drop_open_policies: 'Open policies hatao', revoke_anon_writes: 'Anonymous write band',
  fix_search_path: 'Function search_path fix', lock_money_functions: 'Money functions lock', expire_idle_sessions: 'Purane devices logout', purge_expired: 'Purane codes saaf',
  analyze: 'Database speed-up', clear_errors: 'Error log saaf', ban_orphan_logins: 'Bina profile wale logins band',
};
const SOURCES = ['browser', 'app', 'csp'];
const nf = (n) => Number(n || 0).toLocaleString('en-IN');
const list = (a, f = (x) => x, max = 8) => (a || []).slice(0, max).map(f).join(', ') + ((a || []).length > max ? ` +${a.length - max}` : '');
const timed = async (p) => { const t = Date.now(); try { return { v: await p, ms: Date.now() - t }; } catch (e) { return { e, ms: Date.now() - t }; } };

/** Builds the checkup result list. status: ok | warn | fail | info.  fix = one-click repair (safe = included in "Repair all"). */
async function scan(sb, caller, quick) {
  const out = [];
  const add = (cat, id, title, status, detail = '', more = {}) => out.push({ cat, id, title, status, detail: String(detail || ''), ...more });
  const e = envInfo();

  const [dbR, gemR, mailR, ewbR, authR] = await Promise.all([
    timed(sb.rpc('pk_doctor_scan').then(({ data, error }) => { if (error) throw error; return data; })),
    quick ? Promise.resolve({ v: null }) : timed(geminiVerify()),
    quick ? Promise.resolve({ v: null }) : timed(verifyMailer()),
    timed(loadEwbConfig(sb)),
    timed(fetch(`${e.url}/auth/v1/settings`, { headers: { apikey: e.key } }).then((r) => (r.ok ? r.json() : null))),
  ]);

  /* ---------- Server & API ---------- */
  add('server', 'env', 'Server keys (Vercel)', ['secret', 'service_role'].includes(e.keyType) && e.urlOk ? 'ok' : 'fail',
    ['secret', 'service_role'].includes(e.keyType) ? `${e.keyType === 'secret' ? 'sb_secret' : 'service_role'} key · same project` : 'SUPABASE_SERVICE_ROLE_KEY galat hai — Vercel → Settings → Environment Variables');
  const s = dbR.v || null;
  if (dbR.e) {
    const missing = /pk_doctor_scan|could not find the function|schema cache/i.test(dbR.e.message || '');
    add('database', 'v9', 'Database v9 update', 'fail', missing ? 'supabase/v9-upgrade.sql abhi nahi chala — Supabase → SQL Editor mein ek baar chalaiye' : dbR.e.message,
      { howto: 'Supabase → SQL Editor → New query → v9-upgrade.sql paste → Run', sev: 3 });
  } else add('server', 'db_speed', 'Database speed', dbR.ms > 2500 ? 'warn' : 'ok', `${nf(dbR.ms)} ms (poora checkup query)`, dbR.ms > 2500 ? { fix: 'analyze', safe: true, howto: 'Supabase free plan so jaata hai — pehli query dheemi hoti hai. "Database speed-up" dabaiye.' } : {});
  if (!quick) {
    const g = gemR.v || {};
    if (g.ok) add('server', 'gemini', 'Gemini AI key', 'ok', `verified · ${g.model}`);
    else if (g.missing) add('server', 'gemini', 'Gemini AI key', 'warn', 'Set nahi hai — chat sirf offline parser se chalega', { howto: 'aistudio.google.com → Get API key → Vercel mein GEMINI_API_KEY → Redeploy' });
    else add('server', 'gemini', 'Gemini AI key', 'fail', `Key kaam nahi kar rahi (${redact((g.error || (gemR.e && gemR.e.message) || ''), 160)})`, { howto: 'aistudio.google.com par key check kariye, Vercel mein GEMINI_API_KEY badal kar Redeploy', sev: 2 });
    const m = mailR.v || {};
    if (m.ok) add('server', 'mail', 'Security email (2-step codes)', 'ok', `verified · ${m.user}`);
    else if (m.missing) add('server', 'mail', 'Security email (2-step codes)', 'fail', 'Email set nahi hai → Super Admin 2-step band hai', { sev: 3, howto: 'Gmail → 2-Step ON → myaccount.google.com/apppasswords → Vercel mein GMAIL_USER + GMAIL_APP_PASSWORD → Redeploy' });
    else add('server', 'mail', 'Security email (2-step codes)', 'fail', `Gmail login fail (${redact(m.error, 160)})`, { sev: 3, howto: 'App Password dobara banaiye (normal password nahi), Vercel mein update kariye, Redeploy' });
  }
  if (ewbR.e) add('server', 'ewb', 'E-Way Bill setup', 'warn', ewbR.e.message);
  else { const c = ewbR.v; add('server', 'ewb', 'E-Way Bill setup', c.mode === 'simulator' ? 'info' : (c.base && c.publicKey ? 'ok' : 'fail'), c.mode === 'simulator' ? 'Simulator mode (government call nahi hoti)' : `${c.rawMode} · ${c.base ? 'provider URL set' : 'provider URL missing'}${c.publicKey ? '' : ' · public key missing'}`, c.mode !== 'simulator' && !(c.base && c.publicKey) ? { howto: 'Super Admin → E-Way Bill API Config mein URL aur public key bhariye' } : {}); }
  add('server', 'api_build', 'Server version', 'info', `API build ${API_BUILD} · login domain @${LOGIN_DOMAIN}`);

  /* ---------- Security ---------- */
  const ts = twoStepActive();
  const forcedOff = String(process.env.ADMIN_2STEP || '').toLowerCase() === 'off';
  add('security', '2step', 'Super Admin 2-step verification', ts ? 'ok' : 'fail', ts ? 'ON — naye device par email code zaroori' : forcedOff ? 'Vercel mein ADMIN_2STEP=off laga hai (sirf emergency ke liye)' : 'OFF — email set nahi hai',
    ts ? {} : { sev: 3, howto: forcedOff ? 'Vercel → Environment Variables → ADMIN_2STEP hatao → Redeploy' : 'Upar "Security email" theek kariye' });
  const signupOpen = authR.v && authR.v.disable_signup === false;
  if (authR.v) add('security', 'auth_signup', 'Supabase public sign-up band', signupOpen ? 'fail' : 'ok', signupOpen ? 'Koi bhi aapki public key se Supabase login bana sakta hai (profile ke bina kuch nahi khulta, phir bhi band kariye)' : 'Band hai — logins sirf Super Admin / shop owner banate hain',
    signupOpen ? { sev: 2, howto: 'Supabase → Authentication → Sign In / Providers → "Allow new users to sign up" OFF → Save' } : {});
  if (s) {
    add('security', 'rls', 'Row Level Security har table par', s.no_rls.length ? 'fail' : 'ok', s.no_rls.length ? `RLS OFF: ${list(s.no_rls)}` : 'Sab tables protected', s.no_rls.length ? { sev: 3, fix: 'enable_rls', safe: true } : {});
    add('security', 'open_pol', 'Bina login ke data access', s.open_policies.length ? 'fail' : 'ok', s.open_policies.length ? `Open policies: ${list(s.open_policies, (p) => `${p.table}.${p.policy} (${p.cmd})`)}` : 'Bina login koi data nahi padh / badal sakta',
      s.open_policies.length ? { sev: 3, fix: 'drop_open_policies', safe: true } : {});
    add('security', 'risky_pol', 'Sensitive tables (wallet, logins, settings)', s.risky_write_policies.length ? 'fail' : 'ok', s.risky_write_policies.length ? `Bina admin check ke likhne wali policy: ${list(s.risky_write_policies, (p) => `${p.table}.${p.policy} (${p.cmd})`)}` : 'Sirf Super Admin / server badal sakta hai',
      s.risky_write_policies.length ? { sev: 3, howto: 'Supabase → Database → Policies mein in policies ko check karke hataiye (Doctor apne aap nahi hatata)' } : {});
    add('security', 'ewb_creds', 'E-Way Bill passwords', s.ewb_creds_readable ? 'fail' : 'ok', s.ewb_creds_readable ? 'client_ewb_credentials par browser read policy hai' : 'Browser se nahi padhe ja sakte (sirf server)',
      s.ewb_creds_readable ? { sev: 3, howto: 'Supabase → Policies → client_ewb_credentials ki SELECT policy hataiye' } : {});
    add('security', 'money_fn', 'Wallet charge functions', s.open_money_functions.length ? 'fail' : 'ok', s.open_money_functions.length ? `Browser se chal sakte hain: ${list(s.open_money_functions)}` : 'Sirf server chala sakta hai',
      s.open_money_functions.length ? { sev: 3, fix: 'lock_money_functions', safe: true } : {});
    add('security', 'grants', 'Anonymous write / TRUNCATE permission', s.anon_write_grants.length || s.truncate_grants.length ? 'warn' : 'ok',
      s.anon_write_grants.length || s.truncate_grants.length ? `${s.anon_write_grants.length} table par anon write · ${s.truncate_grants.length} par TRUNCATE (RLS rokta hai, phir bhi hataiye)` : 'Band',
      s.anon_write_grants.length || s.truncate_grants.length ? { fix: 'revoke_anon_writes', safe: true } : {});
    add('security', 'search_path', 'Secure functions (search_path)', s.definer_no_path.length ? 'warn' : 'ok', s.definer_no_path.length ? list(s.definer_no_path) : 'Sab functions locked', s.definer_no_path.length ? { fix: 'fix_search_path', safe: true } : {});
    add('security', 'orphan_auth', 'Bina profile wale logins', s.orphan_auth.count ? 'warn' : 'ok', s.orphan_auth.count ? `${nf(s.orphan_auth.count)} login: ${list(s.orphan_auth.list, (u) => u.email || u.id, 5)}` : 'Koi nahi',
      s.orphan_auth.count ? { fix: 'ban_orphan_logins', safe: false, confirm: `In ${nf(s.orphan_auth.count)} logins ko band (disable) karein? Baad mein Supabase → Authentication → Users se wapas chalu ho sakte hain.`, howto: 'Agar yeh naya admin hai to supabase/fix-admin.sql chalaiye — tab band mat kariye' } : {});
    add('security', 'protected', 'Protected emails (security alerts)', s.protected_emails > 0 ? 'ok' : 'warn', s.protected_emails > 0 ? `${nf(s.protected_emails)} email` : 'Koi protected email nahi',
      s.protected_emails > 0 ? {} : { howto: 'Admin Accounts → Protected emails mein apna email jodiye' });
    const sx = s.sessions || {};
    const wrong = Number(sx.otp_wrong_24h || 0);
    add('security', 'attacks', 'Galat code koshish (24 ghante)', wrong >= 10 ? 'warn' : 'ok', `${nf(wrong)} galat code · ${nf(Object.values(s.security_24h || {}).reduce((a, b) => a + Number(b), 0))} security events`,
      wrong >= 10 ? { howto: 'Admin Accounts → Security log dekhiye; anjaan device ho to block kariye aur password badaliye' } : {});
  }

  /* v10: voice-note audio must stay private */
  try {
    const { data: bk, error: be } = await sb.storage.getBucket('voice-notes');
    if (be || !bk) add('database', 'v10', 'Database v10 update (voice notes)', 'warn', 'supabase/v10-upgrade.sql abhi nahi chala — voice notes sirf usi phone par rahenge', { howto: 'Supabase → SQL Editor mein v10-upgrade.sql chalaiye' });
    else {
      add('database', 'v10', 'Database v10 update (voice notes)', 'ok', 'installed');
      add('security', 'vn_private', 'Voice notes private', bk.public ? 'fail' : 'ok', bk.public ? 'voice-notes bucket PUBLIC hai — koi bhi link se sun sakta hai' : 'Sirf usi user / Super Admin ko 5 minute ka private link', bk.public ? { sev: 3, howto: 'Supabase → Storage → voice-notes → Edit bucket → Public OFF (ya v10-upgrade.sql dobara chalaiye)' } : {});
    }
  } catch (e) { /* storage not reachable — skip */ }
  /* v11: staff approval + AI Fee (Gemini cost stays Super-Admin-only) */
  {
    const [pr, uc] = await Promise.all([sb.from('profiles').select('approval').limit(1), sb.from('pk_ai_cost').select('id').limit(1)]);
    if (pr.error || uc.error) add('database', 'v11', 'Database v11 update (staff approval + AI Fee)', 'warn', 'supabase/v11-upgrade.sql abhi nahi chala — naye staff nahi ban payenge, AI Fee ka hisaab nahi dikhega', { howto: 'Supabase → SQL Editor mein v11-upgrade.sql chalaiye' });
    else {
      const { count } = await sb.from('profiles').select('user_id', { count: 'exact', head: true }).eq('approval', 'pending');
      add('database', 'v11', 'Database v11 update (staff approval + AI Fee)', 'ok', count ? `installed · ${count} staff approval pending` : 'installed');
    }
  }

  /* ---------- Database ---------- */
  if (s) {
    const v = s.versions || {};
    for (const [k, file] of [['v6', 'v6-upgrade.sql'], ['v7', 'v7-upgrade.sql'], ['v8', 'v8-upgrade.sql']]) {
      add('database', k, `Database ${k} update`, v[k] ? 'ok' : 'fail', v[k] ? 'installed' : `supabase/${file} chalaiye`, v[k] ? {} : { sev: 3 });
    }
    add('database', 'v9', 'Database v9 update (Doctor)', 'ok', 'installed');
    add('database', 'cols', 'Zaroori columns', s.missing_columns.length ? 'fail' : 'ok', s.missing_columns.length ? `Missing: ${list(s.missing_columns)}` : 'Sab maujood', s.missing_columns.length ? { sev: 3, howto: 'Purane upgrade SQL (v5–v8) order mein chalaiye' } : {});
    add('database', 'fns', 'Zaroori functions', s.missing_functions.length ? 'fail' : 'ok', s.missing_functions.length ? `Missing: ${list(s.missing_functions)}` : 'Sab maujood', s.missing_functions.length ? { sev: 3, howto: 'Purane upgrade SQL (v5–v9) order mein chalaiye, phir "Database cache refresh"' } : {});
    add('database', 'settings', 'App settings row', s.settings_row ? 'ok' : 'fail', s.settings_row ? 'OK' : 'app_settings mein id = 1 wali row nahi hai', s.settings_row ? {} : { sev: 2, howto: 'supabase/setup.sql dobara chalaiye (data delete nahi hota)' });
    add('database', 'size', 'Database size', s.db_size_mb > 450 ? 'warn' : 'info', `${s.db_size_mb} MB${s.db_size_mb > 450 ? ' — free plan 500 MB tak' : ''} · sabse bade: ${list(s.big_tables, (t) => `${t.table} ${t.mb} MB`, 4)}`);
  }

  /* ---------- Data (money / stock) — report only ---------- */
  if (s) {
    add('data', 'wallet', 'Wallet balance = ledger', s.wallet_mismatch.length ? 'fail' : 'ok', s.wallet_mismatch.length ? list(s.wallet_mismatch, (w) => `${w.name}: balance ₹${w.balance} · ledger ₹${w.ledger}`, 5) : 'Har shop ka balance ledger se milta hai',
      s.wallet_mismatch.length ? { sev: 2, howto: 'Paise Doctor nahi badalta. Add Fund → us client ka "Deduct / Adjust" se sahi kariye (note ke saath)' } : {});
    add('data', 'wallet_neg', 'Minus wallet balance', s.wallet_negative.length ? 'warn' : 'ok', s.wallet_negative.length ? list(s.wallet_negative, (w) => `${w.name}: ₹${w.balance}`) : 'Koi nahi', s.wallet_negative.length ? { howto: 'Add Fund se recharge kariye' } : {});
    add('data', 'stock', 'Minus stock', s.negative_stock.count ? 'warn' : 'ok', s.negative_stock.count ? `${nf(s.negative_stock.count)} item: ${list(s.negative_stock.list, (i) => `${i.item} (${i.shop || '—'}) ${i.stock}`, 5)}` : 'Koi nahi',
      s.negative_stock.count ? { howto: 'Shop owner Stock page par purchase / opening stock sahi kare' } : {});
    add('data', 'orph_prof', 'Logins bina shop ke', s.orphan_profiles.length ? 'warn' : 'ok', s.orphan_profiles.length ? list(s.orphan_profiles, (p) => `${p.login} (${p.role})`) : 'Koi nahi', s.orphan_profiles.length ? { howto: 'Client Management mein in logins ko sahi shop se jodiye ya hataiye' } : {});
    add('data', 'no_owner', 'Shops bina owner login', s.clients_without_owner.length ? 'info' : 'ok', s.clients_without_owner.length ? list(s.clients_without_owner, (c) => c.name) : 'Har shop ka owner login hai');
    const o = s.orphan_rows || {}, ot = Number(o.bills || 0) + Number(o.items || 0) + Number(o.parties || 0) + Number(o.payments || 0);
    add('data', 'orph_rows', 'Records bina shop ke', ot ? 'warn' : 'ok', ot ? `bills ${nf(o.bills)} · items ${nf(o.items)} · parties ${nf(o.parties)} · payments ${nf(o.payments)}` : 'Koi nahi', ot ? { howto: 'Kisi shop ko delete karne par uske records reh gaye — Supabase Table Editor se check kariye' } : {});
    add('data', 'no_inv', 'Bills bina invoice number', Number(s.bills_no_invoice) ? 'info' : 'ok', Number(s.bills_no_invoice) ? `${nf(s.bills_no_invoice)} purane bill (v6 se pehle ke)` : 'Sab bills numbered');
  }

  /* ---------- Logins & devices ---------- */
  if (s && s.sessions) {
    const sx = s.sessions;
    add('logins', 'online', 'Abhi online devices', 'info', `${nf(sx.online)} online · ${nf(sx.active)} active (12 ghante) · ${nf(sx.blocked)} blocked`);
    add('logins', 'stale', 'Purane khule devices', Number(sx.stale) ? 'warn' : 'ok', Number(sx.stale) ? `${nf(sx.stale)} device 12 ghante se band par logged-in` : 'Koi nahi', Number(sx.stale) ? { fix: 'expire_idle_sessions', safe: true } : {});
    const old = Number(sx.otp_old || 0) + Number(sx.trusted_old || 0);
    add('logins', 'old_codes', 'Purane codes / trusted devices', old ? 'info' : 'ok', old ? `${nf(old)} expired rows` : 'Saaf', old ? { fix: 'purge_expired', safe: true } : {});
    if (s.signups_new !== undefined) add('logins', 'signups', 'Naye Sign-Up leads', Number(s.signups_new) ? 'info' : 'ok', Number(s.signups_new) ? `${nf(s.signups_new)} naye — Sign Up Leads tab` : 'Koi pending nahi');
  }
  if (s && s.errors_24h) {
    const er = s.errors_24h;
    add('logins', 'errors', 'Errors (24 ghante)', Number(er.server) ? 'fail' : Number(er.browser) ? 'warn' : 'ok',
      `${nf(er.server)} server · ${nf(er.browser)} phone/laptop${Number(er.csp) ? ` (${nf(er.csp)} security-blocked)` : ''} · ${nf(er.groups)} alag errors log mein`,
      Number(er.server) || Number(er.browser) ? { sev: Number(er.server) ? 2 : 1, howto: 'Neeche "Error log" dekhiye — kis user, kis page par, kab' } : {});
  }
  return { checks: out, raw: s };
}

async function banOrphans(sb) {
  const { data, error } = await sb.rpc('pk_doctor_scan');
  if (error) throw new HttpError(500, error.message);
  const ids = ((data.orphan_auth || {}).list || []).map((u) => u.id);
  let n = 0;
  for (const id of ids) { const { error: e } = await sb.auth.admin.updateUserById(id, { ban_duration: '876000h' }); if (!e) n++; }
  return { fix: 'ban_orphan_logins', changed: n, skipped: [] };
}

export default handler(async (req, body) => {
  const action = String(body.action || '');

  /* ---------- public ---------- */
  if (action === 'ping') return { ok: true, build: API_BUILD, time: Date.now() };
  if (action === 'report') {
    const ip = clientIp(req);
    let caller = null;
    try { if (/^Bearer\s+\S{20,}/i.test(String(req.headers.authorization || ''))) caller = await getCaller(req); } catch (e) { caller = null; }
    await rateLimit(`err|${caller ? caller.user.id : ip || '-'}`, caller ? 120 : 40, 3600, 'Error report limit');
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 10);
    const sb = serviceClient();
    for (const it of items) {
      const src = SOURCES.includes(it.source) ? it.source : 'browser';
      const { error } = await sb.rpc('pk_error_add', {
        p_source: src, p_message: redact(it.message, 400), p_detail: redact(it.detail, 1500), p_page: redact(it.page, 120),
        p_client: caller ? (caller.profile.client_id ? String(caller.profile.client_id) : null) : null, p_user: caller ? caller.user.id : null,
        p_login: caller ? caller.profile.login_id : null, p_role: caller ? caller.profile.role : 'visitor',
        p_ua: String((req.headers || {})['user-agent'] || '').slice(0, 200), p_build: String(it.build || '').slice(0, 12), p_ip: ip,
      });
      if (error) { if (/pk_error_add|schema cache|could not find/i.test(error.message)) return { ok: false, reason: 'v9 SQL not installed' }; throw new HttpError(500, error.message); }
    }
    return { ok: true, saved: items.length };
  }

  /* ---------- Super Admin ---------- */
  const caller = await requireAdmin(req);
  const sb = serviceClient();
  const who = (caller.profile.display_name || '').trim() || caller.profile.login_id;
  switch (action) {
    case 'scan': return { build: API_BUILD, at: new Date().toISOString(), ...(await scan(sb, caller, !!body.quick)) };

    case 'repair': {
      const fix = String(body.fix || '');
      if (!DB_FIXES.includes(fix) && fix !== 'ban_orphan_logins') throw new HttpError(400, 'Yeh repair allowed nahi hai');
      let r;
      if (fix === 'ban_orphan_logins') r = await banOrphans(sb);
      else {
        const { data, error } = await sb.rpc('pk_doctor_repair', { p_fix: fix });
        if (error) throw new HttpError(500, /pk_doctor_repair|schema cache|could not find/i.test(error.message) ? 'Pehle supabase/v9-upgrade.sql chalaiye' : error.message);
        r = data;
      }
      await logEvent(sb, caller, 'doctor_repair', `${FIX_LABEL[fix] || fix}: ${r.changed} changed${(r.skipped || []).length ? ` · skipped ${r.skipped.length}` : ''}`);
      return { ...r, label: FIX_LABEL[fix] || fix };
    }

    case 'errors': {
      const { data, error } = await sb.from('pk_error_log').select('*').order('last_at', { ascending: false }).limit(200);
      if (error) throw new HttpError(500, /pk_error_log|schema cache|does not exist/i.test(error.message) ? 'Pehle supabase/v9-upgrade.sql chalaiye' : error.message);
      const ids = [...new Set((data || []).map((r) => r.client_id).filter(Boolean))];
      let shops = {};
      if (ids.length) { const { data: cs } = await sb.from('clients').select('id,business_name').in('id', ids); for (const c of cs || []) shops[String(c.id)] = c.business_name; }
      return { errors: (data || []).map((r) => ({ ...r, ip: undefined, shop: r.client_id ? shops[String(r.client_id)] || null : null })) };
    }
    case 'error_solve': {
      const ids = (Array.isArray(body.ids) ? body.ids : [body.id]).map(Number).filter((n) => Number.isFinite(n) && n > 0).slice(0, 200);
      if (!ids.length) throw new HttpError(400, 'Kaunsa error?');
      const { error } = await sb.from('pk_error_log').delete().in('id', ids);
      if (error) throw new HttpError(500, error.message);
      return { ok: true, removed: ids.length };
    }

    case 'runs': {
      const { data, error } = await sb.from('pk_doctor_runs').select('id,at,by_name,score,fails,warns').order('at', { ascending: false }).limit(20);
      if (error) return { runs: [] };
      return { runs: data || [] };
    }
    case 'save_run': {
      const score = Math.max(0, Math.min(100, Math.round(Number(body.score) || 0)));
      const summary = Array.isArray(body.problems) ? body.problems.slice(0, 40).map((p) => ({ id: String(p.id || '').slice(0, 30), title: String(p.title || '').slice(0, 80), status: String(p.status || '').slice(0, 6) })) : [];
      const { error } = await sb.from('pk_doctor_runs').insert({ by_name: who.slice(0, 60), score, fails: Math.max(0, Number(body.fails) | 0), warns: Math.max(0, Number(body.warns) | 0), summary });
      if (error) return { ok: false };
      const { data: old } = await sb.from('pk_doctor_runs').select('id').order('at', { ascending: false }).range(60, 400);
      if (old && old.length) await sb.from('pk_doctor_runs').delete().in('id', old.map((r) => r.id));
      return { ok: true };
    }
    default: throw new HttpError(400, 'Unknown action');
  }
});
