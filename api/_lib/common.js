// Shared helpers for Vercel API functions (files in /api/_lib are not routes).
import { vaultPut } from './vault.js';
import { createClient } from '@supabase/supabase-js';

export const LOGIN_DOMAIN = (process.env.LOGIN_EMAIL_DOMAIN || 'login.preekhata.app').toLowerCase();

export const GRANTS_HINT = 'Database permission missing (new Supabase projects do not auto-grant tables). Open Supabase → SQL Editor, run supabase/fix-grants.sql once, then refresh — no redeploy needed';
export function dbErr(err) {
  const m = (err && err.message) || String(err || '');
  if ((err && err.code === '42501') || /permission denied for (table|schema|sequence|function)/i.test(m)) return Object.assign(new HttpError(500, `${GRANTS_HINT} (${m})`), { code: 'DB_GRANTS' });
  return null;
}
export class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}

/* ---------- Environment (Vercel → Settings → Environment Variables) ---------- */
const b64json = (part) => { try { return JSON.parse(Buffer.from(String(part).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); } catch { return null; } };
export const jwtPayload = (tok) => { const p = String(tok || '').split('.'); return p.length === 3 ? b64json(p[1]) : null; };
const hostOf = (u) => { try { return new URL(u).host.toLowerCase(); } catch { return ''; } };

/** Reads + classifies server env without exposing secrets. */
export function envInfo() {
  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '').trim();
  const host = hostOf(url);
  const ref = (host.match(/^([a-z0-9]+)\.supabase\.co$/) || [])[1] || null;
  let keyType = 'missing', keyRef = null;
  if (key) {
    if (key.startsWith('sb_secret_')) keyType = 'secret';
    else if (key.startsWith('sb_publishable_')) keyType = 'publishable';
    else { const pl = jwtPayload(key); keyType = pl ? (pl.role === 'service_role' ? 'service_role' : pl.role === 'anon' ? 'anon' : `jwt:${pl.role || '?'}`) : 'unknown'; keyRef = pl && pl.ref ? pl.ref : null; }
  }
  return { url, key, host, ref, urlOk: /^https:\/\/[^/]+$/.test(url) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url), refLooksStandard: !!(ref && /^[a-z]{20}$/.test(ref)), keyType, keyRef };
}

function assertEnv() {
  const e = envInfo();
  if (!e.url || !e.key) throw Object.assign(new HttpError(500, 'Server not configured: add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel → Settings → Environment Variables, then Redeploy'), { code: 'ENV_MISSING' });
  if (!e.urlOk) throw Object.assign(new HttpError(500, `SUPABASE_URL looks wrong ("${e.url}"). It must be like https://abcdefghijklmnopqrst.supabase.co (no /rest/v1, no trailing slash)`), { code: 'ENV_URL' });
  if (e.keyType === 'publishable' || e.keyType === 'anon') throw Object.assign(new HttpError(500, 'SUPABASE_SERVICE_ROLE_KEY contains the PUBLIC (publishable/anon) key. Paste the SECRET key (sb_secret_… or service_role) from Supabase → Project Settings → API Keys, then Redeploy'), { code: 'ENV_KEY_PUBLIC' });
  if (e.keyRef && e.ref && e.keyRef !== e.ref) throw Object.assign(new HttpError(500, `SUPABASE_SERVICE_ROLE_KEY belongs to project "${e.keyRef}" but SUPABASE_URL is project "${e.ref}". Use both from the same project, then Redeploy`), { code: 'ENV_KEY_PROJECT' });
  return e;
}

let _sb = null, _sbKey = '';
/** Supabase client with the SERVICE ROLE / SECRET key — bypasses RLS. Server only. */
export function serviceClient() {
  const e = assertEnv();
  if (!_sb || _sbKey !== e.url + e.key) { _sb = createClient(e.url, e.key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }); _sbKey = e.url + e.key; }
  return _sb;
}

/**
 * Verifies the caller's Supabase access token and returns { user, profile }.
 * Calls Supabase Auth directly: apikey = server key, Authorization = the USER's token.
 * (Works with legacy service_role keys and new sb_secret_ keys.) Every failure has its own message.
 */
export async function getCaller(req) {
  const e = assertEnv();
  const h = req.headers.authorization || req.headers.Authorization || '';
  const token = /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, '').trim() : '';
  if (!token || token === 'undefined' || token === 'null') throw Object.assign(new HttpError(401, 'Not logged in — please log in again'), { code: 'NO_TOKEN' });
  const claims = jwtPayload(token);
  if (!claims) throw Object.assign(new HttpError(401, 'Login token is not valid — please log in again'), { code: 'BAD_TOKEN' });
  const tokHost = hostOf(claims.iss || '');
  const localDb = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(e.host);   // VPS: server reaches Supabase on 127.0.0.1, tokens name the public site
  if (tokHost && e.host && !localDb && tokHost !== e.host && !(claims.ref && e.ref && claims.ref === e.ref)) {
    throw Object.assign(new HttpError(401, `Project mismatch: you are logged in to ${tokHost}, but Vercel SUPABASE_URL is ${e.host}. Set SUPABASE_URL=https://${tokHost} (same as config.js) and Redeploy`), { code: 'PROJECT_MISMATCH' });
  }
  if (claims.exp && claims.exp * 1000 < Date.now() - 5000) throw Object.assign(new HttpError(401, 'Session expired — please log in again'), { code: 'TOKEN_EXPIRED' });

  // Speed: the profile + device-session rows are read IN PARALLEL with the token check (one round trip
  // instead of three). They are only used after Supabase Auth confirms the token belongs to that user.
  const sessionId = claims.session_id || null;
  const once = (q) => { const p = Promise.resolve(q); p.catch(() => {}); return p; };   // start the query exactly once
  const pre = claims.sub ? {
    profile: once(serviceClient().from('profiles').select('*').eq('user_id', claims.sub).maybeSingle()),
    session: sessionId ? once(serviceClient().from('pk_sessions').select('*').eq('id', sessionId).maybeSingle()) : null,
  } : null;

  let r, body = {};
  try {
    r = await fetch(`${e.url}/auth/v1/user`, { headers: { apikey: e.key, Authorization: `Bearer ${token}` } });
    body = await r.json().catch(() => ({}));
  } catch (err) {
    throw Object.assign(new HttpError(502, `Cannot reach Supabase at ${e.host} — check SUPABASE_URL in Vercel`), { code: 'SUPABASE_UNREACHABLE' });
  }
  const msg = String(body.msg || body.message || body.error_description || body.error || '');
  if (!r.ok) {
    if (/api key|apikey|no api key|invalid.*key/i.test(msg)) throw Object.assign(new HttpError(500, `Supabase rejected the server key: "${msg}". Fix SUPABASE_SERVICE_ROLE_KEY in Vercel (secret key of this project) and Redeploy`), { code: 'BAD_SERVICE_KEY' });
    throw Object.assign(new HttpError(401, `Session not accepted by Supabase (${msg || 'HTTP ' + r.status}) — please log in again`), { code: 'INVALID_TOKEN' });
  }
  const user = body && body.id ? body : body.user;
  if (!user || !user.id) throw Object.assign(new HttpError(401, 'Session not accepted — please log in again'), { code: 'INVALID_TOKEN' });

  const same = pre && claims.sub === user.id;
  const { data: profile, error: pErr } = await (same ? pre.profile : serviceClient().from('profiles').select('*').eq('user_id', user.id).maybeSingle());
  if (pErr) {
    const g = dbErr(pErr); if (g) throw g;
    if (/api key|jwt|apikey/i.test(pErr.message)) throw Object.assign(new HttpError(500, `Supabase rejected the server key for database access: "${pErr.message}". Fix SUPABASE_SERVICE_ROLE_KEY and Redeploy`), { code: 'BAD_SERVICE_KEY' });
    throw new HttpError(500, pErr.message);
  }
  if (!profile) throw Object.assign(new HttpError(403, 'This login has no Pree Khata profile (run supabase/fix-admin.sql for admins)'), { code: 'NO_PROFILE' });

  // v6: device sessions — a removed (kicked / blocked / expired) device is refused immediately.
  let session = null, sessionsReady = true;
  if (sessionId) {
    const { data: srow, error: sErr } = await (same && pre.session ? pre.session : serviceClient().from('pk_sessions').select('*').eq('id', sessionId).maybeSingle());
    if (sErr) { if (/does not exist|relation|schema cache/i.test(sErr.message)) sessionsReady = false; else throw new HttpError(500, sErr.message); }
    else session = srow;
    if (session && session.user_id !== user.id) session = null;
    if (session && (session.revoked_at || session.ended_at)) {
      throw Object.assign(new HttpError(401, session.revoke_reason === 'idle' ? 'Session expire ho gaya — dobara login kariye' : 'Is device se logout kar diya gaya hai — dobara login kariye'), { code: 'SESSION_REVOKED' });
    }
  }
  return { user, profile, sessionId, session, sessionsReady, ip: clientIp(req) };
}

export function clientIp(req) {
  const h = req.headers || {};
  return String(h['x-real-ip'] || String(h['x-forwarded-for'] || '').split(',')[0] || '').trim().slice(0, 64) || null;
}
/** "Kunika's Dell Laptop (Windows · Edge)" */
export const deviceText = (s) => (s ? `${s.device_label || 'Unnamed device'} (${[s.os, s.browser, s.model].filter(Boolean).join(' · ') || 'unknown'})` : 'unknown device');

export async function requireAdmin(req) {
  const c = await getCaller(req);
  if (c.profile.role !== 'admin') throw new HttpError(403, 'Only the Super Admin can do this');
  // v6: Super Admin needs a registered login that passed 2-step verification
  if (c.sessionsReady && c.sessionId && (!c.session || !c.session.mfa_ok)) {
    throw Object.assign(new HttpError(403, '2-step verification pending — dobara login karke email code daaliye'), { code: 'MFA_REQUIRED' });
  }
  return c;
}

export function loginToEmail(loginId) {
  const v = String(loginId || '').trim().toLowerCase();
  return v.includes('@') ? v : `${v}@${LOGIN_DOMAIN}`;
}

export function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body) { try { return JSON.parse(req.body); } catch { throw new HttpError(400, 'Invalid JSON body'); } }
  return {};
}

export function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(obj));
}

/* v15: plan days over → the shop is paused until the Super Admin gives more days */
export const planPaused = (c) => !!(c && c.plan_until && new Date(c.plan_until).getTime() <= Date.now());
export const planPausedError = () => Object.assign(new HttpError(403, 'Plan ke din khatam — service ruki hui hai. Pree Khata team se renew karaiye.'), { code: 'PLAN_EXPIRED' });

/* ---------------- v9 security: origin check · request limits · server error log ---------------- */
const extraOrigins = () => String(process.env.PK_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean);
/** Browsers always send Origin on POST. A different site calling our API is refused (CSRF / abuse guard). */
export function originOk(req) {
  const h = req.headers || {};
  const o = String(h.origin || '').trim().toLowerCase().replace(/\/+$/, '');
  if (!o) return true;                               // server-to-server / curl (still needs a valid login token)
  if (o === 'null') return false;                     // sandboxed frame / file:// page
  const host = String(h['x-forwarded-host'] || h.host || '').split(',')[0].trim().toLowerCase();
  let oh = ''; try { oh = new URL(o).host; } catch { return false; }
  return (!!host && oh === host) || extraOrigins().includes(o);
}
const HITS = new Map();
/** Fast per-server-instance limiter (no database round trip). → true = allowed */
export function memLimit(key, limit, windowMs) {
  const now = Date.now();
  let b = HITS.get(key);
  if (!b || now - b.t > windowMs) { b = { t: now, n: 0 }; HITS.set(key, b); }
  b.n++;
  if (HITS.size > 5000) for (const [k, v] of HITS) if (now - v.t > windowMs) HITS.delete(k);
  return b.n <= limit;
}
/** Shared limiter in the database (all server instances). Missing v9 SQL → allowed (never blocks the app). */
export async function rateLimit(key, limit, windowSec, message = 'Bahut zyada requests — thodi der baad try kariye') {
  try {
    const { data, error } = await serviceClient().rpc('pk_rate_hit', { p_key: String(key).slice(0, 200), p_limit: limit, p_window: windowSec });
    if (!error && data === false) throw Object.assign(new HttpError(429, message), { code: 'RATE_LIMIT' });
  } catch (e) { if (e && e.code === 'RATE_LIMIT') throw e; }
}
/** Removes login tokens / keys from any text before it is stored. */
export const redact = (s, max = 600) => String(s == null ? '' : s)
  .replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, '[token]').replace(/sb_(secret|publishable)_[\w-]+/g, '[key]').replace(/AIza[\w-]{20,}/g, '[key]')
  .replace(/("?password"?\s*[:=]\s*)"[^"]*"/gi, '$1"[hidden]"').slice(0, max);
/** Server errors (HTTP 5xx) are written to the Doctor's error log. Never throws, max ~1.5 s. */
export async function logServerError(req, err, status) {
  try {
    const route = String(req.url || '').split('?')[0].slice(0, 80);
    const p = serviceClient().rpc('pk_error_add', { p_source: 'server', p_message: redact(`${status} ${err && err.message}`, 300), p_detail: redact(err && err.stack, 1200),
      p_page: route, p_client: null, p_user: null, p_login: null, p_role: null, p_ua: null, p_build: null, p_ip: clientIp(req) });
    await Promise.race([p, new Promise((r) => setTimeout(r, 1500))]);
  } catch (e) { /* logging never breaks the reply */ }
}

/** Wraps a handler: POST only, same-site only, request limit, JSON errors. */
export function handler(fn) {
  return async (req, res) => {
    if (req.method === 'OPTIONS') return send(res, 204, {});
    if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
    if (!originOk(req)) return send(res, 403, { error: 'Request blocked: dusri website se API call allowed nahi hai', code: 'BAD_ORIGIN' });
    const route = String(req.url || '').split('?')[0];
    if (!memLimit(`${clientIp(req) || '-'}|${route}`, 240, 60e3)) return send(res, 429, { error: 'Bahut zyada requests — 1 minute baad try kariye', code: 'RATE_LIMIT' });
    try {
      const out = await fn(req, readBody(req));
      send(res, 200, out ?? { ok: true });
    } catch (e0) {
      const e = (e0 && e0.code !== 'DB_GRANTS' && dbErr(e0)) || e0;
      const status = e instanceof HttpError ? e.status : 500;
      if (status >= 500 && status !== 501) { console.error(e); if (!['ENV_MISSING', 'ENV_URL', 'ENV_KEY_PUBLIC', 'ENV_KEY_PROJECT'].includes(e.code)) await logServerError(req, e, status); }
      send(res, status, { error: e.message || 'Server error', code: e.code, details: e.details });
    }
  };
}

export const LOGIN_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** User ID for client/staff (no @). */
export function checkLoginId(id) {
  const v = String(id || '').trim().toLowerCase();
  if (!LOGIN_RE.test(v)) throw new HttpError(400, 'User ID: 3–32 characters, letters/numbers/._- only (e.g. sharma.hardware)');
  return v;
}
/** Admin ID: a real email OR a username. */
export function checkAdminId(id) {
  const v = String(id || '').trim().toLowerCase();
  if (v.includes('@')) { if (!EMAIL_RE.test(v)) throw new HttpError(400, 'Admin email is not valid'); return v; }
  return checkLoginId(v);
}
export function checkPassword(p) {
  if (typeof p !== 'string' || p.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
  return p;
}
export const cleanName = (s) => String(s || '').replace(/[<>]/g, '').trim().slice(0, 40) || null;

/** Lists auth users once → { id: disabled? } */
export async function bannedMap(sb) {
  const out = {};
  for (let page = 1; page < 50; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new HttpError(500, error.message);
    for (const u of data.users) out[u.id] = !!(u.banned_until && new Date(u.banned_until) > new Date());
    if (data.users.length < 1000) break;
  }
  return out;
}

export async function loginTaken(sb, loginId, exceptUserId) {
  const { data } = await sb.from('profiles').select('user_id').eq('login_id', loginId).maybeSingle();
  return !!(data && data.user_id !== exceptUserId);
}

/** Creates an auth user + profile; rolls back the auth user if the profile insert fails. */
export async function createLogin(sb, { loginId, password, role, clientId = null, displayName = null, meta = {}, by = null }) {
  if (await loginTaken(sb, loginId)) throw new HttpError(409, 'This User ID is already used — choose another');
  const { data, error } = await sb.auth.admin.createUser({ email: loginToEmail(loginId), password, email_confirm: true, user_metadata: { login_id: loginId, role, ...meta } });
  if (error) throw new HttpError(400, error.message);
  const { error: pErr } = await sb.from('profiles').insert({ user_id: data.user.id, role, client_id: clientId, login_id: loginId, display_name: displayName });
  if (pErr) { await sb.auth.admin.deleteUser(data.user.id); throw new HttpError(500, pErr.message); }
  await vaultPut(sb, { userId: data.user.id, password, role, clientId, loginId, by });   // v19: Password Manager copy (owner / staff only)
  return data.user.id;
}

export async function renameLogin(sb, userId, loginId) {
  if (await loginTaken(sb, loginId, userId)) throw new HttpError(409, 'This User ID is already used — choose another');
  const { error } = await sb.auth.admin.updateUserById(userId, { email: loginToEmail(loginId), email_confirm: true, user_metadata: { login_id: loginId } });
  if (error) throw new HttpError(400, error.message);
  const { error: pErr } = await sb.from('profiles').update({ login_id: loginId }).eq('user_id', userId);
  if (pErr) throw new HttpError(500, pErr.message);
}

export const displayOf = (p) => `${(p.display_name || '').trim() || p.login_id} (${p.role === 'client' ? 'owner' : p.role})`;
