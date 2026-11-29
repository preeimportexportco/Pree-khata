// GET/POST /api/health — configuration check (no secrets are returned).
// Open https://<your-site>/api/health in a browser, or use "Server check" in the Super Admin Panel.
import { envInfo, serviceClient, getCaller, jwtPayload, send, LOGIN_DOMAIN } from './_lib/common.js';
import { loadEwbConfig } from './_lib/nic-ewb.js';

export default async function health(req, res) {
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
      if (error) add('Database reachable with server key', false, error.message);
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
      try { const me = await getCaller(req); add('Your session is accepted', true, `${me.profile.login_id} · ${me.profile.role}`); }
      catch (err) { add('Your session is accepted', false, err.message); }
    }
  } else add('Your session is accepted', false, 'No login token sent (open this from the app while logged in)');

  add('Login ID domain', true, `client/staff IDs use @${LOGIN_DOMAIN} (must match PK.LOGIN_DOMAIN in config.js)`);
  try {
    const cfg = await loadEwbConfig(dbOk ? serviceClient() : null);
    add('E-Way Bill mode', cfg.mode === 'simulator' || !!(cfg.base && cfg.publicKey), cfg.mode === 'simulator' ? 'simulator (no government call)' : `${cfg.rawMode} · ${cfg.base || 'provider URL missing'}${cfg.publicKey ? '' : ' · public key missing'}`);
  } catch (err) { add('E-Way Bill mode', false, err.message); }
  add('AI bill parsing (Gemini)', true, process.env.GEMINI_API_KEY ? `on · ${process.env.GEMINI_MODEL || 'gemini-3.6-flash'}` : 'off — offline smart parser only');

  send(res, 200, { ok: checks.every((c) => c.ok || /Session|login/.test(c.name)), checks });
}
