/* =====================================================================
   Pree Khata — api/_lib/vault.js (v19) · Password Manager store
   Every password set for a shop OWNER or STAFF login (create, change, reset) is also kept as a
   locked copy: AES-256-GCM, key only on the server (PK_VAULT_KEY, else derived from the service
   role key). Only the Super Admin API can open it. Super Admin passwords are never kept.
   Supabase itself still keeps only its one-way hash — the copy is ours, for "client forgot".
   ===================================================================== */
import crypto from 'node:crypto';

const key = () => crypto.createHash('sha256').update(`pk-vault:${process.env.PK_VAULT_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || ''}`).digest();
export function seal(text) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${c.getAuthTag().toString('base64url')}.${enc.toString('base64url')}`;
}
export function open(sealed) {
  const [v, iv, tag, enc] = String(sealed || '').split('.');
  if (v !== 'v1' || !iv || !tag || !enc) throw new Error('bad vault entry');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8');
}
/** keep the copy (never throws — a vault problem must never stop a login from being created) */
export async function vaultPut(sb, { userId, password, role, clientId = null, loginId = null, by = null }) {
  if (!userId || !password || role === 'admin') return false;
  try {
    const row = { user_id: userId, client_id: clientId === null || clientId === undefined ? null : String(clientId), role, login_id: loginId, enc: seal(password), set_at: new Date().toISOString(), set_by: by ? String(by).slice(0, 60) : null };
    const { data: had } = await sb.from('pk_pw_vault').update(row).eq('user_id', userId).select('user_id');
    if (had && had.length) return true;
    const { error } = await sb.from('pk_pw_vault').insert(row);
    return !error;
  } catch (e) { return false; }
}
/** a readable password that passes the 8-character rule: e.g. "Sona-4827-Kp" */
export function newPassword() {
  const W = ['Sona', 'Moti', 'Heera', 'Pankh', 'Tara', 'Neel', 'Kesar', 'Gulab', 'Chand', 'Dhoop', 'Megh', 'Kamal', 'Shiv', 'Ganga', 'Mehar', 'Ratan'];
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ', a = 'abcdefghjkmnpqrstuvwxyz';
  const r = (n) => crypto.randomInt(n);
  return `${W[r(W.length)]}-${String(r(9000) + 1000)}-${A[r(A.length)]}${a[r(a.length)]}`;
}
export const byOf = (caller) => `${(caller.profile.display_name || '').trim() || caller.profile.login_id}${caller.profile.role === 'admin' ? ' (admin)' : caller.profile.role === 'client' ? ' (owner)' : ''}`;
