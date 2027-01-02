// POST /api/admin — Super Admin only.
// • Clients: create (with owner User ID + password in one step) / delete (logins + all records)
// • Shop Owner logins (create / reset password / change ID / disable / enable / delete)
// • Admin Accounts (add admin, reset password, change ID/name — including your own, delete other admins)
// • Per-client E-Way Bill API credentials (stored server-side, never sent back)
import { vaultPut, byOf, open as vaultOpen, newPassword } from './_lib/vault.js';
import { handler, requireAdmin, serviceClient, HttpError, checkLoginId, checkAdminId, checkPassword, cleanName, bannedMap, createLogin, renameLogin, loginTaken } from './_lib/common.js';
import { loadEwbConfig, readEwbSettings, EWB_FIELDS, testAuth } from './_lib/nic-ewb.js';
import { requireApproval } from './_lib/guard.js';
import { sendPush, pushConf, vapidKeys, resetPushCache, NO_SQL as PUSH_NO_SQL } from './_lib/push.js';
import { loadSetup, publicView, saveProvider, usable, resetAiSetup, openAiChat, speechToText, silentWav, geminiModelsFor, CATALOG } from './_lib/ai-providers.js';
import { geminiGenerate, geminiModels } from './_lib/gemini.js';
import { callsFrom, fixSale, userTurn, toolsFor, rulesFor } from './ai-chat.js';
import { counts as clientCounts, makeBackup, listBackups, readBackup, resetClient, restoreClient, KEEP_HOURS } from './_lib/client-backup.js';

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** 'Gupta Traders' → 'GT' (first letter of each word, max 3) */
export const initialsOf = (name) => (String(name || '').replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 3).toUpperCase() || 'PK');
// v6: these need an email approval code (sent to every protected email) before they run
const CRITICAL = {
  admin_create: (b) => `Naya Super Admin banana: ${b.login_id}`,
  admin_password: (b) => `Super Admin ka password badalna (user ${String(b.user_id).slice(0, 8)}…)`,
  admin_rename: (b) => `Super Admin ka login ID badalna → ${b.login_id}`,
  admin_delete: (b) => `Super Admin ko hatana (user ${String(b.user_id).slice(0, 8)}…)`,
  client_delete: (b) => `Client aur uska POORA data delete karna (${b.confirm || b.client_id})`,
  client_reset: (b) => `Client ka data reset karna — bills, payments, purchases saaf (${b.confirm || b.client_id}) · backup 72 ghante`,
  client_backup_restore: (b) => `Client ka backup wapas lagana (${b.confirm || b.client_id}) — abhi ka data us backup se badlega`,
};

/** v68: the client row; with confirm → the exact business name must match */
async function clientRow(sb, id, confirm) {
  const { data: client, error } = await sb.from('clients').select('id,business_name').eq('id', id).maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!client) throw new HttpError(404, 'Client not found');
  if (confirm !== undefined && String(confirm || '').trim().toLowerCase() !== String(client.business_name).trim().toLowerCase()) throw new HttpError(400, 'Confirm karne ke liye business name bilkul waisa likhiye');
  return client;
}

async function profileOf(sb, userId, role) {
  const { data, error } = await sb.from('profiles').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!data) throw new HttpError(404, 'Login not found');
  if (role && data.role !== role) throw new HttpError(400, role === 'admin' ? 'This is not an admin login' : 'Use the matching section for this login');
  return data;
}

export default handler(async (req, body) => {
  const me = await requireAdmin(req);
  const sb = serviceClient();
  const A = sb.auth.admin;
  if (CRITICAL[body.action]) {
    let label = CRITICAL[body.action](body);
    if (body.user_id && body.action.startsWith('admin_')) { const { data: t } = await sb.from('profiles').select('login_id').eq('user_id', body.user_id).maybeSingle(); if (t) label = label.replace(/\(user [^)]*\)/, `(${t.login_id})`); }
    await requireApproval(sb, me, body, label);
  }

  switch (body.action) {
    /* ---------- Clients (create with owner login · delete everything) ---------- */
    case 'client_create': {
      const name = String(body.business_name || '').trim().slice(0, 80);
      if (!name) throw new HttpError(400, 'Business name required');
      const gstin = String(body.gstin || '').trim().toUpperCase() || null;
      if (gstin && !GSTIN_RE.test(gstin)) throw new HttpError(400, 'GSTIN format is not valid');
      const pin = String(body.pincode || '').replace(/\D/g, '') || null;
      if (pin && !/^\d{6}$/.test(pin)) throw new HttpError(400, 'Pincode must be 6 digits');
      const mono = String(body.monogram || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || initialsOf(name);
      const row = { business_name: name, owner_name: cleanName(body.owner_name), plan_status: String(body.plan_status || 'Trial').slice(0, 20), gst_enabled: body.gst_enabled !== false,
        monogram: mono, invoice_prefix: `${initialsOf(name)}-`, plan_tier: String(body.plan_tier || '').slice(0, 20) || null,
        ai_rate: Number.isFinite(Number(body.ai_rate)) && Number(body.ai_rate) >= 0 ? Number(body.ai_rate) : 0.10,
        gstin, address: String(body.address || '').trim().slice(0, 200) || null, place: String(body.place || '').trim().slice(0, 60) || null, pincode: pin, state_code: Number(body.state_code) || null };
      let login = null;
      if (body.login) login = { loginId: checkLoginId(body.login.login_id), password: checkPassword(body.login.password), displayName: cleanName(body.login.display_name || body.owner_name) };
      if (login && await loginTaken(sb, login.loginId)) throw new HttpError(409, 'This User ID is already used — choose another');
      let { data: client, error } = await sb.from('clients').insert(row).select().single();
      if (error && /monogram|invoice_prefix|plan_tier|ai_rate/.test(error.message)) { for (const k of ['monogram', 'invoice_prefix', 'plan_tier', 'ai_rate']) delete row[k]; ({ data: client, error } = await sb.from('clients').insert(row).select().single()); }
      if (error) throw new HttpError(400, error.message);
      if (login) {
        try { await createLogin(sb, { ...login, role: 'client', clientId: client.id, meta: { client: client.business_name } }); }
        catch (e) { await sb.from('clients').delete().eq('id', client.id); throw e; }
      }
      return { ok: true, client, login_id: login ? login.loginId : null };
    }
    case 'client_delete': {
      const { data: client } = await sb.from('clients').select('id,business_name').eq('id', body.client_id).maybeSingle();
      if (!client) throw new HttpError(404, 'Client not found');
      if (String(body.confirm || '').trim().toLowerCase() !== String(client.business_name).trim().toLowerCase()) throw new HttpError(400, 'Type the exact business name to confirm');
      const removed = { logins: 0 };
      const { data: people } = await sb.from('profiles').select('user_id').eq('client_id', client.id).in('role', ['client', 'staff']);
      for (const p of people || []) { const { error } = await A.deleteUser(p.user_id); if (!error) removed.logins++; }
      for (const t of ['payments', 'bills', 'items', 'parties', 'warehouses', 'client_ewb_credentials', 'profiles']) {
        const { error, count } = await sb.from(t).delete({ count: 'exact' }).eq('client_id', client.id);
        if (error && !/does not exist|relation/i.test(error.message)) throw new HttpError(500, `Could not delete ${t}: ${error.message}`);
        removed[t] = count || 0;
      }
      const { error } = await sb.from('clients').delete().eq('id', client.id);
      if (error) throw new HttpError(500, error.message);
      return { ok: true, removed };
    }

    /* ---------- v68 Reset a client's data (backup on this server first, kept 72 hours) · backups · restore ---------- */
    case 'client_reset_preview': {
      const client = await clientRow(sb, body.client_id);
      return { counts: await clientCounts(sb, client.id), backups: await listBackups(client.id), keep_hours: KEEP_HOURS };
    }
    case 'client_reset': {
      const client = await clientRow(sb, body.client_id, body.confirm);
      const r = await resetClient(sb, client, body.options || {}, (me.profile && (me.profile.display_name || me.profile.login_id)) || 'Super Admin');
      return { ok: true, ...r, keep_hours: KEEP_HOURS };
    }
    case 'client_backup_now': {
      const client = await clientRow(sb, body.client_id);
      return { ok: true, backup: await makeBackup(sb, client, { by: (me.profile && (me.profile.display_name || me.profile.login_id)) || 'Super Admin', reason: 'Haath se backup' }), keep_hours: KEEP_HOURS };
    }
    case 'client_backup_list': {
      return { backups: await listBackups(body.client_id ? String(body.client_id) : null), keep_hours: KEEP_HOURS };
    }
    case 'client_backup_restore': {
      const client = await clientRow(sb, body.client_id, body.confirm);
      const r = await restoreClient(sb, client, String(body.backup_id || ''), (me.profile && (me.profile.display_name || me.profile.login_id)) || 'Super Admin');
      return { ok: true, ...r, keep_hours: KEEP_HOURS };
    }
    case 'client_backup_download': {
      const j = await readBackup(String(body.backup_id || ''));
      if (body.client_id && String(j.meta.client_id) !== String(body.client_id)) throw new HttpError(400, 'Yeh backup is client ka nahi hai');
      return { file: `${String(j.meta.business_name || 'client').replace(/[^\w.-]+/g, '-')}-backup-${j.meta.id}.json`, backup: j };
    }

    /* ---------- v19 Password Manager: every owner + staff login with its locked password copy ---------- */
    case 'vault_list': {
      const [{ data: profiles, error }, { data: clients }, vR] = await Promise.all([
        sb.from('profiles').select('user_id,role,client_id,login_id,display_name,approval,created_at').in('role', ['client', 'staff']),
        sb.from('clients').select('id,business_name,owner_name'),
        sb.from('pk_pw_vault').select('user_id,set_at,set_by,viewed_at,viewed_by,views'),
      ]);
      if (error) throw new HttpError(500, error.message);
      if (vR.error) throw new HttpError(/pk_pw_vault|does not exist|schema cache/i.test(vR.error.message) ? 409 : 500, /pk_pw_vault|does not exist|schema cache/i.test(vR.error.message) ? 'Password Manager ke liye Supabase mein supabase/v16-upgrade.sql chalaiye.' : vR.error.message);
      const banned = await bannedMap(sb), V = Object.fromEntries((vR.data || []).map((v) => [v.user_id, v])), C = Object.fromEntries((clients || []).map((c) => [String(c.id), c]));
      return { logins: profiles.map((p) => { const v = V[p.user_id], c = C[String(p.client_id)] || {}; return { user_id: p.user_id, role: p.role, login_id: p.login_id, display_name: p.display_name, client_id: p.client_id,
        business_name: c.business_name || '', owner_name: c.owner_name || '', disabled: !!banned[p.user_id], approval: p.approval || 'approved', created_at: p.created_at,
        saved: !!v, set_at: v ? v.set_at : null, set_by: v ? v.set_by : null, viewed_at: v ? v.viewed_at : null, viewed_by: v ? v.viewed_by : null, views: v ? v.views : 0 }; }) };
    }
    case 'vault_reveal': {
      const pf = await sb.from('profiles').select('role,login_id').eq('user_id', body.user_id).maybeSingle();
      if (!pf.data || !['client', 'staff'].includes(pf.data.role)) throw new HttpError(404, 'Login not found');
      const { data: v } = await sb.from('pk_pw_vault').select('enc,views').eq('user_id', body.user_id).maybeSingle();
      if (!v) throw new HttpError(404, 'Is login ka password save nahi hai — "Naya password banao" dabaiye');
      let password;
      try { password = vaultOpen(v.enc); } catch (e) { throw new HttpError(500, 'Saved password khul nahi raha (server key badli?) — naya password banaiye'); }
      await sb.from('pk_pw_vault').update({ viewed_at: new Date().toISOString(), viewed_by: byOf(me), views: (Number(v.views) || 0) + 1 }).eq('user_id', body.user_id);
      return { login_id: pf.data.login_id, password };
    }
    case 'vault_reset': {
      const { data: p } = await sb.from('profiles').select('role,login_id,client_id').eq('user_id', body.user_id).maybeSingle();
      if (!p || !['client', 'staff'].includes(p.role)) throw new HttpError(404, 'Login not found');
      const password = body.password ? checkPassword(String(body.password)) : newPassword();
      const { error } = await A.updateUserById(body.user_id, { password });
      if (error) throw new HttpError(400, error.message);
      const ok = await vaultPut(sb, { userId: body.user_id, password, role: p.role, clientId: p.client_id, loginId: p.login_id, by: byOf(me) });
      return { login_id: p.login_id, password, saved: ok };
    }

    /* ---------- Shop Owner logins ---------- */
    case 'logins_list': {
      const { data: profiles, error } = await sb.from('profiles').select('*').in('role', ['client', 'staff']);
      if (error) throw new HttpError(500, error.message);
      const banned = await bannedMap(sb);
      const staffCount = {};
      for (const p of profiles) if (p.role === 'staff') staffCount[p.client_id] = (staffCount[p.client_id] || 0) + 1;
      return {
        logins: profiles.filter((p) => p.role === 'client').map((p) => ({ user_id: p.user_id, client_id: p.client_id, login_id: p.login_id, display_name: p.display_name, disabled: !!banned[p.user_id], created_at: p.created_at })),
        staff_count: staffCount,
      };
    }
    case 'login_create': {
      if (body.client_id === undefined || body.client_id === null || body.client_id === '') throw new HttpError(400, 'client_id required');
      const { data: client } = await sb.from('clients').select('id,business_name').eq('id', body.client_id).maybeSingle();
      if (!client) throw new HttpError(404, 'Client not found');
      const loginId = checkLoginId(body.login_id);
      const userId = await createLogin(sb, { loginId, password: checkPassword(body.password), role: 'client', clientId: client.id, displayName: cleanName(body.display_name), meta: { client: client.business_name } });
      return { ok: true, user_id: userId, login_id: loginId };
    }
    case 'login_password': {
      const pf = await profileOf(sb, body.user_id, 'client');
      const { error } = await A.updateUserById(body.user_id, { password: checkPassword(body.password) });
      if (error) throw new HttpError(400, error.message);
      await vaultPut(sb, { userId: body.user_id, password: body.password, role: 'client', clientId: pf && pf.client_id, loginId: pf && pf.login_id, by: byOf(me) });
      return { ok: true };
    }
    case 'login_rename': {
      await profileOf(sb, body.user_id, 'client');
      const loginId = checkLoginId(body.login_id);
      await renameLogin(sb, body.user_id, loginId);
      return { ok: true, login_id: loginId };
    }
    case 'login_disable':
    case 'login_enable': {
      await profileOf(sb, body.user_id, 'client');
      const { error } = await A.updateUserById(body.user_id, { ban_duration: body.action === 'login_disable' ? '876000h' : 'none' });
      if (error) throw new HttpError(400, error.message);
      if (body.action === 'login_disable') await sb.from('pk_sessions').update({ revoked_at: new Date().toISOString(), revoke_reason: 'disabled' }).eq('user_id', body.user_id).is('revoked_at', null);
      return { ok: true };
    }
    case 'login_delete': {
      await profileOf(sb, body.user_id, 'client');
      const { error } = await A.deleteUser(body.user_id);
      if (error) throw new HttpError(400, error.message);
      return { ok: true };
    }

    /* ---------- Admin Accounts ---------- */
    case 'admins_list': {
      const { data, error } = await sb.from('profiles').select('user_id,login_id,display_name,created_at').eq('role', 'admin').order('created_at');
      if (error) throw new HttpError(500, error.message);
      const banned = await bannedMap(sb);
      return { admins: data.map((a) => ({ ...a, disabled: !!banned[a.user_id], self: a.user_id === me.user.id })) };
    }
    case 'admin_create': {
      const loginId = checkAdminId(body.login_id);
      const userId = await createLogin(sb, { loginId, password: checkPassword(body.password), role: 'admin', displayName: cleanName(body.display_name) });
      return { ok: true, user_id: userId, login_id: loginId };
    }
    case 'admin_password': {
      await profileOf(sb, body.user_id, 'admin');
      const { error } = await A.updateUserById(body.user_id, { password: checkPassword(body.password) });
      if (error) throw new HttpError(400, error.message);
      return { ok: true, self: body.user_id === me.user.id };
    }
    case 'admin_rename': {
      await profileOf(sb, body.user_id, 'admin');
      const loginId = checkAdminId(body.login_id);
      await renameLogin(sb, body.user_id, loginId);
      return { ok: true, login_id: loginId, self: body.user_id === me.user.id };
    }
    case 'admin_update': {
      await profileOf(sb, body.user_id, 'admin');
      const { error } = await sb.from('profiles').update({ display_name: cleanName(body.display_name) }).eq('user_id', body.user_id);
      if (error) throw new HttpError(500, error.message);
      return { ok: true };
    }
    case 'admin_delete': {
      await profileOf(sb, body.user_id, 'admin');
      if (body.user_id === me.user.id) throw new HttpError(400, 'You cannot delete your own admin account');
      const { data: all } = await sb.from('profiles').select('user_id').eq('role', 'admin');
      if ((all || []).length <= 1) throw new HttpError(400, 'At least one admin must remain');
      const { error } = await A.deleteUser(body.user_id);
      if (error) throw new HttpError(400, error.message);
      await sb.from('pk_sessions').update({ revoked_at: new Date().toISOString(), revoke_reason: 'deleted' }).eq('user_id', body.user_id);
      return { ok: true };
    }

    /* ---------- E-Way API credentials ---------- */
    case 'ewb_get': {
      const { data } = await sb.from('client_ewb_credentials').select('ewb_gstin,ewb_username,ewb_password,updated_at').eq('client_id', body.client_id).maybeSingle();
      const cfg = await loadEwbConfig(sb);
      return { configured: !!(data && data.ewb_username && data.ewb_password), ewb_gstin: data?.ewb_gstin || '', ewb_username: data?.ewb_username || '', updated_at: data?.updated_at || null, mode: cfg.mode, env: cfg.env };
    }
    case 'ewb_set': {
      const gstin = String(body.ewb_gstin || '').trim().toUpperCase();
      if (gstin && !GSTIN_RE.test(gstin)) throw new HttpError(400, 'GSTIN format is not valid');
      const row = { client_id: body.client_id, ewb_gstin: gstin || null, ewb_username: String(body.ewb_username || '').trim() || null, auth_token: null, sek: null, token_expires: null, updated_at: new Date().toISOString() };
      if (body.ewb_password) row.ewb_password = String(body.ewb_password);
      const { error } = await sb.from('client_ewb_credentials').upsert(row, { onConflict: 'client_id' });
      if (error) throw new HttpError(500, error.message);
      return { ok: true };
    }
    case 'ewb_status': {
      const cfg = await loadEwbConfig(sb);
      return { mode: cfg.mode, env: cfg.env, raw_mode: cfg.rawMode, gsp_configured: cfg.mode === 'live' ? !!(cfg.base && cfg.publicKey) : true };
    }
    case 'ewb_config_get': {   // secrets are never returned — only "set" / source
      const r = await readEwbSettings(sb);
      const fields = {};
      for (const f of EWB_FIELDS) fields[f.key] = { source: r[f.key].source, value: f.secret ? '' : String(r[f.key].value ?? ''), set: !!String(r[f.key].value ?? '').trim() && String(r[f.key].value) !== '{}' };
      return { fields };
    }
    case 'ewb_config_set': {
      const { data } = await sb.from('ewb_config').select('settings').eq('id', 1).maybeSingle();
      const cur = (data && data.settings) || {};
      const inp = body.settings || {};
      for (const f of EWB_FIELDS) {
        if (!(f.key in inp)) continue;
        let v = String(inp[f.key] ?? '').trim();
        if (f.secret && v === '' && !inp[`clear_${f.key}`]) continue;           // blank secret = keep old
        if (f.key === 'mode' && v && !['simulator', 'sandbox', 'live'].includes(v)) throw new HttpError(400, 'Mode must be simulator, sandbox or live');
        if (f.key === 'provider_url' && v && !/^https:\/\/[^\s]+$/i.test(v)) throw new HttpError(400, 'Provider URL must start with https://');
        if (f.key === 'gsp_headers' && v) { try { const j = JSON.parse(v); if (typeof j !== 'object' || Array.isArray(j)) throw 0; } catch { throw new HttpError(400, 'Extra headers must be a JSON object like {"X-Token":"abc"}'); } }
        if (f.key === 'public_key' && v && !/BEGIN PUBLIC KEY/.test(v)) throw new HttpError(400, 'Public key must be PEM text (-----BEGIN PUBLIC KEY----- …)');
        if (v === '') delete cur[f.key]; else cur[f.key] = v;
      }
      const { error } = await sb.from('ewb_config').upsert({ id: 1, settings: cur, updated_at: new Date().toISOString() }, { onConflict: 'id' });
      if (error) throw new HttpError(500, error.message);
      return { ok: true };
    }
    case 'ewb_test': {
      const cfg = await loadEwbConfig(sb);
      if (cfg.mode === 'simulator') return { ok: true, detail: 'Simulator mode — no provider call. Switch mode to sandbox/live to test real login.' };
      const { data: cred } = await sb.from('client_ewb_credentials').select('*').eq('client_id', body.client_id).maybeSingle();
      if (!cred || !cred.ewb_username || !cred.ewb_password || !cred.ewb_gstin) throw new HttpError(422, 'Is client ka E-Way API username/password/GSTIN save nahi hai');
      return await testAuth(sb, cred, cfg);
    }
    /* ---------- v26 AI Setup keys (which AI does voice → text / the brain, for all shops) ---------- */
    case 'ai_setup_get': {
      const setup = await loadSetup(sb, { fresh: true });
      let alerts = [];
      try { const { data } = await sb.from('pk_ai_alerts').select('*').order('at', { ascending: false }).limit(30); alerts = data || []; } catch (e) { alerts = []; }
      return { ...publicView(setup), alerts };
    }
    case 'ai_setup_save': {
      try { return await saveProvider(sb, body, byOf(me)); }
      catch (e) { throw new HttpError(e.status || 500, e.message); }
    }
    case 'ai_setup_delete': {
      const id = String(body.provider || '');
      if (!/^c_[a-z0-9]{4,12}$/.test(id)) throw new HttpError(400, 'Sirf aapke jode hue provider hata sakte hain');
      const { data: st } = await sb.from('pk_ai_setup').select('*').eq('id', 1).maybeSingle();
      if (st && (st.stt_provider === id || st.brain_provider === id)) {
        await sb.from('pk_ai_setup').update({ stt_provider: st.stt_provider === id ? 'gemini' : st.stt_provider, brain_provider: st.brain_provider === id ? 'gemini' : st.brain_provider, updated_at: new Date().toISOString(), updated_by: byOf(me) }).eq('id', 1);
      }
      const { error } = await sb.from('pk_ai_keys').delete().eq('provider', id);
      if (error) throw new HttpError(500, error.message);
      resetAiSetup();
      return { ok: true };
    }
    case 'ai_setup_choose': {
      const setup = await loadSetup(sb, { fresh: true });
      if (!setup.ready) throw new HttpError(501, 'Pehle supabase/v20-upgrade.sql chalaiye');
      const row = { updated_at: new Date().toISOString(), updated_by: byOf(me) };
      for (const job of ['stt', 'brain']) {
        if (!(job in body)) continue;
        const id = String(body[job] || ''), p = setup.providers[id];
        if (id === setup[job]) continue;            // unchanged → no check (e.g. voice stays on Gemini while only the brain changes)
        if (!p) throw new HttpError(400, `${job === 'stt' ? 'Voice → text' : 'AI brain'}: provider nahi mila`);
        if (!usable(p, job)) throw new HttpError(400, `${p.label}: ${!p.enabled ? 'Enabled OFF hai' : !p.key ? 'pehle API key save kariye' : `${job === 'stt' ? 'voice' : 'brain'} model / Base URL daaliye`}`);
        row[job === 'stt' ? 'stt_provider' : 'brain_provider'] = id;
      }
      if ('backup' in body) row.backup_gemini = body.backup !== false;
      const { error } = await sb.from('pk_ai_setup').update(row).eq('id', 1);
      if (error) throw new HttpError(500, error.message);
      resetAiSetup();
      return { ok: true };
    }
    case 'ai_setup_test': {   // a real, tiny call with the saved key → proves key + model work
      const setup = await loadSetup(sb, { fresh: true });
      const job = body.job === 'stt' ? 'stt' : 'brain', p = setup.providers[String(body.provider || '')];
      if (!p) throw new HttpError(404, 'Provider nahi mila — pehle Save kariye');
      if (!p.key) throw new HttpError(400, 'Pehle API key save kariye');
      if (p.kind === 'openai' && !(job === 'stt' ? p.stt_model : p.brain_model)) throw new HttpError(400, `${job === 'stt' ? 'Voice' : 'Brain'} model ka naam daaliye`);
      const t0 = Date.now();
      try {
        if (job === 'stt') {
          const wav = silentWav(1000);
          if (p.kind === 'gemini') {
            const { model } = await geminiGenerate({ contents: [{ role: 'user', parts: [{ text: 'Transcribe this audio. If silent, output [[EMPTY]].' }, { inline_data: { mime_type: 'audio/wav', data: wav.toString('base64') } }] }], generationConfig: { temperature: 0, maxOutputTokens: 64 } }, { timeoutMs: 20000, key: p.key, models: geminiModelsFor(p, 'stt', geminiModels()) });
            return { ok: true, ms: Date.now() - t0, model, detail: 'Key sahi hai — voice → text chal raha hai' };
          }
          const r = await speechToText(p, { buf: wav, mime: 'audio/wav', lang: 'hi-IN' });
          return { ok: true, ms: Date.now() - t0, model: r.model, detail: 'Key sahi hai — voice → text chal raha hai (1 second khamoshi bheji)' };
        }
        const tctx = { shop: 'Test Shop', role: 'client', history: '', pending: '', items: ['Cement/Bori', 'Sugar/Kg'], parties: ['Ramesh', 'Gupta Traders'], warehouses: [], bills: [] };
        const message = 'Ramesh ko 2 bori cement 380 ka diya', turn = userTurn(tctx, message);
        const TOOLS = toolsFor(message), system = rulesFor(TOOLS);   // v67: the same trimmed request as real messages
        let calls, model, tokens = null;
        if (p.kind === 'gemini') {
          const r = await geminiGenerate({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: turn }] }], tools: [{ functionDeclarations: TOOLS }], toolConfig: { functionCallingConfig: { mode: 'ANY' } }, generationConfig: { temperature: 0 } }, { key: p.key, models: geminiModelsFor(p, 'brain', geminiModels()) });
          calls = fixSale(callsFrom(r.json), message); model = r.model; tokens = (r.json && r.json.usageMetadata) || null;
        } else { const r = await openAiChat(p, { system, message: turn, tools: TOOLS }); calls = fixSale(callsFrom(null, r), message); model = r.model; tokens = r.tokens; }
        const sale = calls.find((c) => c.name === 'create_sale');
        const line = sale && sale.args.items && sale.args.items[0];
        const good = !!(sale && /ramesh/i.test(sale.args.party_name || '') && line && /cement/i.test(line.item_name) && Number(line.qty) === 2 && Number(line.rate) === 380);
        return { ok: true, ms: Date.now() - t0, model, good, tokens,
          detail: good ? `Sahi samjha ✓ — "${message}" → bill: ${sale.args.party_name}, ${line.qty} ${line.unit || ''} ${line.item_name} @ ₹${line.rate}`
            : `Key chal rahi hai, par jawab poora sahi nahi: ${calls.map((c) => `${c.name} ${JSON.stringify(c.args).slice(0, 120)}`).join(' · ') || '(kuch nahi)'}` };
      } catch (e) {
        const msg = String(e.message || e).slice(0, 300);
        try { await sb.from('pk_ai_keys').update({ last_error: msg, last_error_at: new Date().toISOString() }).eq('provider', p.id); } catch (x) { /* ignore */ }
        resetAiSetup();
        return { ok: false, ms: Date.now() - t0, error: msg };
      }
    }
    /* ---------------- v37: phone notifications ---------------- */
    case 'push_overview': {
      const c = await pushConf(sb, true);
      if (!c) return { ready: false, error: PUSH_NO_SQL };
      try { await vapidKeys(sb); } catch (e) { return { ready: false, error: e.message }; }
      const [{ data: subs }, { data: log }] = await Promise.all([
        sb.from('pk_push_subs').select('client_id,role,user_name,device,created_at,last_ok').order('created_at', { ascending: false }).limit(5000),
        sb.from('pk_push_log').select('kind,client_id,title,body,sent,failed,by_name,created_at').order('created_at', { ascending: false }).limit(60),
      ]);
      const byShop = {};
      for (const x of subs || []) { const k = x.client_id || '_admin'; const o = (byShop[k] = byShop[k] || { devices: 0, owners: 0, staff: 0, people: {} }); o.devices++; if (x.role === 'client') o.owners++; if (x.role === 'staff') o.staff++; o.people[x.user_name || '—'] = (o.people[x.user_name || '—'] || 0) + 1; }
      return { ready: true, auto: { update: c.auto_update !== false, wallet: c.auto_wallet !== false, plan: c.auto_plan !== false, staff_bill: c.auto_staff_bill !== false },
        devices: (subs || []).length, by_shop: byShop, log: log || [], last_build: c.last_build, last_update_at: c.last_update_at };
    }
    case 'push_settings': {
      const c = await pushConf(sb, true);
      if (!c) throw new HttpError(501, PUSH_NO_SQL);
      const row = { updated_at: new Date().toISOString() };
      for (const [k, col] of [['update', 'auto_update'], ['wallet', 'auto_wallet'], ['plan', 'auto_plan'], ['staff_bill', 'auto_staff_bill']]) if (typeof body[k] === 'boolean') row[col] = body[k];
      const { error } = await sb.from('pk_push_conf').update(row).eq('id', 1);
      if (error) throw new HttpError(500, error.message);
      resetPushCache();
      return { ok: true };
    }
    case 'push_send': {
      const title = String(body.title || '').trim(), text = String(body.body || '').trim();
      if (!title || title.length > 80) throw new HttpError(400, 'Title chahiye (80 akshar tak)');
      if (text.length > 240) throw new HttpError(400, 'Message 240 akshar tak');
      const who = body.who === 'owners' ? ['client'] : null;
      let to;
      if (body.client_id && body.client_id !== 'all') to = { clientIds: [String(body.client_id)], ...(who ? { roles: who } : {}) };
      else if (who) { const { data: shops } = await sb.from('clients').select('id').limit(5000); to = { clientIds: (shops || []).map((x) => String(x.id)), roles: who }; }
      else to = { all: true };
      const allowed = ['/', '/#bot', '/#stock', '/#parties', '/#reports', '/#history', '/#wallet'];
      try {
        return await sendPush(sb, { to, title, body: text, url: allowed.includes(body.url) ? body.url : '/', kind: 'custom', tag: `custom-${Date.now()}`,
          clientId: body.client_id && body.client_id !== 'all' ? String(body.client_id) : null, by: byOf(me) });
      } catch (e) { throw new HttpError(e.status || 500, e.message); }
    }
    case 'ai_alerts': {      // bell: unseen AI failures of the last 3 days
      try {
        if (body.seen) { await sb.from('pk_ai_alerts').update({ seen: true }).eq('seen', false); return { ok: true }; }
        const since = new Date(Date.now() - 3 * 864e5).toISOString();
        const { data, error } = await sb.from('pk_ai_alerts').select('provider,job,error,at,backup_used').eq('seen', false).gte('at', since).order('at', { ascending: false }).limit(50);
        if (error) return { alerts: [], count: 0 };
        const label = (id) => (CATALOG[id] ? CATALOG[id].label : id);
        const setup = await loadSetup(sb);
        const g = {};
        for (const a of data || []) { const k = `${a.provider}|${a.job}`; (g[k] = g[k] || { provider: a.provider, label: (setup.providers[a.provider] || {}).label || label(a.provider), job: a.job, count: 0, last: a }).count++; }
        return { count: (data || []).length, alerts: Object.values(g) };
      } catch (e) { return { alerts: [], count: 0 }; }
    }
    default:
      throw new HttpError(400, 'Unknown action');
  }
});
