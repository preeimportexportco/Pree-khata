// Pree Khata · v68 client data backups (server only, Super Admin).
// A backup = every row of one shop's data tables (bills, payments, purchases, parties, items, godowns, …)
// saved as a gzip file on the server disk (Hostinger VPS: /opt/pree-khata/client-backups), kept 72 hours,
// then deleted by itself. Made before every reset and before every restore, or by hand.
// Files are readable by root only (0600). Nothing here is sent to any other server.
import { promises as fs, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from './common.js';

const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);
export const KEEP_HOURS = 72;
const KEEP_MS = KEEP_HOURS * 3600 * 1000;
export const BACKUP_DIR = existsSync('/opt/pree-khata') ? '/opt/pree-khata/client-backups' : path.join(os.tmpdir(), 'pk-client-backups');
const ID_RE = /^\d{1,19}-\d{8}-\d{6}-[a-f0-9]{6}$/;
const NO_SQL = /pk_admin_client_|schema cache|could not find|does not exist/i;

const dir = () => { if (!existsSync(BACKUP_DIR)) mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 }); return BACKUP_DIR; };
const fileOf = (id, ext) => { if (!ID_RE.test(String(id))) throw new HttpError(400, 'Backup id is not valid'); return path.join(dir(), `${id}.${ext}`); };
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);   // 20270102-153400
const rows = (data) => Object.values(data || {}).reduce((s, v) => s + (Array.isArray(v) ? v.length : 0), 0);
const sqlErr = (e) => new HttpError(500, NO_SQL.test(e.message || '') ? 'Reset / backup ka database update (v33) abhi baaki hai' : e.message);

/** delete backups older than 72 hours (runs on every call + every hour) */
export async function cleanOld() {
  let names = [];
  try { names = await fs.readdir(dir()); } catch (e) { return 0; }
  let n = 0;
  for (const f of names) {
    const m = f.match(/^(.+)\.(meta\.json|json\.gz|json\.gz\.tmp)$/); if (!m) continue;
    try { const st = await fs.stat(path.join(BACKUP_DIR, f)); if (Date.now() - st.mtimeMs > KEEP_MS) { await fs.unlink(path.join(BACKUP_DIR, f)); n++; } } catch (e) { /* gone already */ }
  }
  return n;
}
const timer = setInterval(() => { cleanOld().catch(() => {}); }, 3600 * 1000);
if (timer.unref) timer.unref();

export async function counts(sb, clientId) {
  const { data, error } = await sb.rpc('pk_admin_client_counts', { p_client: Number(clientId) });
  if (error) throw sqlErr(error);
  return data || {};
}

/** save the shop's data now → meta (throws if the file could not be written AND read back) */
export async function makeBackup(sb, client, { by = '', reason = '' } = {}) {
  await cleanOld();
  const { data, error } = await sb.rpc('pk_admin_client_export', { p_client: Number(client.id) });
  if (error) throw sqlErr(error);
  if (!data || typeof data !== 'object' || !Array.isArray(data.bills)) throw new HttpError(500, 'Backup nahi ban paya (data nahi mila) — kuch nahi badla');
  const now = new Date();
  const id = `${client.id}-${stamp(now)}-${crypto.randomBytes(3).toString('hex')}`;
  const c = await counts(sb, client.id);
  const meta = { id, client_id: String(client.id), business_name: client.business_name, created_at: now.toISOString(),
    expires_at: new Date(now.getTime() + KEEP_MS).toISOString(), by: String(by || '').slice(0, 80), reason: String(reason || '').slice(0, 80), rows: rows(data), counts: c };
  const gz = await gzip(Buffer.from(JSON.stringify({ meta, data })));
  const tmp = `${fileOf(id, 'json.gz')}.tmp`;
  await fs.writeFile(tmp, gz, { mode: 0o600 });
  const back = JSON.parse((await gunzip(await fs.readFile(tmp))).toString('utf8'));   // read it back before anything is deleted
  if (rows(back.data) !== meta.rows) { await fs.unlink(tmp).catch(() => {}); throw new HttpError(500, 'Backup file check fail hua — kuch nahi badla'); }
  await fs.rename(tmp, fileOf(id, 'json.gz'));
  meta.bytes = gz.length;
  await fs.writeFile(fileOf(id, 'meta.json'), JSON.stringify(meta), { mode: 0o600 });
  return meta;
}

export async function listBackups(clientId = null) {
  await cleanOld();
  const out = [];
  for (const f of await fs.readdir(dir())) {
    if (!f.endsWith('.meta.json')) continue;
    try {
      const m = JSON.parse(await fs.readFile(path.join(BACKUP_DIR, f), 'utf8'));
      if (!existsSync(fileOf(m.id, 'json.gz'))) continue;
      if (clientId !== null && String(m.client_id) !== String(clientId)) continue;
      out.push({ ...m, hours_left: Math.max(0, Math.round((new Date(m.expires_at) - Date.now()) / 360000) / 10) });
    } catch (e) { /* a broken meta file is skipped */ }
  }
  return out.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

export async function readBackup(id) {
  await cleanOld();
  const f = fileOf(id, 'json.gz');
  if (!existsSync(f)) throw new HttpError(404, 'Backup nahi mila — 72 ghante se purana ho kar hat gaya hoga');
  const j = JSON.parse((await gunzip(await fs.readFile(f))).toString('utf8'));
  if (!j || !j.meta || !j.data || j.meta.id !== id) throw new HttpError(500, 'Backup file kharab hai');
  return j;
}

/** reset = backup first, then clear (one database transaction) */
export async function resetClient(sb, client, opts, by) {
  const o = { parties: opts && opts.parties === 'delete' ? 'delete' : 'keep', suppliers: opts && opts.suppliers === 'delete' ? 'delete' : 'keep',
    items: opts && ['zero', 'delete'].includes(opts.items) ? opts.items : 'keep' };
  const backup = await makeBackup(sb, client, { by, reason: 'Reset se pehle' });
  const { data, error } = await sb.rpc('pk_admin_client_reset', { p_client: Number(client.id), p_opts: o });
  if (error) throw new HttpError(500, `Reset nahi hua (data jaisa tha waisa hai): ${error.message}`);
  return { backup, options: o, before: data && data.before, after: data && data.after };
}

/** restore = backup of the data as it is now, then the saved copy goes back */
export async function restoreClient(sb, client, id, by) {
  const j = await readBackup(id);
  if (String(j.meta.client_id) !== String(client.id)) throw new HttpError(400, 'Yeh backup is client ka nahi hai');
  const current = await makeBackup(sb, client, { by, reason: `Restore se pehle (${String(id).slice(-6)})` });
  // the saved rows go up in pieces of ~700 KB (one request must stay small), then one call restores them all
  const stage = crypto.randomUUID();
  let total = 0;
  for (const [tbl, list] of Object.entries(j.data)) {
    if (!Array.isArray(list)) continue;
    let part = 0, chunk = [], size = 0;
    const flush = async () => {
      if (!chunk.length) return;
      const { error: e } = await sb.rpc('pk_admin_stage_put', { p_stage: stage, p_tbl: tbl, p_part: part++, p_rows: chunk });
      if (e) throw new HttpError(500, `Restore nahi hua (data jaisa tha waisa hai): ${e.message}`);
      total += chunk.length; chunk = []; size = 0;
    };
    for (const row of list) { const n = JSON.stringify(row).length; if (size + n > 700000) await flush(); chunk.push(row); size += n; }
    await flush();
  }
  const { data, error } = await sb.rpc('pk_admin_client_restore_staged', { p_client: Number(client.id), p_stage: stage, p_expect: total });
  if (error) throw new HttpError(500, `Restore nahi hua (data jaisa tha waisa hai): ${error.message}`);
  return { restored: j.meta, current_backup: current, after: data && data.after };
}
