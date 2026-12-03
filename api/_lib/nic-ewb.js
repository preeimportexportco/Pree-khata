// NIC E-Way Bill API client (v1.03 style) — works with GSPs that pass the NIC
// encrypted format through (e.g. ClearTax EWB-GSP, Vayana, Adaequare, TaxPro…).
//
//   Auth:  RSA(NIC/GSP public key) → { authtoken, sek };  sek = AES-256-ECB-decrypt(appKey)
//   Calls: { action, data: AES-256-ECB(sek, JSON) }  → response data decrypted with sek
//
// Settings come from Vercel env OR the Super Admin "E-Way Bill API Config" panel (see loadEwbConfig).
// Legacy ENV names below still work:
//   EWB_MODE          simulator (default) | live
//   EWB_ENV           sandbox | production   (label saved on bills; default sandbox)
//   EWB_BASE_URL      e.g. https://api-sandbox.clear.in/ewb-gsp/v1.03   (from your GSP)
//   EWB_AUTH_PATH     default /auth      (some GSPs: /authenticate)
//   EWB_API_PATH      default /ewayapi
//   EWB_AUTH_STYLE    v103 (whole payload RSA-encrypted as {"Data":…}) | legacy (password & app_key RSA-encrypted)
//   EWB_PUBLIC_KEY    PEM public key from your GSP / NIC (use \n for new lines)
//   EWB_GSP_HEADERS   JSON of extra headers your GSP needs, e.g. {"X-CT-Auth-Token":"…"}
import crypto from 'node:crypto';
import { HttpError } from './common.js';

/* ---------------- Config: Vercel env  >  Admin panel (ewb_config table)  >  defaults ----------------
   EWB_MODE           simulator | sandbox | live        (legacy: "live" + EWB_ENV=sandbox → sandbox)
   EWB_PROVIDER_URL   GSP / NIC base URL                 (legacy alias: EWB_BASE_URL)
   EWB_CLIENT_ID      GSP / NIC client-id   → sent as "client-id" header
   EWB_CLIENT_SECRET  GSP / NIC client-secret → sent as "client-secret" header
   EWB_AUTH_PATH      default /auth      EWB_API_PATH  default /ewayapi
   EWB_AUTH_STYLE     v103 | legacy      EWB_PUBLIC_KEY  PEM (\n for new lines)
   EWB_GSP_HEADERS    JSON of extra headers, e.g. {"X-CT-Auth-Token":"…"}                                   */
export const EWB_FIELDS = [
  { key: 'mode', env: ['EWB_MODE'], def: 'simulator' },
  { key: 'provider_url', env: ['EWB_PROVIDER_URL', 'EWB_BASE_URL'], def: '' },
  { key: 'client_id', env: ['EWB_CLIENT_ID'], def: '', secret: false },
  { key: 'client_secret', env: ['EWB_CLIENT_SECRET'], def: '', secret: true },
  { key: 'auth_path', env: ['EWB_AUTH_PATH'], def: '/auth' },
  { key: 'api_path', env: ['EWB_API_PATH'], def: '/ewayapi' },
  { key: 'auth_style', env: ['EWB_AUTH_STYLE'], def: 'v103' },
  { key: 'public_key', env: ['EWB_PUBLIC_KEY'], def: '', secret: true },
  { key: 'gsp_headers', env: ['EWB_GSP_HEADERS'], def: '{}', secret: true },
];
const envVal = (f) => { for (const n of f.env) if (process.env[n] !== undefined && process.env[n] !== '') return process.env[n]; return undefined; };

/** Raw settings + where each value came from (for the admin panel). */
export async function readEwbSettings(sb) {
  let db = {};
  if (sb) { try { const { data } = await sb.from('ewb_config').select('settings').eq('id', 1).maybeSingle(); db = (data && data.settings) || {}; } catch { db = {}; } }
  const out = {};
  for (const f of EWB_FIELDS) {
    const e = envVal(f);
    out[f.key] = e !== undefined ? { value: e, source: 'env' } : db[f.key] !== undefined && db[f.key] !== '' ? { value: db[f.key], source: 'panel' } : { value: f.def, source: 'default' };
  }
  return out;
}

/** Effective config used by the API calls. */
export async function loadEwbConfig(sb) {
  const r = await readEwbSettings(sb);
  const v = (k) => String(r[k].value ?? '');
  let mode = v('mode').toLowerCase().trim();
  const legacyEnv = (process.env.EWB_ENV || '').toLowerCase();
  if (mode === 'live' && legacyEnv === 'sandbox') mode = 'sandbox';
  if (!['simulator', 'sandbox', 'live'].includes(mode)) mode = 'simulator';
  let extra = {};
  try { extra = JSON.parse(v('gsp_headers') || '{}') || {}; } catch { extra = {}; }
  if (v('client_id')) extra['client-id'] = v('client_id');
  if (v('client_secret')) extra['client-secret'] = v('client_secret');
  return {
    mode: mode === 'simulator' ? 'simulator' : 'live',      // 'live' = really call the provider
    env: mode === 'live' ? 'production' : 'sandbox',         // label saved on bills
    rawMode: mode,
    base: v('provider_url').replace(/\/+$/, ''),
    authPath: v('auth_path') || '/auth',
    apiPath: v('api_path') || '/ewayapi',
    authStyle: (v('auth_style') || 'v103').toLowerCase(),
    publicKey: v('public_key').replace(/\\n/g, '\n').trim(),
    extraHeaders: extra,
  };
}

/* ---------------- crypto ---------------- */
export const rsaEncrypt = (pem, buf) => crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(buf)).toString('base64');
export const aesEncrypt = (key, buf) => { const c = crypto.createCipheriv('aes-256-ecb', key, null); return Buffer.concat([c.update(Buffer.from(buf)), c.final()]).toString('base64'); };
export const aesDecrypt = (key, b64) => { const d = crypto.createDecipheriv('aes-256-ecb', key, null); return Buffer.concat([d.update(Buffer.from(b64, 'base64')), d.final()]); };
const randomAppKey = () => { const cs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; const b = crypto.randomBytes(32); let s = ''; for (const x of b) s += cs[x % cs.length]; return s; };

/* ---------------- NIC error codes (common ones) ---------------- */
const NIC_ERR = {
  100: 'Invalid JSON', 101: 'Invalid E-Way API username', 102: 'Invalid E-Way API password', 105: 'Invalid token', 106: 'Token expired',
  108: 'Invalid login credentials', 109: 'Decryption of data failed', 110: 'Invalid client-ID / GSP not registered for this GSTIN',
  201: 'Invalid supply type', 203: 'Invalid document type', 204: 'Invalid document number', 206: 'Invalid document date',
  207: 'Invalid supplier GSTIN', 211: 'Invalid recipient GSTIN', 238: 'Invalid auth token', 240: 'Could not generate e-way bill — check data',
  301: 'Invalid e-way bill number', 302: 'Invalid vehicle reason', 312: 'This e-way bill is cancelled / not active',
  315: 'Validity period lapsed — cannot cancel', 338: 'Cannot update Part-B for this e-way bill',
  604: 'E-way bill already generated for this document', 702: 'Distance between pincodes does not match (use 0 for auto)',
};
function nicError(raw) {
  let codes = '';
  try { const j = JSON.parse(Buffer.from(String(raw || ''), 'base64').toString('utf8')); codes = j.errorCodes || j.errorCode || ''; }
  catch { codes = String(raw || ''); }
  const list = String(codes).split(/[,\s]+/).filter(Boolean);
  const msg = list.map((c) => `${c}: ${NIC_ERR[c] || 'see NIC error list'}`).join(' · ') || 'E-Way Bill system returned an error';
  const e = new HttpError(422, msg, { nicCodes: list });
  e.nicCodes = list;
  return e;
}

/* ---------------- HTTP ---------------- */
async function post(url, headers, body) {
  let r;
  try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers }, body: JSON.stringify(body) }); }
  catch (e) { throw new HttpError(502, `Cannot reach E-Way Bill API: ${e.message}`); }
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { throw new HttpError(502, `E-Way Bill API returned non-JSON (HTTP ${r.status})`); }
  if (!r.ok && !('status' in json)) throw new HttpError(502, `E-Way Bill API HTTP ${r.status}: ${json.message || json.error || text.slice(0, 200)}`);
  return json;
}

/* ---------------- Auth (token cached in client_ewb_credentials for ~6 h) ---------------- */
async function authenticate(sb, cred, cfg, force = false) {
  if (!force && cred.auth_token && cred.sek && cred.token_expires && new Date(cred.token_expires) > new Date(Date.now() + 5 * 60e3)) {
    return { token: cred.auth_token, sek: Buffer.from(cred.sek, 'base64') };
  }
  if (!cfg.base || !cfg.publicKey) throw new HttpError(500, 'E-Way API needs a Provider URL and Public Key (Super Admin → E-Way Bill API Config, or Vercel env)');
  const appKey = randomAppKey();
  const keyBytes = Buffer.from(appKey, 'ascii');
  const body = cfg.authStyle === 'legacy'
    ? { action: 'ACCESSTOKEN', username: cred.ewb_username, password: rsaEncrypt(cfg.publicKey, cred.ewb_password), app_key: rsaEncrypt(cfg.publicKey, keyBytes) }
    : { Data: rsaEncrypt(cfg.publicKey, Buffer.from(JSON.stringify({ action: 'ACCESSTOKEN', username: cred.ewb_username, password: cred.ewb_password, app_key: keyBytes.toString('base64') })).toString('base64')) };
  const r = await post(cfg.base + cfg.authPath, { gstin: cred.ewb_gstin, ...cfg.extraHeaders }, body);
  if (String(r.status) !== '1') throw nicError(r.error);
  const sek = aesDecrypt(keyBytes, r.sek);
  await sb.from('client_ewb_credentials').update({ auth_token: r.authtoken, sek: sek.toString('base64'), token_expires: new Date(Date.now() + 5.5 * 3600e3).toISOString() }).eq('client_id', cred.client_id);
  return { token: r.authtoken, sek };
}

/** Calls an encrypted NIC action (GENEWAYBILL, VEHEWB, CANEWB…). Retries once on expired token. */
export async function nicCall(sb, cred, action, payload, cfg) {
  cfg = cfg || await loadEwbConfig(sb);
  for (let attempt = 0; attempt < 2; attempt++) {
    const { token, sek } = await authenticate(sb, cred, cfg, attempt > 0);
    const r = await post(cfg.base + cfg.apiPath, { gstin: cred.ewb_gstin, username: cred.ewb_username, authtoken: token, ...cfg.extraHeaders }, { action, data: aesEncrypt(sek, JSON.stringify(payload)) });
    if (String(r.status) === '1') return JSON.parse(aesDecrypt(sek, r.data).toString('utf8'));
    const err = nicError(r.error);
    if (attempt === 0 && err.nicCodes.some((c) => ['105', '106', '238'].includes(c))) continue;
    throw err;
  }
  throw new HttpError(502, 'E-Way Bill API authentication failed');
}

/* ---------------- Simulator (no government call — for testing the flow) ---------------- */
const pad = (n) => String(n).padStart(2, '0');
export function nicDateTime(d) {
  const h = d.getHours(), h12 = h % 12 || 12;
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(h12)}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ${h < 12 ? 'AM' : 'PM'}`;
}
export function validityDays(km) { return Math.max(1, Math.ceil((Number(km) || 0) / 200)); }
export function simulate(action, payload) {
  const now = new Date();
  const until = new Date(now); until.setDate(until.getDate() + validityDays(payload.transDistance || payload.distance || 100)); until.setHours(23, 59, 59, 0);
  if (action === 'GENEWAYBILL') {
    let no = String(1 + crypto.randomInt(9)); for (let i = 0; i < 11; i++) no += crypto.randomInt(10);
    return { ewayBillNo: Number(no), ewayBillDate: nicDateTime(now), validUpto: nicDateTime(until), alert: 'SIMULATOR — not sent to NIC' };
  }
  if (action === 'VEHEWB') return { vehUpdDate: nicDateTime(now), validUpto: nicDateTime(until) };
  if (action === 'CANEWB') return { ewayBillNo: payload.ewbNo, cancelDate: nicDateTime(now) };
  if (action === 'UPDATETRANSPORTER') return { ewayBillNo: payload.ewbNo, transporterId: payload.transporterId, transUpdateDate: nicDateTime(now) };
  throw new HttpError(400, 'Unknown simulator action');
}

/** Only checks that login to the provider works for this client (used by "Test connection"). */
export async function testAuth(sb, cred, cfg) {
  cfg = cfg || await loadEwbConfig(sb);
  if (cfg.mode === 'simulator') return { ok: true, mode: 'simulator', detail: 'Simulator mode — no provider call made' };
  await authenticate(sb, cred, cfg, true);
  return { ok: true, mode: cfg.rawMode, detail: 'Provider login successful (token received)' };
}
