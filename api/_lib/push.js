/* =====================================================================
   Pree Khata — api/_lib/push.js (v37) · phone notifications (Web Push)
   • The signing keys (VAPID) are made by the server itself the first time and kept in pk_push_conf,
     private key locked with the vault key — nothing to set up in Vercel.
   • sendPush() → every saved phone / computer of the chosen people; dead ones are removed.
   • A one-time key (dedupe) makes sure "wallet low today" / "plan ends in 3 days" / one staff bill
     is never sent twice, even if two servers run at once.
   • Automatic: new version (max once a day), plan ending (daily check), wallet low (once a day),
     staff bill (to the shop owner). Each can be switched off in Super Admin → Notifications.
   ===================================================================== */
import webpush from 'web-push';
import { seal, open } from './vault.js';

const SUBJECT = 'https://khata.preetech.in';
const DAY = 864e5;
export const istDay = (t = Date.now()) => new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10);
const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
export const NO_SQL = 'Notifications ke liye supabase/v22-upgrade.sql chalaiye';

let confCache = null, confAt = 0, keyCache = null;
export const resetPushCache = () => { confCache = null; confAt = 0; keyCache = null; };

/** pk_push_conf row (cached 60 s) · null = v22 SQL not run yet */
export async function pushConf(sb, fresh = false) {
  if (!fresh && confCache && Date.now() - confAt < 60e3) return confCache;
  const { data, error } = await sb.from('pk_push_conf').select('*').eq('id', 1).maybeSingle();
  if (error) return null;
  let c = data;
  if (!c) { await sb.from('pk_push_conf').insert({ id: 1 }); c = { id: 1, auto_update: true, auto_wallet: true, auto_plan: true, auto_staff_bill: true }; }
  confCache = c; confAt = Date.now();
  return c;
}

/** the server's own signing keys — made once, then kept */
export async function vapidKeys(sb) {
  if (keyCache) return keyCache;
  let c = await pushConf(sb, true);
  if (!c) throw Object.assign(new Error(NO_SQL), { code: 'NO_PUSH_SQL' });
  if (!c.public_key || !c.private_sealed) {
    const k = webpush.generateVAPIDKeys();
    await sb.from('pk_push_conf').update({ public_key: k.publicKey, private_sealed: seal(k.privateKey), updated_at: new Date().toISOString() }).eq('id', 1).is('public_key', null);
    c = await pushConf(sb, true);       // two servers at once → both use whichever was saved first
  }
  keyCache = { publicKey: c.public_key, privateKey: open(c.private_sealed) };
  return keyCache;
}

/** save / refresh one phone's subscription */
export async function saveSub(sb, caller, sub, device) {
  const ep = String((sub && sub.endpoint) || '');
  const keys = (sub && sub.keys) || {};
  if (!/^https:\/\/[^\s]{10,900}$/.test(ep) || !keys.p256dh || !keys.auth || String(keys.p256dh).length > 200 || String(keys.auth).length > 100) {
    throw Object.assign(new Error('Notification subscription sahi nahi hai'), { status: 400 });
  }
  const p = caller.profile;
  const row = { user_id: caller.user.id, client_id: p.client_id === null || p.client_id === undefined ? null : String(p.client_id), role: p.role,
    user_name: clip(`${(p.display_name || '').trim() || p.login_id}${p.role === 'staff' ? ' (staff)' : p.role === 'client' ? ' (owner)' : ' (admin)'}`, 60),
    endpoint: ep, p256dh: String(keys.p256dh), auth: String(keys.auth), device: clip(device, 80) || null, fails: 0, last_ok: new Date().toISOString() };
  const { data: had } = await sb.from('pk_push_subs').update(row).eq('endpoint', ep).select('id');
  if (had && had.length) return had[0].id;
  const { data, error } = await sb.from('pk_push_subs').insert(row).select('id').maybeSingle();
  if (error) throw Object.assign(new Error(/relation|does not exist|schema cache/i.test(error.message) ? NO_SQL : error.message), { status: /relation|does not exist|schema cache/i.test(error.message) ? 501 : 500 });
  return data && data.id;
}

/**
 * Send one notification.
 * to: { all: true } | { clientIds: [...], roles?: ['client','staff'] } | { userIds: [...] }
 * → { sent, failed, devices, skipped? }
 */
export async function sendPush(sb, { to, title, body, url = '/', tag = null, kind = 'custom', clientId = null, dedupe = null, by = null }) {
  const msg = { title: clip(title, 80) || 'Pree Bolta Sunta Khata', body: clip(body, 240), url: String(url || '/').startsWith('/') ? String(url || '/') : '/', tag: tag || kind, kind };
  let logId = null;
  if (dedupe) {
    const { data, error } = await sb.from('pk_push_log').insert({ kind, client_id: clientId === null ? null : String(clientId), title: msg.title, body: msg.body, url: msg.url, dedupe_key: dedupe, by_name: by }).select('id').maybeSingle();
    if (error) return { sent: 0, failed: 0, devices: 0, skipped: true };     // already sent (unique key) or SQL not run
    logId = data && data.id;
  }
  let q = sb.from('pk_push_subs').select('id,endpoint,p256dh,auth,client_id,role,user_id');
  if (to && to.userIds) q = q.in('user_id', to.userIds.map(String));
  else if (to && to.clientIds) { q = q.in('client_id', to.clientIds.map(String)); if (to.roles) q = q.in('role', to.roles); }
  else if (!(to && to.all)) throw new Error('sendPush: no receivers');
  const { data: subs, error: sErr } = await q.limit(5000);
  if (sErr) throw Object.assign(new Error(/relation|does not exist|schema cache/i.test(sErr.message) ? NO_SQL : sErr.message), { status: 501 });
  let sent = 0, failed = 0;
  const ok = [], gone = [];
  if (subs && subs.length) {
    const k = await vapidKeys(sb);
    const payload = JSON.stringify(msg);
    const opts = { TTL: 2 * 86400, urgency: kind === 'staff_bill' ? 'high' : 'normal', timeout: 8000, vapidDetails: { subject: SUBJECT, publicKey: k.publicKey, privateKey: k.privateKey } };
    const list = subs.slice();
    const worker = async () => {
      for (let s = list.shift(); s; s = list.shift()) {
        try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, opts); sent++; ok.push(s.id); }
        catch (e) { failed++; if (e && (e.statusCode === 404 || e.statusCode === 410 || e.statusCode === 403)) gone.push(s.id); }
      }
    };
    await Promise.all(Array.from({ length: Math.min(10, list.length) }, worker));
    if (gone.length) await sb.from('pk_push_subs').delete().in('id', gone);
    if (ok.length) await sb.from('pk_push_subs').update({ last_ok: new Date().toISOString() }).in('id', ok);
  }
  const counts = { sent, failed };
  if (logId) await sb.from('pk_push_log').update(counts).eq('id', logId);
  else await sb.from('pk_push_log').insert({ kind, client_id: clientId === null ? null : String(clientId), title: msg.title, body: msg.body, url: msg.url, by_name: by, ...counts });
  return { sent, failed, devices: subs ? subs.length : 0, removed: gone.length };
}

/* ---------------- automatic notifications ---------------- */
const rs = (n) => `₹${(Math.round(Number(n) * 100) / 100).toLocaleString('en-IN')}`;

/** wallet low → owner + staff, once a day per shop */
export async function walletLow(sb, client, balance, threshold) {
  try {
    if (!client || balance === null || balance === undefined || !Number.isFinite(Number(balance)) || Number(balance) >= threshold) return null;
    const c = await pushConf(sb);
    if (!c || c.auto_wallet === false) return null;
    return await sendPush(sb, { to: { clientIds: [client.id] }, kind: 'wallet', clientId: client.id, dedupe: `wallet:${client.id}:${istDay()}`, url: '/#wallet',
      title: '💰 AI wallet balance kam hai', body: `${client.business_name || 'Aapki shop'}: sirf ${rs(balance)} bacha hai. Recharge karaiye — warna bolkar / AI se bill band ho jayega.` });
  } catch (e) { return null; }
}

/** a staff member made a bill → the shop owner(s) */
export async function staffBill(sb, caller, bill) {
  const c = await pushConf(sb);
  if (!c || c.auto_staff_bill === false) return { skipped: true };
  const who = `${(caller.profile.display_name || '').trim() || caller.profile.login_id}`;
  return sendPush(sb, { to: { clientIds: [caller.profile.client_id], roles: ['client'] }, kind: 'staff_bill', clientId: caller.profile.client_id,
    dedupe: `bill:${caller.profile.client_id}:${bill.invoice_no}`, url: '/#history', tag: `bill-${bill.invoice_no}`,
    title: `🧾 ${who} ne bill banaya`, body: `${bill.invoice_no}${bill.party_name ? ` · ${bill.party_name}` : ''} · ${rs(bill.total)}` });
}

let tickAt = 0;
/**
 * Called when someone opens the app (any shop, any login). Cheap: at most every 10 min per server.
 * • new build live → "Naya version" to everyone (max once in 20 hours; not on the very first run)
 * • first open of the day → plan ending checks for every shop
 */
export async function pushTick(sb, build) {
  if (Date.now() - tickAt < 10 * 60e3) return { ran: false };
  tickAt = Date.now();
  const c = await pushConf(sb, true);
  if (!c) return { ran: false };
  const out = { ran: true };
  // 1. new version
  if (c.last_build !== String(build)) {
    const quiet = c.last_update_at && Date.now() - Date.parse(c.last_update_at) < 20 * 3600e3;
    if (!c.last_build) await sb.from('pk_push_conf').update({ last_build: String(build) }).eq('id', 1).is('last_build', null);   // first run: just remember
    else if (!quiet && c.auto_update !== false) {
      let claim = sb.from('pk_push_conf').update({ last_build: String(build), last_update_at: new Date().toISOString() }).eq('id', 1);
      claim = c.last_update_at ? claim.eq('last_update_at', c.last_update_at) : claim.is('last_update_at', null);
      const { data } = await claim.select('id');
      if (data && data.length) out.update = await sendPush(sb, { to: { all: true }, kind: 'update', tag: 'update', url: '/',
        title: '✨ Bolta Sunta Khata ka naya version', body: 'App kholiye — naya version apne aap load ho jayega. Behtar aur tez.' });
    }
  }
  // 2. daily: plan ending
  const today = istDay();
  if (c.daily_run !== today) {
    let claim = sb.from('pk_push_conf').update({ daily_run: today }).eq('id', 1);
    claim = c.daily_run ? claim.eq('daily_run', c.daily_run) : claim.is('daily_run', null);
    const { data } = await claim.select('id');
    if (data && data.length && c.auto_plan !== false) out.plan = await planJobs(sb);
  }
  confCache = null;
  return out;
}

export async function planJobs(sb) {
  const now = Date.now();
  const { data: shops, error } = await sb.from('clients').select('id,business_name,plan_until').not('plan_until', 'is', null)
    .lte('plan_until', new Date(now + 3.5 * DAY).toISOString()).gte('plan_until', new Date(now - DAY).toISOString());
  if (error || !shops) return { shops: 0 };
  let n = 0;
  for (const s of shops) {
    const left = Math.ceil((Date.parse(s.plan_until) - now) / DAY);
    const bucket = left <= 0 ? 'ended' : left <= 1 ? '1' : '3';
    const until = new Date(Date.parse(s.plan_until) + 5.5 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('-');
    const r = await sendPush(sb, { to: { clientIds: [s.id] }, kind: 'plan', clientId: s.id, dedupe: `plan:${s.id}:${String(s.plan_until).slice(0, 10)}:${bucket}`, url: '/', tag: 'plan',
      title: bucket === 'ended' ? '⛔ Plan khatam ho gaya' : `⏳ Plan ${left === 1 ? 'kal' : `${left} din mein`} khatam`,
      body: bucket === 'ended' ? `${s.business_name}: service ruki hui hai. Pree Khata team se plan renew karaiye.` : `${s.business_name}: plan ${until} ko khatam hoga. Abhi renew karaiye taaki billing na ruke.` });
    if (!r.skipped) n++;
  }
  return { shops: n };
}
