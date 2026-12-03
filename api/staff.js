// POST /api/staff — Staff / Operator logins under a shop.
// Allowed: the Shop Owner (role 'client') for HIS shop only, or the Super Admin for any shop.
// Staff themselves cannot call this.
// body: { action: 'list'|'create'|'update'|'password'|'rename'|'disable'|'enable'|'delete', client_id?, user_id?, login_id?, password?, display_name? }
import { handler, getCaller, serviceClient, HttpError, checkLoginId, checkPassword, cleanName, bannedMap, createLogin, renameLogin } from './_lib/common.js';

async function scope(req, body) {
  const caller = await getCaller(req);
  const sb = serviceClient();
  const role = caller.profile.role;
  if (role === 'staff') throw new HttpError(403, 'Staff cannot manage logins — ask your shop owner');
  let clientId;
  if (role === 'admin') {
    if (body.client_id === undefined || body.client_id === null || body.client_id === '') throw new HttpError(400, 'client_id required');
    clientId = body.client_id;
  } else if (role === 'client') {
    clientId = caller.profile.client_id; // owners can only ever touch their own shop
  } else throw new HttpError(403, 'Not allowed');
  const { data: client } = await sb.from('clients').select('id,business_name,plan_status').eq('id', clientId).maybeSingle();
  if (!client) throw new HttpError(404, 'Shop not found');
  if (role === 'client' && client.plan_status === 'Suspended') throw new HttpError(403, 'Account suspended — contact Pree Khata');
  return { caller, sb, client };
}

async function staffOf(sb, client, userId) {
  const { data } = await sb.from('profiles').select('*').eq('user_id', userId).maybeSingle();
  if (!data || data.role !== 'staff' || String(data.client_id) !== String(client.id)) throw new HttpError(404, 'Staff login not found in this shop');
  return data;
}

export default handler(async (req, body) => {
  const { sb, client } = await scope(req, body);
  const A = sb.auth.admin;

  switch (body.action) {
    case 'list': {
      const { data, error } = await sb.from('profiles').select('user_id,login_id,display_name,created_at').eq('client_id', client.id).eq('role', 'staff').order('created_at');
      if (error) throw new HttpError(500, error.message);
      const banned = data.length ? await bannedMap(sb) : {};
      return { staff: data.map((s) => ({ ...s, disabled: !!banned[s.user_id] })) };
    }
    case 'create': {
      const userId = await createLogin(sb, { loginId: checkLoginId(body.login_id), password: checkPassword(body.password), role: 'staff', clientId: client.id, displayName: cleanName(body.display_name), meta: { shop: client.business_name } });
      return { ok: true, user_id: userId };
    }
    case 'update': {
      await staffOf(sb, client, body.user_id);
      const { error } = await sb.from('profiles').update({ display_name: cleanName(body.display_name) }).eq('user_id', body.user_id);
      if (error) throw new HttpError(500, error.message);
      return { ok: true };
    }
    case 'password': {
      await staffOf(sb, client, body.user_id);
      const { error } = await A.updateUserById(body.user_id, { password: checkPassword(body.password) });
      if (error) throw new HttpError(400, error.message);
      return { ok: true };
    }
    case 'rename': {
      await staffOf(sb, client, body.user_id);
      const loginId = checkLoginId(body.login_id);
      await renameLogin(sb, body.user_id, loginId);
      return { ok: true, login_id: loginId };
    }
    case 'disable':
    case 'enable': {
      await staffOf(sb, client, body.user_id);
      const { error } = await A.updateUserById(body.user_id, { ban_duration: body.action === 'disable' ? '876000h' : 'none' });
      if (error) throw new HttpError(400, error.message);
      if (body.action === 'disable') await sb.from('pk_sessions').update({ revoked_at: new Date().toISOString(), revoke_reason: 'disabled' }).eq('user_id', body.user_id).is('revoked_at', null);
      return { ok: true };
    }
    case 'delete': {
      await staffOf(sb, client, body.user_id);
      const { error } = await A.deleteUser(body.user_id); // bills keep created_by_name for the audit trail
      if (error) throw new HttpError(400, error.message);
      return { ok: true };
    }
    default:
      throw new HttpError(400, 'Unknown action');
  }
});
