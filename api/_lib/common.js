// Shared helpers for Vercel API functions (files in /api/_lib are not routes).
import { createClient } from '@supabase/supabase-js';

export const LOGIN_DOMAIN = (process.env.LOGIN_EMAIL_DOMAIN || 'login.preekhata.app').toLowerCase();

export class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}

let _sb = null;
/** Supabase client with the SERVICE ROLE key — bypasses RLS. Server only. */
export function serviceClient() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new HttpError(500, 'Server not configured: add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel → Settings → Environment Variables');
  if (!_sb) _sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return _sb;
}

/** Verifies the caller's Supabase access token and returns { user, profile }. */
export async function getCaller(req) {
  const sb = serviceClient();
  const h = req.headers.authorization || req.headers.Authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) throw new HttpError(401, 'Please log in again');
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) throw new HttpError(401, 'Session expired — please log in again');
  const { data: profile, error: pErr } = await sb.from('profiles').select('*').eq('user_id', data.user.id).maybeSingle();
  if (pErr) throw new HttpError(500, pErr.message);
  if (!profile) throw new HttpError(403, 'This login has no Pree Khata profile');
  return { user: data.user, profile };
}

export async function requireAdmin(req) {
  const c = await getCaller(req);
  if (c.profile.role !== 'admin') throw new HttpError(403, 'Only the Super Admin can do this');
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
  res.end(JSON.stringify(obj));
}

/** Wraps a handler: POST only, JSON errors. */
export function handler(fn) {
  return async (req, res) => {
    if (req.method === 'OPTIONS') return send(res, 204, {});
    if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
    try {
      const out = await fn(req, readBody(req));
      send(res, 200, out ?? { ok: true });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status >= 500) console.error(e);
      send(res, status, { error: e.message || 'Server error', details: e.details });
    }
  };
}
