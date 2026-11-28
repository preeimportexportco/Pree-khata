// POST /api/admin  — Super Admin only.
// Client logins (create / reset password / change ID / disable / enable / delete)
// and per-client E-Way Bill API credentials (stored server-side, never sent back).
import { handler, requireAdmin, serviceClient, loginToEmail, HttpError } from './_lib/common.js';
import { ewbConfig } from './_lib/nic-ewb.js';

const LOGIN_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

function checkLogin(id) {
  const v = String(id || '').trim().toLowerCase();
  if (!LOGIN_RE.test(v)) throw new HttpError(400, 'User ID: 3–32 characters, letters/numbers/._- only (e.g. sharma.hardware)');
  return v;
}
function checkPassword(p) {
  if (typeof p !== 'string' || p.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
  return p;
}
async function clientProfile(sb, userId) {
  const { data, error } = await sb.from('profiles').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!data) throw new HttpError(404, 'Login not found');
  if (data.role !== 'client') throw new HttpError(400, 'Admin logins are managed from your own account settings');
  return data;
}

export default handler(async (req, body) => {
  await requireAdmin(req);
  const sb = serviceClient();
  const A = sb.auth.admin;

  switch (body.action) {
    case 'logins_list': {
      const { data: profiles, error } = await sb.from('profiles').select('*').eq('role', 'client');
      if (error) throw new HttpError(500, error.message);
      const banned = {};
      for (let page = 1; page < 50; page++) {
        const { data, error: e } = await A.listUsers({ page, perPage: 1000 });
        if (e) throw new HttpError(500, e.message);
        for (const u of data.users) banned[u.id] = !!(u.banned_until && new Date(u.banned_until) > new Date());
        if (data.users.length < 1000) break;
      }
      return { logins: profiles.map((p) => ({ user_id: p.user_id, client_id: p.client_id, login_id: p.login_id, disabled: !!banned[p.user_id], created_at: p.created_at })) };
    }

    case 'login_create': {
      const login_id = checkLogin(body.login_id);
      const password = checkPassword(body.password);
      if (body.client_id === undefined || body.client_id === null || body.client_id === '') throw new HttpError(400, 'client_id required');
      const { data: client } = await sb.from('clients').select('id,business_name').eq('id', body.client_id).maybeSingle();
      if (!client) throw new HttpError(404, 'Client not found');
      const { data: taken } = await sb.from('profiles').select('user_id').eq('login_id', login_id).maybeSingle();
      if (taken) throw new HttpError(409, 'This User ID is already used');
      const { data: created, error } = await A.createUser({ email: loginToEmail(login_id), password, email_confirm: true, user_metadata: { login_id, client: client.business_name } });
      if (error) throw new HttpError(400, error.message);
      const { error: pErr } = await sb.from('profiles').insert({ user_id: created.user.id, role: 'client', client_id: client.id, login_id });
      if (pErr) { await A.deleteUser(created.user.id); throw new HttpError(500, pErr.message); }
      return { ok: true, user_id: created.user.id, login_id };
    }

    case 'login_password': {
      await clientProfile(sb, body.user_id);
      const { error } = await A.updateUserById(body.user_id, { password: checkPassword(body.password) });
      if (error) throw new HttpError(400, error.message);
      return { ok: true };
    }

    case 'login_rename': {
      await clientProfile(sb, body.user_id);
      const login_id = checkLogin(body.login_id);
      const { data: taken } = await sb.from('profiles').select('user_id').eq('login_id', login_id).maybeSingle();
      if (taken && taken.user_id !== body.user_id) throw new HttpError(409, 'This User ID is already used');
      const { error } = await A.updateUserById(body.user_id, { email: loginToEmail(login_id), email_confirm: true, user_metadata: { login_id } });
      if (error) throw new HttpError(400, error.message);
      const { error: pErr } = await sb.from('profiles').update({ login_id }).eq('user_id', body.user_id);
      if (pErr) throw new HttpError(500, pErr.message);
      return { ok: true, login_id };
    }

    case 'login_disable':
    case 'login_enable': {
      await clientProfile(sb, body.user_id);
      const { error } = await A.updateUserById(body.user_id, { ban_duration: body.action === 'login_disable' ? '876000h' : 'none' });
      if (error) throw new HttpError(400, error.message);
      return { ok: true };
    }

    case 'login_delete': {
      await clientProfile(sb, body.user_id);
      const { error } = await A.deleteUser(body.user_id);
      if (error) throw new HttpError(400, error.message);
      return { ok: true };
    }

    case 'ewb_get': {
      const { data } = await sb.from('client_ewb_credentials').select('ewb_gstin,ewb_username,ewb_password,updated_at').eq('client_id', body.client_id).maybeSingle();
      const cfg = ewbConfig();
      return { configured: !!(data && data.ewb_username && data.ewb_password), ewb_gstin: data?.ewb_gstin || '', ewb_username: data?.ewb_username || '', updated_at: data?.updated_at || null, mode: cfg.mode, env: cfg.env };
    }

    case 'ewb_set': {
      const gstin = String(body.ewb_gstin || '').trim().toUpperCase();
      if (gstin && !GSTIN_RE.test(gstin)) throw new HttpError(400, 'GSTIN format is not valid');
      const row = { client_id: body.client_id, ewb_gstin: gstin || null, ewb_username: String(body.ewb_username || '').trim() || null, auth_token: null, sek: null, token_expires: null, updated_at: new Date().toISOString() };
      if (body.ewb_password) row.ewb_password = String(body.ewb_password);
      const { error } = await sb.from('client_ewb_credentials').upsert(row, { onConflict: 'client_id' });
      if (error) throw new HttpError(500, error.message);
      return { ok: true };
    }

    case 'ewb_status': {
      const cfg = ewbConfig();
      return { mode: cfg.mode, env: cfg.env, gsp_configured: cfg.mode === 'live' ? !!(cfg.base && cfg.publicKey) : true };
    }

    default:
      throw new HttpError(400, 'Unknown action');
  }
});
