// POST /api/signup — PUBLIC (no login): new visitors ask for a User ID from the Sign-In page.
//   start  { full_name, business_name, email, phone, plan, website }  → emails a 6-digit code (valid 60 s)
//          Gmail SMTP not set (or the email could not be sent) → the request is saved anyway as
//          "Email not verified" so a lead is never lost → { submitted: true, verified: false }
//   verify { request_id, code }                                       → email verified → request appears for the Super Admin
//   resend { request_id }                                             → new code (after the old one expired)
// The Super Admin reads / approves / deletes requests in the portal (table pk_signup_requests, admin-only RLS).
// Email OTP uses the same free Gmail SMTP as 2-step (api/_lib/mailer.js). Phone is format-checked (10-digit Indian mobile).
import crypto from 'node:crypto';
import { handler, serviceClient, HttpError, clientIp, EMAIL_RE, rateLimit } from './_lib/common.js';
import { mailerInfo, sendMail, mailHtml } from './_lib/mailer.js';
import { protectedEmails, sha } from './_lib/guard.js';

const OTP_SECONDS = 60;
const GRACE_MS = 5000;              // network delay allowance
const MAX_TRIES = 5, MAX_SENDS = 5;
const clean = (v, n) => String(v ?? '').replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const hashOf = (id, code) => sha(`signup:${id}:${String(code).trim()}:${process.env.SUPABASE_SERVICE_ROLE_KEY || 'pk'}`);
const newCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
export function normPhone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}
const brandName = async (sb) => { try { const { data } = await sb.from('app_settings').select('brand_name').eq('id', 1).maybeSingle(); return (data && data.brand_name) || 'Pree Bolta Sunta Khata'; } catch (e) { return 'Pree Bolta Sunta Khata'; } };

async function mailCode(sb, row, code) {
  const brand = await brandName(sb);
  await sendMail({
    to: row.email,
    subject: `${code} — ${brand} sign-up code`,
    text: `Namaste ${row.full_name},\n\nAapka verification code: ${code}\nYeh code ${OTP_SECONDS} second ke liye valid hai.\n\nAgar aapne sign-up nahi kiya, is email ko ignore kariye.`,
    html: mailHtml('Email verify kariye', `Namaste ${row.full_name}, ${brand} par sign-up ke liye yeh code daaliye (${OTP_SECONDS} second valid):`, [['Business', row.business_name || '—'], ['Mobile', `+91 ${row.phone}`], ['Plan', row.plan_interest || '—']], code),
  });
}

export default handler(async (req, body) => {
  const sb = serviceClient();
  const ip = clientIp(req);
  const now = Date.now();
  await rateLimit(`signup|${ip || '-'}`, 40, 3600, 'Bahut zyada koshish — 1 ghante baad try kariye');   // v9: all sign-up steps, per IP

  if (body.action === 'start') {
    if (body.website) return { request_id: crypto.randomUUID(), expires_in: OTP_SECONDS };       // hidden field filled = bot → pretend OK
    const row = {
      full_name: clean(body.full_name, 60), business_name: clean(body.business_name, 80) || null,
      email: clean(body.email, 120).toLowerCase(), phone: normPhone(body.phone), plan_interest: clean(body.plan, 30) || null,
      ip, user_agent: String((req.headers || {})['user-agent'] || '').slice(0, 200),
    };
    const bad = [];
    if (row.full_name.length < 2) bad.push('Poora naam likhiye');
    if (!row.business_name) bad.push('Business / firm ka naam likhiye');
    if (!EMAIL_RE.test(row.email)) bad.push('Email ID sahi nahi');
    if (!row.phone) bad.push('10 digit mobile number daaliye (6/7/8/9 se shuru)');
    if (bad.length) throw new HttpError(400, bad.join(' · '));

    // housekeeping + limits
    await sb.from('pk_signup_requests').delete().eq('status', 'otp_pending').lt('created_at', new Date(now - 2 * 864e5).toISOString());
    const hourAgo = new Date(now - 3600e3).toISOString();
    if (ip) {
      const { count } = await sb.from('pk_signup_requests').select('id', { count: 'exact', head: true }).eq('ip', ip).gte('created_at', hourAgo);
      if ((count || 0) >= 8) throw new HttpError(429, 'Bahut zyada koshish — 1 ghante baad try kariye');
    }
    const { data: same } = await sb.from('pk_signup_requests').select('id,status,created_at').eq('email', row.email).order('created_at', { ascending: false }).limit(10);
    if ((same || []).some((r) => r.status === 'new')) return { already: true, message: 'Is email se aapki request pehle hi mil chuki hai — Pree team jald hi aapse sampark karegi.' };
    if ((same || []).filter((r) => new Date(r.created_at) > new Date(hourAgo)).length >= 4) throw new HttpError(429, 'Is email se bahut koshish ho gayi — 1 ghante baad try kariye');

    const id = crypto.randomUUID(), code = newCode();
    const dbErr = (error) => new HttpError(500, /does not exist|schema cache/i.test(error.message) ? 'Sign-up setup baaki hai (database update) — Pree team se sampark kariye' : error.message);
    if (!mailerInfo().configured) {          // no Gmail yet → save the lead without email verification
      const { error } = await sb.from('pk_signup_requests').insert({ id, ...row, status: 'new', otp_sends: 0 });
      if (error) throw dbErr(error);
      return { submitted: true, verified: false, request_id: id };
    }
    const { error } = await sb.from('pk_signup_requests').insert({ id, ...row, status: 'otp_pending', code_hash: hashOf(id, code), otp_expires_at: new Date(now + OTP_SECONDS * 1000).toISOString(), otp_sends: 1 });
    if (error) throw dbErr(error);
    try { await mailCode(sb, row, code); }
    catch (e) {                               // email failed → keep the lead, marked "Email not verified"
      console.error('signup mail failed', e.message);
      await sb.from('pk_signup_requests').update({ status: 'new', code_hash: null, otp_expires_at: null }).eq('id', id);
      return { submitted: true, verified: false, mail_error: true, request_id: id };
    }
    return { request_id: id, expires_in: OTP_SECONDS, email: row.email };
  }

  // verify / resend need the request
  const { data: r, error } = await sb.from('pk_signup_requests').select('*').eq('id', String(body.request_id || '')).maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!r) throw Object.assign(new HttpError(404, 'Request nahi mili — dobara Sign Up kariye'), { code: 'NO_REQUEST' });
  if (r.status !== 'otp_pending') return { ok: true, already: true };

  if (body.action === 'verify') {
    if (r.otp_attempts >= MAX_TRIES) throw Object.assign(new HttpError(429, 'Bahut galat koshish — "Resend OTP" dabaiye'), { code: 'OTP_LOCKED' });
    if (now > new Date(r.otp_expires_at).getTime() + GRACE_MS) throw Object.assign(new HttpError(400, 'OTP expire ho gaya — "Resend OTP" dabaiye'), { code: 'OTP_EXPIRED' });
    if (!/^\d{6}$/.test(String(body.code || '').trim()) || hashOf(r.id, body.code) !== r.code_hash) {
      await sb.from('pk_signup_requests').update({ otp_attempts: r.otp_attempts + 1 }).eq('id', r.id);
      throw Object.assign(new HttpError(400, `OTP galat hai (${MAX_TRIES - r.otp_attempts - 1} koshish baaki)`), { code: 'OTP_WRONG' });
    }
    await sb.from('pk_signup_requests').update({ status: 'new', email_verified_at: new Date().toISOString(), code_hash: null }).eq('id', r.id);
    // tell the owner(s) at once
    try {
      const to = (await protectedEmails(sb)).map((x) => x.email);
      if (to.length) await sendMail({ to, subject: `🆕 New sign-up: ${r.business_name || r.full_name} (${r.plan_interest || 'plan ?'})`,
        text: `Naam: ${r.full_name}\nBusiness: ${r.business_name || '-'}\nEmail (verified): ${r.email}\nMobile: +91 ${r.phone}\nPlan: ${r.plan_interest || '-'}\n\nSuper Admin → New Sign-Up Requests mein approve kariye.`,
        html: mailHtml('New Sign-Up Request', 'Ek naye visitor ne email verify karke User ID maangi hai:', [['Naam', r.full_name], ['Business', r.business_name || '—'], ['Email (verified)', r.email], ['Mobile', `+91 ${r.phone}`], ['Plan', r.plan_interest || '—']]) });
    } catch (e) { /* alert is best effort */ }
    return { ok: true };
  }

  if (body.action === 'resend') {
    if (r.otp_sends >= MAX_SENDS) throw new HttpError(429, 'Bahut baar OTP bheja gaya — thodi der baad dobara Sign Up kariye');
    if (now < new Date(r.otp_expires_at).getTime() - 2000) throw new HttpError(400, 'Pehla OTP abhi valid hai — timer khatam hone dijiye');
    const code = newCode();
    await sb.from('pk_signup_requests').update({ code_hash: hashOf(r.id, code), otp_expires_at: new Date(now + OTP_SECONDS * 1000).toISOString(), otp_attempts: 0, otp_sends: r.otp_sends + 1 }).eq('id', r.id);
    try { await mailCode(sb, r, code); } catch (e) { throw new HttpError(502, `Email nahi gaya: ${e.message}`); }
    return { request_id: r.id, expires_in: OTP_SECONDS };
  }
  throw new HttpError(400, 'Unknown action');
});
