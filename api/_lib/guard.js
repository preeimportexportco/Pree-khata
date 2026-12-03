// Super Admin protection (server only): email codes (2-step), approvals for critical changes,
// security alerts and the audit log. Codes go to EVERY protected email (pk_protected_emails).
import crypto from 'node:crypto';
import { HttpError, deviceText } from './common.js';
import { mailerInfo, sendMail, mailHtml } from './mailer.js';

const CODE_MIN = 10;          // a code is valid for 10 minutes
const MAX_TRIES = 5;
const PEPPER = () => process.env.SUPABASE_SERVICE_ROLE_KEY || 'pk';
export const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const codeHash = (id, code) => sha(`${id}:${String(code).trim()}:${PEPPER()}`);

/** 2-step is ON when email is configured, unless ADMIN_2STEP=off is set in Vercel (emergency only). */
export function twoStepActive() {
  return mailerInfo().configured && String(process.env.ADMIN_2STEP || '').toLowerCase() !== 'off';
}
export async function protectedEmails(sb) {
  const { data, error } = await sb.from('pk_protected_emails').select('email,label,added_by,created_at').order('created_at');
  if (error) throw new HttpError(500, error.message);
  return data || [];
}
export const maskEmail = (e) => String(e).replace(/^(.{2})[^@]*(@.*)$/, (m, a, b) => `${a}${'•'.repeat(4)}${b}`);
const istNow = () => new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const who = (c) => `${(c.profile.display_name || '').trim() || c.profile.login_id} (${c.profile.login_id} · ${c.profile.role === 'client' ? 'owner' : c.profile.role})`;

export async function logEvent(sb, caller, action, detail) {
  try {
    await sb.from('pk_security_log').insert({ user_id: caller ? caller.user.id : null, login_id: caller ? caller.profile.login_id : null, action: String(action).slice(0, 60),
      detail: String(detail || '').slice(0, 500), device: caller ? deviceText(caller.session) : null, ip: caller ? caller.ip : null });
  } catch (e) { /* the log never blocks the action */ }
}

/** Sends an alert (no code) to every protected email. Never throws. */
export async function alertOwners(sb, caller, title, what) {
  try {
    if (!mailerInfo().configured) return false;
    const to = (await protectedEmails(sb)).map((x) => x.email);
    if (!to.length) return false;
    const rows = [['What', what], ['By', caller ? who(caller) : 'system'], ['Device', caller ? deviceText(caller.session) : '—'], ['IP', (caller && caller.ip) || '—'], ['Time (IST)', istNow()]];
    await sendMail({ to, subject: `⚠️ ${title} — Pree Bolta Sunta Khata`, text: rows.map(([k, v]) => `${k}: ${v}`).join('\n'), html: mailHtml(title, 'Aapke portal par yeh security event hua:', rows) });
    return true;
  } catch (e) { console.error('alert mail failed', e.message); return false; }
}

/** Creates a 6-digit code and emails it to all protected emails. → { otp_id, sent_to: [masked], summary } */
export async function createOtp(sb, caller, { purpose, summary, actionHash = null }) {
  const since = new Date(Date.now() - 15 * 60e3).toISOString();
  const { count } = await sb.from('pk_otp').select('id', { count: 'exact', head: true }).eq('user_id', caller.user.id).gte('created_at', since);
  if ((count || 0) >= 6) throw Object.assign(new HttpError(429, 'Bahut zyada code maange gaye — 15 minute baad try kariye'), { code: 'OTP_RATE' });
  const emails = (await protectedEmails(sb)).map((x) => x.email);
  if (!emails.length) throw new HttpError(500, 'Koi protected email save nahi hai — supabase/v6-upgrade.sql chalaiye');
  const id = crypto.randomUUID();
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const { error } = await sb.from('pk_otp').insert({ id, user_id: caller.user.id, session_id: caller.sessionId, purpose, action_hash: actionHash, summary: String(summary).slice(0, 300),
    code_hash: codeHash(id, code), expires_at: new Date(Date.now() + CODE_MIN * 60e3).toISOString(), device: deviceText(caller.session), ip: caller.ip });
  if (error) throw new HttpError(500, error.message);
  const rows = [['Kya ho raha hai', summary], ['Kaun', who(caller)], ['Device', deviceText(caller.session)], ['IP', caller.ip || '—'], ['Time (IST)', istNow()], ['Code valid', `${CODE_MIN} minute`]];
  try {
    await sendMail({ to: emails, subject: `${code} — Pree Khata approval code (${purpose === 'login' ? 'Super Admin login' : 'critical change'})`,
      text: `Code: ${code}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nAgar yeh aap nahi hain, code kisi ko na dein aur Access mein us device ko remove kariye.`,
      html: mailHtml(purpose === 'login' ? 'Super Admin login approval' : 'Critical change approval', 'Is kaam ko approve karne ke liye yeh code portal mein daaliye:', rows, code) });
  } catch (e) {
    await sb.from('pk_otp').delete().eq('id', id);
    throw Object.assign(new HttpError(502, `Email nahi gaya: ${e.message} — Vercel mein GMAIL_USER / GMAIL_APP_PASSWORD check kariye`), { code: 'MAIL_FAIL' });
  }
  await logEvent(sb, caller, purpose === 'login' ? 'otp_login_sent' : 'otp_action_sent', summary);
  return { otp_id: id, sent_to: emails.map(maskEmail), summary, minutes: CODE_MIN };
}

/** Checks a code. Throws a clear error when wrong / expired / used up. */
export async function verifyOtp(sb, caller, { otpId, code, purpose, actionHash = null }) {
  const { data: o, error } = await sb.from('pk_otp').select('*').eq('id', otpId).maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!o || o.user_id !== caller.user.id || o.purpose !== purpose) throw Object.assign(new HttpError(400, 'Code request nahi mili — naya code mangaiye'), { code: 'OTP_INVALID' });
  if (purpose === 'login' && o.session_id && caller.sessionId && o.session_id !== caller.sessionId) throw Object.assign(new HttpError(400, 'Yeh code kisi aur login ke liye tha'), { code: 'OTP_INVALID' });
  if (actionHash && o.action_hash !== actionHash) throw Object.assign(new HttpError(400, 'Yeh code kisi aur change ke liye tha — naya code mangaiye'), { code: 'OTP_INVALID' });
  if (o.used_at) throw Object.assign(new HttpError(400, 'Yeh code pehle hi use ho chuka hai'), { code: 'OTP_USED' });
  if (new Date(o.expires_at) < new Date()) throw Object.assign(new HttpError(400, 'Code expire ho gaya — naya code mangaiye'), { code: 'OTP_EXPIRED' });
  if (o.attempts >= MAX_TRIES) throw Object.assign(new HttpError(429, 'Bahut galat koshish — naya code mangaiye'), { code: 'OTP_LOCKED' });
  if (!/^\d{6}$/.test(String(code || '').trim()) || codeHash(o.id, code) !== o.code_hash) {
    await sb.from('pk_otp').update({ attempts: o.attempts + 1 }).eq('id', o.id);
    if (o.attempts + 1 >= MAX_TRIES) await alertOwners(sb, caller, 'Galat code 5 baar daala gaya', o.summary);
    throw Object.assign(new HttpError(400, `Code galat hai (${MAX_TRIES - o.attempts - 1} koshish baaki)`), { code: 'OTP_WRONG' });
  }
  await sb.from('pk_otp').update({ used_at: new Date().toISOString() }).eq('id', o.id);
  return o;
}

const stable = (v) => (Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((a, k) => { a[k] = stable(v[k]); return a; }, {}) : v);
export const actionHashOf = (body) => { const { otp, ...rest } = body || {}; return sha(JSON.stringify(stable(rest))); };

/**
 * Critical changes (add / remove Super Admin, admin passwords, protected emails, deleting a client …):
 * needs an email code. First call → 428 OTP_REQUIRED (code emailed). Second call with body.otp = {id, code} → allowed.
 * If email is not configured, the change is allowed but logged (shown as a warning in Access).
 */
export async function requireApproval(sb, caller, body, summary) {
  if (!twoStepActive()) { await logEvent(sb, caller, 'critical_unverified', summary); return { verified: false }; }
  const h = actionHashOf(body);
  if (body && body.otp && body.otp.id) {
    await verifyOtp(sb, caller, { otpId: body.otp.id, code: body.otp.code, purpose: 'action', actionHash: h });
    await logEvent(sb, caller, 'critical_approved', summary);
    alertOwners(sb, caller, 'Critical change approved', summary);
    return { verified: true };
  }
  const o = await createOtp(sb, caller, { purpose: 'action', summary, actionHash: h });
  throw Object.assign(new HttpError(428, 'Is change ke liye email code chahiye'), { code: 'OTP_REQUIRED', details: o });
}
