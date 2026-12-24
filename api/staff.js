// POST /api/staff — Staff / Operator logins under a shop.
// Allowed: the Shop Owner (role 'client') for HIS shop only, or the Super Admin for any shop.
// Staff themselves cannot call this.
// body: { action: 'list'|'create'|'update'|'password'|'rename'|'disable'|'enable'|'delete', client_id?, user_id?, login_id?, password?, display_name? }
// v11: staff made by a shop owner start BLOCKED with approval 'pending' — only the Super Admin can approve / reject
//      ('approvals' | 'approve' | 'reject', Super Admin only). Staff made by the Super Admin are approved at once.
import { vaultPut, byOf, open as vaultOpen, newPassword } from './_lib/vault.js';
import { handler, getCaller, serviceClient, HttpError, planPaused, planPausedError, checkLoginId, checkPassword, cleanName, bannedMap, createLogin, renameLogin } from './_lib/common.js';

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
  const { data: client } = await sb.from('clients').select('id,business_name,plan_status,plan_until').eq('id', clientId).maybeSingle();
  if (!client) throw new HttpError(404, 'Shop not found');
  if (role === 'client' && client.plan_status === 'Suspended') throw new HttpError(403, 'Account suspended — contact Pree Khata');
  if (role === 'client' && planPaused(client)) throw planPausedError();
  return { caller, sb, client };
}

async function staffOf(sb, client, userId) {
  const { data } = await sb.from('profiles').select('*').eq('user_id', userId).maybeSingle();
  if (!data || data.role !== 'staff' || String(data.client_id) !== String(client.id)) throw new HttpError(404, 'Staff login not found in this shop');
  return data;
}

const BAN = '876000h';
const noV11 = (e) => /approval|requested_at|column .* does not exist|schema cache/i.test((e && e.message) || '');
const V11 = () => new HttpError(501, 'Staff approval ke liye Supabase mein supabase/v11-upgrade.sql chalaiye');

/** v11 · Super Admin: pending staff of every shop, approve, reject */
async function approvals(req, body) {
  const caller = await getCaller(req);
  if (caller.profile.role !== 'admin') throw new HttpError(403, 'Sirf Super Admin staff approve kar sakta hai');
  const sb = serviceClient(), who = `${(caller.profile.display_name || '').trim() || caller.profile.login_id}`;
  if (body.action === 'approvals') {
    const { data, error } = await sb.from('profiles').select('user_id,login_id,display_name,client_id,requested_at,approval').eq('approval', 'pending').eq('role', 'staff').order('requested_at');
    if (error) { if (noV11(error)) throw V11(); throw new HttpError(500, error.message); }
    const ids = [...new Set(data.map((r) => String(r.client_id)))];
    const { data: shops } = ids.length ? await sb.from('clients').select('id,business_name,owner_name').in('id', ids) : { data: [] };
    const by = Object.fromEntries((shops || []).map((c) => [String(c.id), c]));
    return { pending: data.map((r) => ({ ...r, business_name: (by[String(r.client_id)] || {}).business_name || '—', owner_name: (by[String(r.client_id)] || {}).owner_name || '' })) };
  }
  const { data: p } = await sb.from('profiles').select('*').eq('user_id', body.user_id).maybeSingle();
  if (!p || p.role !== 'staff') throw new HttpError(404, 'Staff login not found');
  if (p.approval !== 'pending' && p.approval !== 'rejected') throw new HttpError(409, 'Yeh staff pehle se approved hai');
  const ok = body.action === 'approve';
  if (ok) { const { error } = await sb.auth.admin.updateUserById(p.user_id, { ban_duration: 'none' }); if (error) throw new HttpError(400, error.message); }
  const { error } = await sb.from('profiles').update({ approval: ok ? 'approved' : 'rejected', approval_at: new Date().toISOString(), approval_by: who, approval_note: ok ? null : String(body.note || '').replace(/[<>]/g, '').trim().slice(0, 200) || null }).eq('user_id', p.user_id);
  if (error) throw new HttpError(500, error.message);
  return { ok: true, approval: ok ? 'approved' : 'rejected' };
}

export default handler(async (req, body) => {
  if (['approvals', 'approve', 'reject'].includes(body.action)) return approvals(req, body);
  const { caller, sb, client } = await scope(req, body);
  const A = sb.auth.admin;

  switch (body.action) {
    case 'list': {
      let { data, error } = await sb.from('profiles').select('user_id,login_id,display_name,created_at,approval,approval_note').eq('client_id', client.id).eq('role', 'staff').order('created_at');
      if (error && noV11(error)) ({ data, error } = await sb.from('profiles').select('user_id,login_id,display_name,created_at').eq('client_id', client.id).eq('role', 'staff').order('created_at'));
      if (error) throw new HttpError(500, error.message);
      const banned = data.length ? await bannedMap(sb) : {};
      return { staff: data.map((s) => ({ ...s, approval: s.approval || 'approved', disabled: !!banned[s.user_id] })) };
    }
    case 'create': {
      const owner = caller.profile.role === 'client';
      const loginId = checkLoginId(body.login_id), password = checkPassword(body.password);
      if (owner) {   // check v11 first, so a staff login is never left open without approval
        const { error: e } = await sb.from('profiles').select('approval').limit(1);
        if (e) { if (noV11(e)) throw V11(); throw new HttpError(500, e.message); }
      }
      const userId = await createLogin(sb, { loginId, password, role: 'staff', clientId: client.id, displayName: cleanName(body.display_name), meta: { shop: client.business_name }, by: byOf(caller) });
      if (owner) {
        const { error: bErr } = await A.updateUserById(userId, { ban_duration: BAN });
        const { error: pErr } = bErr ? { error: bErr } : await sb.from('profiles').update({ approval: 'pending', requested_at: new Date().toISOString() }).eq('user_id', userId);
        if (pErr) { await A.deleteUser(userId); throw new HttpError(500, pErr.message); }
        return { ok: true, user_id: userId, pending: true };
      }
      return { ok: true, user_id: userId };
    }
    case 'update': {
      await staffOf(sb, client, body.user_id);
      const { error } = await sb.from('profiles').update({ display_name: cleanName(body.display_name) }).eq('user_id', body.user_id);
      if (error) throw new HttpError(500, error.message);
      return { ok: true };
    }
    case 'password': {
      const sf = await staffOf(sb, client, body.user_id);
      const { error } = await A.updateUserById(body.user_id, { password: checkPassword(body.password) });
      if (error) throw new HttpError(400, error.message);
      await vaultPut(sb, { userId: body.user_id, password: body.password, role: 'staff', clientId: client.id, loginId: sf && sf.login_id, by: byOf(caller) });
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
      const st = await staffOf(sb, client, body.user_id);
      if (body.action === 'enable' && st.approval && st.approval !== 'approved') {
        if (caller.profile.role !== 'admin') throw new HttpError(403, st.approval === 'pending' ? 'Super Admin ki approval baaki hai — approve hote hi login chalu ho jayega' : 'Super Admin ne yeh staff reject kiya hai');
        const { error: aErr } = await sb.from('profiles').update({ approval: 'approved', approval_at: new Date().toISOString(), approval_by: `${(caller.profile.display_name || '').trim() || caller.profile.login_id}` }).eq('user_id', body.user_id);
        if (aErr) throw new HttpError(500, aErr.message);
      }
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
