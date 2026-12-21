// GET/POST /api/health — configuration check (no secrets are returned).
// Open https://<your-site>/api/health in a browser, or use "Server check" in the Super Admin Panel.
import { envInfo, serviceClient, getCaller, jwtPayload, GRANTS_HINT, send, LOGIN_DOMAIN, memLimit, clientIp } from './_lib/common.js';
import { loadEwbConfig } from './_lib/nic-ewb.js';
import { geminiVerify } from './_lib/gemini.js';
import { verifyMailer } from './_lib/mailer.js';

export default async function health(req, res) {
  if (!memLimit(`${clientIp(req) || '-'}|health`, 30, 60e3)) return send(res, 429, { error: 'Bahut zyada requests — 1 minute baad try kariye' });
  let isAdmin = false;          // v9: full details only for a logged-in Super Admin (no project / email details for the public)
  const checks = [];
  const add = (name, ok, detail = '') => checks.push({ name, ok: !!ok, detail });
  const e = envInfo();

  add('SUPABASE_URL set', !!e.url, e.url ? `${e.host}${e.refLooksStandard ? '' : ' — project ref is usually 20 letters; double-check it is copied exactly from Supabase → Project Settings → API'}` : 'Missing in Vercel env');
  const keyOk = ['service_role', 'secret'].includes(e.keyType);
  add('Server key (SUPABASE_SERVICE_ROLE_KEY)', keyOk,
    { missing: 'Missing in Vercel env', publishable: 'This is the PUBLIC key — paste the SECRET key', anon: 'This is the anon key — paste the service_role / secret key', unknown: 'Not a Supabase key' }[e.keyType]
    || `${e.keyType === 'secret' ? 'sb_secret key' : 'legacy service_role key'}${e.keyRef ? ` for project ${e.keyRef}` : ''}`);
  if (e.keyRef && e.ref) add('Key and URL are the same project', e.keyRef === e.ref, e.keyRef === e.ref ? e.ref : `key: ${e.keyRef} · url: ${e.ref}`);

  let dbOk = false;
  if (e.url && keyOk) {
    try {
      const sb = serviceClient();
      const { count, error } = await sb.from('profiles').select('user_id', { count: 'exact', head: true }).eq('role', 'admin');
      if (error) add('Database reachable with server key', false, /permission denied/i.test(error.message) ? `${error.message} → ${GRANTS_HINT}` : error.message);
      else { dbOk = true; add('Database reachable with server key', true); add('Super Admin account exists', count > 0, count > 0 ? `${count} admin(s)` : 'Run supabase/fix-admin.sql'); }
    } catch (err) { add('Database reachable with server key', false, err.message); }
  }

  const h = req.headers.authorization || '';
  const token = /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, '').trim() : '';
  if (token && token !== 'undefined') {
    const c = jwtPayload(token) || {};
    let tokHost = ''; try { tokHost = new URL(c.iss || '').host; } catch { tokHost = ''; }
    add('Your login is for the same project', !tokHost || !e.host || tokHost === e.host, tokHost ? `login: ${tokHost} · server: ${e.host || '—'}` : '');
    if (dbOk) {
      try { const me = await getCaller(req); isAdmin = me.profile.role === 'admin'; add('Your session is accepted', true, `${me.profile.login_id} · ${me.profile.role}`); }
      catch (err) { add('Your session is accepted', false, err.message); }
    }
  } else add('Your session is accepted', false, 'No login token sent (open this from the app while logged in)');

  add('Login ID domain', true, `client/staff IDs use @${LOGIN_DOMAIN} (must match PK.LOGIN_DOMAIN in config.js)`);
  try {
    const cfg = await loadEwbConfig(dbOk ? serviceClient() : null);
    add('E-Way Bill mode', cfg.mode === 'simulator' || !!(cfg.base && cfg.publicKey), cfg.mode === 'simulator' ? 'simulator (no government call)' : `${cfg.rawMode} · ${cfg.base || 'provider URL missing'}${cfg.publicKey ? '' : ' · public key missing'}`);
  } catch (err) { add('E-Way Bill mode', false, err.message); }
  const g = await geminiVerify();
  checks.push({ name: 'Gemini AI key (GEMINI_API_KEY)', ok: g.ok, optional: true,
    detail: g.ok ? `verified · ${g.model} — voice/text chat uses Gemini function calling`
      : g.missing ? 'Not set — chat works with the offline parser only. To enable: 1) open aistudio.google.com → Get API key → Create API key  2) Vercel → Project → Settings → Environment Variables → add GEMINI_API_KEY = your key (Production)  3) Deployments → Redeploy. Optional: GEMINI_MODEL (default gemini-2.5-flash)'
      : `Key set but not working (${g.error}). Check the key in aistudio.google.com, update GEMINI_API_KEY in Vercel, then Redeploy` });

  const ml = await verifyMailer();
  checks.push({ name: 'Security email (Gmail SMTP) — 2-step codes', ok: ml.ok, optional: true,
    detail: ml.ok ? `verified · sending from ${ml.user}`
      : ml.missing ? '2-step verification is OFF until this is set. 1) Gmail account → Security → turn on 2-Step Verification  2) myaccount.google.com/apppasswords → create App Password  3) Vercel → Environment Variables: GMAIL_USER = that Gmail, GMAIL_APP_PASSWORD = the 16 letters  4) Redeploy'
      : `Gmail login failed (${ml.error}). Check GMAIL_USER / GMAIL_APP_PASSWORD (App Password, not your normal password), then Redeploy` });
  try {
    const { error: v6 } = await serviceClient().from('pk_sessions').select('id', { head: true, count: 'exact' }).limit(1);
    checks.push({ name: 'Database v6 update (sessions, invoice series, wallet)', ok: !v6, detail: v6 ? `Not installed — run supabase/v6-upgrade.sql in Supabase SQL Editor (${v6.message})` : 'installed' });
  } catch (e) { /* env problems already reported above */ }

  const ok = checks.every((c) => c.ok || c.optional || /Session|login/.test(c.name));
  if (!isAdmin) {
    for (const c of checks) {
      c.detail = c.ok ? '' : String(c.detail || '').replace(/[a-z0-9]{20}(\.supabase\.co)?/gi, '[project]').replace(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi, '[email]').replace(/\d+ admin\(s\)/, '');
    }
    return send(res, 200, { ok, checks, note: 'Poori details ke liye Super Admin login karke Doctor tab kholiye' });
  }
  send(res, 200, { ok, checks });
}
