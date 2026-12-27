// POST /api/security — logins, devices and Super Admin protection (v6).
// Everyone:  login_check, otp_verify, otp_resend (2-step for Super Admin logins)
// Admin + Shop Owner (own shop only): users, sessions, revoke, revoke_user, block, unblock, blocked, label, perm_set, set_password
// Super Admin only: status, protected_list / protected_add / protected_remove, trusted_list / trusted_remove, log, test_email
import crypto from 'node:crypto';
import { vaultPut, byOf, open as vaultOpen, newPassword } from './_lib/vault.js';
import { handler, getCaller, serviceClient, HttpError, checkPassword, bannedMap, deviceText, EMAIL_RE } from './_lib/common.js';
import { twoStepActive, protectedEmails, createOtp, verifyOtp, requireApproval, alertOwners, logEvent, sha, maskEmail } from './_lib/guard.js';
import { mailerInfo, sendMail, mailHtml } from './_lib/mailer.js';
import { vapidKeys, saveSub, sendPush, pushTick, staffBill, NO_SQL as PUSH_NO_SQL } from './_lib/push.js';
import { API_BUILD } from './doctor.js';

const TRUST_DAYS = 30;
const ONLINE_MS = 3 * 60e3;
const IDLE_MS = 12 * 3600e3;
const nameOf = (p) => (p ? `${(p.display_name || '').trim() || p.login_id}` : '');

async function markMfa(sb, caller) {
  if (!caller.sessionId) return;
  const { data } = await sb.from('pk_sessions').select('id').eq('id', caller.sessionId).maybeSingle();
  if (data) await sb.from('pk_sessions').update({ mfa_ok: true, ip: caller.ip }).eq('id', caller.sessionId);
  else await sb.from('pk_sessions').insert({ id: caller.sessionId, user_id: caller.user.id, role: caller.profile.role, client_id: null, login_id: caller.profile.login_id, mfa_ok: true, ip: caller.ip });
}

/** Who may manage which login: admin → everyone; owner → own shop's owner + staff logins; staff → only own. */
function canManage(caller, target) {
  if (!target) return false;
  if (caller.profile.role === 'admin') return true;
  if (target.user_id === caller.user.id) return true;
  if (caller.profile.role === 'client') return String(target.client_id) === String(caller.profile.client_id) && ['client', 'staff'].includes(target.role);
  return false;
}
async function profileById(sb, userId) {
  const { data, error } = await sb.from('profiles').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!data) throw new HttpError(404, 'Login nahi mila');
  return data;
}
/** Shop scope for lists: admin may pass client_id (or nothing = everyone); owner = own shop. */
function scopeOf(caller, body) {
  if (caller.profile.role === 'admin') return body.client_id ? String(body.client_id) : null;
  if (caller.profile.role === 'client') return String(caller.profile.client_id);
  throw new HttpError(403, 'Staff Access panel nahi khol sakta');
}
async function expireIdle(sb) {
  const { error } = await sb.from('pk_sessions').update({ revoked_at: new Date().toISOString(), revoke_reason: 'idle', revoked_by: 'system' })
    .eq('remember', false).is('revoked_at', null).is('ended_at', null).lt('last_seen', new Date(Date.now() - IDLE_MS).toISOString());
  // v30: "Remember me" logins are never expired for being idle (filter only works once v21 SQL is run).
  if (error && /remember/i.test(error.message)) await sb.from('pk_sessions').update({ revoked_at: new Date().toISOString(), revoke_reason: 'idle', revoked_by: 'system' })
    .is('revoked_at', null).is('ended_at', null).lt('last_seen', new Date(Date.now() - IDLE_MS).toISOString());
}
async function revokeRows(sb, caller, rows, reason) {
  const ids = rows.map((r) => r.id);
  if (!ids.length) return 0;
  const { error } = await sb.from('pk_sessions').update({ revoked_at: new Date().toISOString(), revoked_by: nameOf(caller.profile), revoke_reason: reason }).in('id', ids);
  if (error) throw new HttpError(500, error.message);
  return ids.length;
}

export default handler(async (req, body) => {
  const caller = await getCaller(req);
  const sb = serviceClient();
  const role = caller.profile.role;
  const isAdmin = role === 'admin';
  const adminOk = isAdmin && (!caller.sessionsReady || !caller.sessionId || (caller.session && caller.session.mfa_ok));
  const needAdmin = () => { if (!isAdmin) throw new HttpError(403, 'Sirf Super Admin'); if (!adminOk) throw Object.assign(new HttpError(403, '2-step verification pending'), { code: 'MFA_REQUIRED' }); };
  const needManager = () => { if (isAdmin) return needAdmin(); if (role !== 'client') throw new HttpError(403, 'Sirf shop owner ya Super Admin'); };

  switch (body.action) {
    /* ---------------- 2-step verification (Super Admin logins) ---------------- */
    case 'login_check': {
      if (caller.sessionId) await sb.from('pk_sessions').update({ ip: caller.ip }).eq('id', caller.sessionId);
      if (!isAdmin) return { ok: true };
      if (!caller.sessionsReady) return { ok: true, warning: 'v6 database update baaki hai — supabase/v6-upgrade.sql chalaiye' };
      if (caller.session && caller.session.mfa_ok) return { ok: true };
      if (!twoStepActive()) {
        await markMfa(sb, caller);
        await logEvent(sb, caller, 'admin_login_no_2step', 'Email not configured');
        return { ok: true, warning: mailerInfo().configured ? '2-step band hai (ADMIN_2STEP=off)' : '2-step OFF — Vercel mein GMAIL_USER aur GMAIL_APP_PASSWORD daaliye' };
      }
      const devId = String(body.device_id || '').slice(0, 64), tok = String(body.trust_token || '');
      if (devId && tok) {
        const { data: t } = await sb.from('pk_trusted_devices').select('*').eq('user_id', caller.user.id).eq('device_id', devId).gt('expires_at', new Date().toISOString());
        const hit = (t || []).find((x) => x.token_hash === sha(tok));
        if (hit) {
          await markMfa(sb, caller);
          await sb.from('pk_trusted_devices').update({ last_used: new Date().toISOString() }).eq('id', hit.id);
          await logEvent(sb, caller, 'admin_login_trusted', deviceText(caller.session));
          return { ok: true, trusted: true };
        }
      }
      const o = await createOtp(sb, caller, { purpose: 'login', summary: `Super Admin login — ${caller.profile.login_id} from ${deviceText(caller.session)}` });
      return { otp_required: true, ...o };
    }
    case 'otp_verify': {
      const o = await verifyOtp(sb, caller, { otpId: body.otp_id, code: body.code, purpose: 'login' });
      await markMfa(sb, caller);
      let trust_token = null;
      if (body.trust && caller.session && caller.session.device_id) {
        trust_token = crypto.randomBytes(32).toString('hex');
        await sb.from('pk_trusted_devices').insert({ user_id: caller.user.id, device_id: caller.session.device_id, token_hash: sha(trust_token), label: deviceText(caller.session), expires_at: new Date(Date.now() + TRUST_DAYS * 864e5).toISOString() });
      }
      await logEvent(sb, caller, 'admin_login_verified', o.summary);
      return { ok: true, trust_token, trust_days: TRUST_DAYS };
    }
    case 'otp_resend': {
      const { data: o } = await sb.from('pk_otp').select('*').eq('id', body.otp_id).maybeSingle();
      if (!o || o.user_id !== caller.user.id) throw new HttpError(404, 'Code request nahi mili');
      await sb.from('pk_otp').update({ used_at: new Date().toISOString() }).eq('id', o.id);
      return { otp_required: true, ...(await createOtp(sb, caller, { purpose: o.purpose, summary: o.summary, actionHash: o.action_hash })) };
    }

    /* ---------------- Access panel: users + devices ---------------- */
    case 'users': {
      needManager();
      const scope = scopeOf(caller, body);
      let q = sb.from('profiles').select('user_id,role,client_id,login_id,display_name,can_edit_bills,can_delete_bills,created_at');
      if (scope) q = q.eq('client_id', scope).in('role', ['client', 'staff']);
      const { data: people, error } = await q;
      if (error) throw new HttpError(500, error.message);
      await expireIdle(sb);
      const ids = people.map((p) => p.user_id);
      const { data: sess } = ids.length ? await sb.from('pk_sessions').select('user_id').in('user_id', ids).is('revoked_at', null).is('ended_at', null) : { data: [] };
      const cnt = {}; for (const s of sess || []) cnt[s.user_id] = (cnt[s.user_id] || 0) + 1;
      const banned = await bannedMap(sb);
      const order = { admin: 0, client: 1, staff: 2 };
      return {
        users: people.sort((a, b) => (order[a.role] - order[b.role]) || String(a.login_id).localeCompare(String(b.login_id))).map((p) => ({
          ...p, edit: p.role === 'admin' ? true : (p.can_edit_bills ?? p.role === 'client'), del: p.role === 'admin' ? true : (p.can_delete_bills ?? p.role === 'client'),
          devices: cnt[p.user_id] || 0, disabled: !!banned[p.user_id], is_me: p.user_id === caller.user.id })),
      };
    }
    case 'sessions': {
      if (!isAdmin && role !== 'client') {    // staff: only own devices
        const { data } = await sb.from('pk_sessions').select('*').eq('user_id', caller.user.id).is('revoked_at', null).is('ended_at', null);
        return { sessions: (data || []).map((s) => ({ ...s, is_me: s.id === caller.sessionId, online: Date.now() - new Date(s.last_seen) < ONLINE_MS })) };
      }
      needManager();
      await expireIdle(sb);
      const scope = scopeOf(caller, body);
      // "This device" is always returned, even when the list is filtered to one shop (Super Admin
      // filtered to a shop does not appear in that shop's list) — me_missing = this login is not registered yet.
      const s0 = caller.session && !caller.session.revoked_at && !caller.session.ended_at ? caller.session : null;
      const me = s0 ? { id: s0.id, user_id: s0.user_id, role: s0.role, client_id: s0.client_id, login_id: s0.login_id, device_label: s0.device_label, os: s0.os, browser: s0.browser, model: s0.model,
        ip: s0.ip, created_at: s0.created_at, last_seen: s0.last_seen, mfa_ok: s0.mfa_ok, online: true, is_me: true } : null;
      let q = sb.from('pk_sessions').select('*').is('revoked_at', null).is('ended_at', null).order('last_seen', { ascending: false }).limit(500);
      if (scope) q = q.eq('client_id', scope).in('role', ['client', 'staff']);
      const { data, error } = await q;
      if (error) throw new HttpError(500, error.message);
      const uids = [...new Set((data || []).map((s) => s.user_id))];
      const { data: ps } = uids.length ? await sb.from('profiles').select('user_id,display_name,login_id,role,client_id').in('user_id', uids) : { data: [] };
      const byId = Object.fromEntries((ps || []).map((p) => [p.user_id, p]));
      return {
        sessions: (data || []).map((s) => ({ id: s.id, user_id: s.user_id, role: s.role, client_id: s.client_id, login_id: s.login_id, display_name: byId[s.user_id] ? byId[s.user_id].display_name : null,
          device_id: s.device_id, device_label: s.device_label, os: s.os, browser: s.browser, model: s.model, ip: s.ip, created_at: s.created_at, last_seen: s.last_seen, mfa_ok: s.mfa_ok,
          online: Date.now() - new Date(s.last_seen) < ONLINE_MS, is_me: s.id === caller.sessionId })),
        me, me_missing: !!caller.sessionsReady && !!caller.sessionId && !s0,
      };
    }
    case 'revoke':
    case 'block': {
      const { data: s } = await sb.from('pk_sessions').select('*').eq('id', body.session_id).maybeSingle();
      if (!s) throw new HttpError(404, 'Device session nahi mila');
      const target = await profileById(sb, s.user_id);
      if (role === 'staff' && s.user_id !== caller.user.id) throw new HttpError(403, 'Not allowed');
      if (role !== 'staff') needManager();
      if (!canManage(caller, target)) throw new HttpError(403, 'Is login ko aap manage nahi kar sakte');
      await revokeRows(sb, caller, [s], body.action === 'block' ? 'blocked' : 'kicked');
      if (body.action === 'block' && s.device_id) {
        await sb.from('pk_blocked_devices').upsert({ device_id: s.device_id, label: deviceText(s), client_id: s.client_id, blocked_by: nameOf(caller.profile) }, { onConflict: 'device_id' });
      }
      const what = `${body.action === 'block' ? 'Device BLOCK' : 'Device logout'}: ${target.login_id} (${target.role}) — ${deviceText(s)}`;
      await logEvent(sb, caller, body.action, what);
      if (target.role === 'admin' || isAdmin) alertOwners(sb, caller, body.action === 'block' ? 'Device blocked' : 'Device logged out', what);
      return { ok: true, user_id: target.user_id, login_id: target.login_id, role: target.role, display_name: target.display_name, is_self: target.user_id === caller.user.id, was_me: s.id === caller.sessionId };
    }
    case 'revoke_user': {
      needManager();
      const target = await profileById(sb, body.user_id);
      if (!canManage(caller, target)) throw new HttpError(403, 'Is login ko aap manage nahi kar sakte');
      const { data: rows } = await sb.from('pk_sessions').select('id').eq('user_id', target.user_id).is('revoked_at', null).is('ended_at', null);
      const keepMine = (rows || []).filter((r) => r.id !== caller.sessionId);
      const n = await revokeRows(sb, caller, keepMine, 'kicked');
      const what = `All devices logged out: ${target.login_id} (${target.role}) — ${n} device`;
      await logEvent(sb, caller, 'revoke_user', what);
      if (target.role === 'admin' || isAdmin) alertOwners(sb, caller, 'Login ke sab devices logout', what);
      return { ok: true, count: n, user_id: target.user_id, login_id: target.login_id, role: target.role, display_name: target.display_name, is_self: target.user_id === caller.user.id };
    }
    case 'blocked': {
      needManager();
      const scope = scopeOf(caller, body);
      let q = sb.from('pk_blocked_devices').select('*').order('created_at', { ascending: false });
      if (scope) q = q.eq('client_id', scope);
      const { data } = await q;
      return { blocked: data || [] };
    }
    case 'unblock': {
      needManager();
      const { data: b } = await sb.from('pk_blocked_devices').select('*').eq('device_id', body.device_id).maybeSingle();
      if (!b) return { ok: true };
      if (!isAdmin && String(b.client_id) !== String(caller.profile.client_id)) throw new HttpError(403, 'Not allowed');
      await sb.from('pk_blocked_devices').delete().eq('device_id', b.device_id);
      await logEvent(sb, caller, 'unblock', b.label);
      return { ok: true };
    }
    case 'label': {
      const { data: s } = await sb.from('pk_sessions').select('*').eq('id', body.session_id || caller.sessionId).maybeSingle();
      if (!s) throw new HttpError(404, 'Device session nahi mila');
      if (s.user_id !== caller.user.id) { needManager(); if (!canManage(caller, await profileById(sb, s.user_id))) throw new HttpError(403, 'Not allowed'); }
      const label = String(body.label || '').replace(/[<>]/g, '').trim().slice(0, 60) || null;
      await sb.from('pk_sessions').update({ device_label: label }).eq('id', s.id);
      return { ok: true, label };
    }
    case 'perm_set': {
      needManager();
      const target = await profileById(sb, body.user_id);
      if (target.role === 'admin') throw new HttpError(400, 'Super Admin ke paas hamesha poori permission hoti hai');
      if (!isAdmin && (target.role !== 'staff' || String(target.client_id) !== String(caller.profile.client_id))) throw new HttpError(403, 'Owner sirf apne staff ki permission badal sakta hai');
      const patch = {};
      for (const [k, col] of [['edit', 'can_edit_bills'], ['del', 'can_delete_bills']]) if (k in body) patch[col] = body[k] === null ? null : !!body[k];
      if (!Object.keys(patch).length) throw new HttpError(400, 'Kuch badla nahi');
      const { error } = await sb.from('profiles').update(patch).eq('user_id', target.user_id);
      if (error) throw new HttpError(500, error.message);
      await logEvent(sb, caller, 'perm_set', `${target.login_id}: ${JSON.stringify(patch)}`);
      return { ok: true };
    }
    case 'set_password': {      // used by the "Create New Password" pop-up after removing a device
      const target = await profileById(sb, body.user_id);
      const self = target.user_id === caller.user.id;
      if (!self) { needManager(); if (!canManage(caller, target)) throw new HttpError(403, 'Is login ka password aap nahi badal sakte'); }
      if (role === 'client' && !self && target.role !== 'staff') throw new HttpError(403, 'Owner sirf apne staff ka password badal sakta hai');
      const pw = checkPassword(body.password);
      if (target.role === 'admin') await requireApproval(sb, caller, body, `Super Admin password change — ${target.login_id}`);
      const { error } = await sb.auth.admin.updateUserById(target.user_id, { password: pw });
      if (error) throw new HttpError(400, error.message);
      if (target.role !== 'admin') await vaultPut(sb, { userId: target.user_id, password: pw, role: target.role, clientId: target.client_id, loginId: target.login_id, by: byOf(caller) });
      await logEvent(sb, caller, 'set_password', `${target.login_id} (${target.role})`);
      return { ok: true, login_id: target.login_id };
    }

    /* ---------------- Super Admin protection settings ---------------- */
    case 'status': {
      needAdmin();
      const m = mailerInfo();
      const emails = await protectedEmails(sb);
      const { data: trusted } = await sb.from('pk_trusted_devices').select('id,label,created_at,expires_at,last_used,device_id').eq('user_id', caller.user.id).gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false });
      return { two_step: twoStepActive(), mailer: { configured: m.configured, kind: m.kind, user: m.user }, emergency_off: String(process.env.ADMIN_2STEP || '').toLowerCase() === 'off',
        emails, trusted: trusted || [], this_device: caller.session ? caller.session.device_id : null };
    }
    case 'protected_list': { needAdmin(); return { emails: await protectedEmails(sb) }; }
    case 'protected_add': {
      needAdmin();
      const email = String(body.email || '').trim().toLowerCase();
      if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Email sahi nahi');
      const cur = await protectedEmails(sb);
      if (cur.some((x) => x.email === email)) throw new HttpError(409, 'Yeh email pehle se protected hai');
      await requireApproval(sb, caller, body, `Protected email ADD: ${email}`);
      const { error } = await sb.from('pk_protected_emails').insert({ email, label: String(body.label || '').replace(/[<>]/g, '').slice(0, 60) || null, added_by: nameOf(caller.profile) });
      if (error) throw new HttpError(500, error.message);
      try { await sendMail({ to: email, subject: 'Aap Pree Bolta Sunta Khata ke protected owner email ban gaye', text: 'Ab Super Admin login aur critical changes ke approval codes is email par bhi aayenge.', html: mailHtml('Protected email added', 'Ab Super Admin login aur critical changes ke approval codes is email par bhi aayenge.', [['Added by', nameOf(caller.profile)]]) }); } catch (e) { /* best effort */ }
      return { ok: true, emails: await protectedEmails(sb) };
    }
    case 'protected_remove': {
      needAdmin();
      const email = String(body.email || '').trim().toLowerCase();
      const cur = await protectedEmails(sb);
      if (!cur.some((x) => x.email === email)) throw new HttpError(404, 'Email list mein nahi hai');
      if (cur.length <= 1) throw new HttpError(400, 'Kam se kam ek protected email rehna zaroori hai');
      await requireApproval(sb, caller, body, `Protected email REMOVE: ${email}`);
      await sb.from('pk_protected_emails').delete().eq('email', email);
      return { ok: true, emails: await protectedEmails(sb) };
    }
    case 'trusted_list': {
      needAdmin();
      const { data } = await sb.from('pk_trusted_devices').select('id,label,created_at,expires_at,last_used').eq('user_id', caller.user.id).gt('expires_at', new Date().toISOString());
      return { trusted: data || [] };
    }
    case 'trusted_remove': {
      needAdmin();
      await sb.from('pk_trusted_devices').delete().eq('user_id', caller.user.id).eq('id', body.id);
      return { ok: true };
    }
    case 'log': {
      needAdmin();
      const { data } = await sb.from('pk_security_log').select('*').order('at', { ascending: false }).limit(100);
      return { log: data || [] };
    }
    case 'test_email': {
      needAdmin();
      const to = (await protectedEmails(sb)).map((x) => x.email);
      await sendMail({ to, subject: 'Test — Pree Bolta Sunta Khata security emails kaam kar rahe hain', text: 'Yeh test email hai.', html: mailHtml('Test email', 'Security emails sahi set hain. 2-step codes isi tarah aayenge.', [['Sent by', nameOf(caller.profile)], ['Device', deviceText(caller.session)]]) });
      return { ok: true, sent_to: to.map(maskEmail) };
    }
    /* ---------------- v37: phone notifications (everyone, own phone only) ---------------- */
    case 'push_key': {
      try { const k = await vapidKeys(sb); return { public_key: k.publicKey }; }
      catch (e) { throw Object.assign(new HttpError(e.code === 'NO_PUSH_SQL' ? 501 : 500, e.message), { code: e.code || 'PUSH' }); }
    }
    case 'push_subscribe': {
      try { const id = await saveSub(sb, caller, body.sub, body.device); return { ok: true, id }; }
      catch (e) { throw new HttpError(e.status || 500, e.message); }
    }
    case 'push_unsubscribe': {
      if (body.endpoint) await sb.from('pk_push_subs').delete().eq('endpoint', String(body.endpoint)).eq('user_id', caller.user.id);
      return { ok: true };
    }
    case 'push_test': {
      const r = await sendPush(sb, { to: { userIds: [caller.user.id] }, kind: 'test', clientId: caller.profile.client_id ?? null, by: nameOf(caller.profile), url: '/',
        title: '🔔 Notifications chalu hain', body: 'Is phone par ab bill, plan aur update ki khabar aayegi.' });
      return r;
    }
    case 'push_tick': {          // the app was opened → automatic checks (cheap, at most every 10 min per server)
      try { return await pushTick(sb, API_BUILD); } catch (e) { return { ran: false }; }
    }
    case 'push_bill': {          // a staff member just saved a bill → tell the shop owner
      if (role !== 'staff' || !caller.profile.client_id) return { skipped: true };
      const inv = String(body.invoice_no || '').slice(0, 40);
      if (!inv) throw new HttpError(400, 'invoice_no chahiye');
      const { data: rows, error } = await sb.from('bills').select('invoice_no,party_name,total_amount,created_by_user_id')
        .eq('client_id', caller.profile.client_id).eq('invoice_no', inv).limit(200);
      if (error) throw new HttpError(500, error.message);
      if (!rows || !rows.length || !rows.some((r) => r.created_by_user_id === caller.user.id)) return { skipped: true };   // only your own bill
      const total = rows.reduce((a, r) => a + (Number(r.total_amount) || 0), 0);
      try { return await staffBill(sb, caller, { invoice_no: inv, party_name: rows[0].party_name, total }); }
      catch (e) { return { skipped: true, error: e.message === PUSH_NO_SQL ? 'no_sql' : 'send' }; }
    }
    default:
      throw new HttpError(400, 'Unknown action');
  }
});
