// Email sender for 2-step codes and security alerts (server only).
// Gmail (free, no domain needed):   GMAIL_USER = you@gmail.com   GMAIL_APP_PASSWORD = 16-letter App Password
// Any other SMTP (optional):        SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM
import nodemailer from 'nodemailer';

export function mailerInfo() {
  const gUser = (process.env.GMAIL_USER || '').trim();
  const gPass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  if (gUser && gPass) return { configured: true, kind: 'gmail', user: gUser, host: 'smtp.gmail.com', port: 465, secure: true, pass: gPass, from: process.env.MAIL_FROM || `Pree Bolta Sunta Khata <${gUser}>` };
  const host = (process.env.SMTP_HOST || '').trim(), user = (process.env.SMTP_USER || '').trim(), pass = process.env.SMTP_PASS || '';
  if (host && user && pass) {
    const port = Number(process.env.SMTP_PORT) || 465;
    return { configured: true, kind: 'smtp', user, host, port, secure: port === 465, pass, from: process.env.MAIL_FROM || user };
  }
  return { configured: false, kind: null, user: gUser || user || null };
}

let _t = null, _tk = '';
function transport() {
  const m = mailerInfo();
  if (!m.configured) { const e = new Error('Email is not set up — add GMAIL_USER and GMAIL_APP_PASSWORD in Vercel, then Redeploy'); e.code = 'NO_MAILER'; throw e; }
  const k = `${m.host}|${m.user}|${m.pass}`;
  if (!_t || _tk !== k) { _t = nodemailer.createTransport({ host: m.host, port: m.port, secure: m.secure, auth: { user: m.user, pass: m.pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000 }); _tk = k; }
  return { t: _t, m };
}

export async function sendMail({ to, subject, text, html }) {
  const list = (Array.isArray(to) ? to : [to]).map((x) => String(x || '').trim()).filter(Boolean);
  if (!list.length) throw new Error('No email address to send to');
  const { t, m } = transport();
  await t.sendMail({ from: m.from, to: list.join(', '), subject, text, html });
  return list.length;
}

export async function verifyMailer() {
  const m = mailerInfo();
  if (!m.configured) return { ok: false, missing: true };
  try { await transport().t.verify(); return { ok: true, user: m.user, kind: m.kind }; }
  catch (e) { return { ok: false, user: m.user, error: e.message }; }
}

/** Simple branded email layout. rows = [[label, value], …] */
export function mailHtml(title, intro, rows = [], code = '') {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden">
  <div style="background:#1d4ed8;color:#fff;padding:14px 18px;font-weight:bold;font-size:16px">Pree Bolta Sunta Khata — Security</div>
  <div style="padding:18px;color:#0f172a">
    <h2 style="margin:0 0 8px;font-size:18px">${esc(title)}</h2>
    <p style="margin:0 0 14px;color:#334155">${esc(intro)}</p>
    ${code ? `<div style="font-size:32px;letter-spacing:8px;font-weight:bold;text-align:center;background:#f1f5f9;border-radius:10px;padding:12px;margin:0 0 14px">${esc(code)}</div>` : ''}
    <table style="width:100%;border-collapse:collapse;font-size:14px">${rows.map(([k, v]) => `<tr><td style="padding:6px 8px;color:#64748b;border-bottom:1px solid #f1f5f9;width:38%">${esc(k)}</td><td style="padding:6px 8px;border-bottom:1px solid #f1f5f9"><b>${esc(v)}</b></td></tr>`).join('')}</table>
    <p style="margin:14px 0 0;font-size:12px;color:#64748b">Agar yeh aap nahi hain to code kisi ko na dein. Portal → Access mein jaakar us device ko turant remove / block kariye.</p>
  </div></div>`;
}
