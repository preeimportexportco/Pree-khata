// POST /api/transcribe — turns a short mic recording into text with Gemini (server-side key).
// body: { audioBase64, mimeType, lang: 'hi-IN' | 'en-IN', client_id }
// → { transcript }   ('' when nothing clear was spoken)
// v10 voice notes (WhatsApp-style): body.save = true also keeps the recording privately in Supabase Storage
//   (bucket "voice-notes", server-only, deleted after 30 days) → { transcript, note: { id, ... } }
//   body.action = 'voice_save' (when the note is SENT) | 'voice_list' | 'voice_get' | 'voice_delete' — your own notes (Super Admin: the shop being viewed)
//
// The active shop's item / party / godown names are sent with the audio so Gemini spells them
// exactly as saved. Scoping is the same as /api/ai-chat: Super Admin must send client_id (the shop
// being viewed); shop owners and staff are always limited to their own shop.
import crypto from 'node:crypto';
import { handler, getCaller, serviceClient, HttpError } from './_lib/common.js';
import { geminiGenerate, geminiKey, logUsage, chargeTokens } from './_lib/gemini.js';
import { resolveShop, walletOf, walletEmptyError, aiOffError } from './ai-chat.js';

const MAX_B64 = 4 * 1024 * 1024;           // ~3 MB of audio; a 20 s clip at 32 kbps is ~110 KB
const MIME_OK = {
  'audio/webm': 'audio/webm', 'audio/ogg': 'audio/ogg', 'audio/mp4': 'audio/mp4', 'audio/m4a': 'audio/mp4', 'audio/x-m4a': 'audio/mp4',
  'audio/aac': 'audio/aac', 'audio/mpeg': 'audio/mp3', 'audio/mp3': 'audio/mp3', 'audio/wav': 'audio/wav', 'audio/x-wav': 'audio/wav', 'audio/wave': 'audio/wav',
  'audio/flac': 'audio/flac', 'video/webm': 'audio/webm', 'video/mp4': 'audio/mp4',
};
const EMPTY = '[[EMPTY]]';
const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

function prompt(ctx, lang) {
  const english = lang === 'en-IN';
  return `Transcribe this short voice note recorded in the Indian shop "${ctx.shop}". The speaker gives a billing / stock / payment command, mostly in ${english ? 'English (Indian accent, may mix Hindi words)' : 'Hindi or Hinglish (may mix English words)'}.
Output ONLY the words that were spoken — no quotes, labels, translation, explanation or punctuation at the end.
Rules:
- ${english ? 'Write English words in English. Write any Hindi words in Roman script.' : 'Write Hindi and Hinglish in Roman script (Hinglish), e.g. "Ramesh ko 10 bori cement 380 ka diya". Keep English words in English.'}
- Write every number as digits (das hazaar → 10000, dedh sau → 150, sava → .25 only if clearly said).
- When a spoken word sounds like one of the names below, write that name exactly as listed (same spelling).
- Do not add, guess or complete words that were not spoken. Keep filler words out.
- If there is no clear speech (silence, noise, music), output exactly ${EMPTY}
ITEMS: ${ctx.items.join(' | ') || '-'}
PARTIES: ${ctx.parties.join(' | ') || '-'}
GODOWNS: ${ctx.warehouses.join(' | ') || '-'}`;
}

/* ---------------- v10 voice notes ---------------- */
export const VN_BUCKET = 'voice-notes', VN_DAYS = 30;
const EXT = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/flac': 'flac' };
const vnMissing = (e) => /pk_voice_notes|bucket|not found|schema cache|does not exist/i.test(String((e && e.message) || e));
const peaksOk = (p) => (Array.isArray(p) ? p.slice(0, 64).map((x) => Math.round(Math.max(0, Math.min(1, Number(x) || 0)) * 100) / 100) : []);
/** Whose notes this caller may see: own notes; Super Admin = the shop being viewed. */
async function vnScope(sb, caller, body) {
  if (caller.profile.role === 'admin') {
    const cid = String(body.client_id || '');
    if (!cid) throw new HttpError(400, 'Shop select kariye');
    return { client: cid, user: null };
  }
  return { client: String(caller.profile.client_id), user: caller.user.id };
}
async function vnCleanup(sb, scope) {
  try {
    let q = sb.from('pk_voice_notes').select('id,path').eq('client_id', scope.client).lt('created_at', new Date(Date.now() - VN_DAYS * 864e5).toISOString()).limit(30);
    if (scope.user) q = q.eq('user_id', scope.user);
    const { data } = await q;
    if (data && data.length) {
      await sb.storage.from(VN_BUCKET).remove(data.map((r) => r.path));
      await sb.from('pk_voice_notes').delete().in('id', data.map((r) => r.id));
    }
  } catch (e) { /* housekeeping never blocks */ }
}
async function vnSave(sb, caller, client, buf, mime, body, transcript) {
  const scope = { client: String(client.id), user: caller.user.id };
  const id = crypto.randomUUID();
  const path = `${scope.client}/${scope.user}/${id}.${EXT[mime] || 'webm'}`;
  const meta = body.note || {};
  try {
    const up = await sb.storage.from(VN_BUCKET).upload(path, buf, { contentType: mime, upsert: false });
    if (up.error) throw up.error;
    const row = { id, client_id: scope.client, user_id: scope.user, login_id: String(caller.profile.login_id || '').slice(0, 80), path, mime, bytes: buf.length,
      duration_ms: Math.max(0, Math.min(600000, Math.round(Number(meta.dur) || 0))), peaks: peaksOk(meta.peaks), transcript: transcript || null };
    const ins = await sb.from('pk_voice_notes').insert(row);
    if (ins.error) { await sb.storage.from(VN_BUCKET).remove([path]); throw ins.error; }
    await vnCleanup(sb, scope);
    return { id, dur: row.duration_ms, peaks: row.peaks, at: new Date().toISOString(), login: row.login_id };
  } catch (e) {
    return { error: vnMissing(e) ? 'Voice notes save karne ke liye Super Admin supabase/v10-upgrade.sql chalaye' : `Voice note save nahi hua: ${String(e.message || e).slice(0, 120)}` };
  }
}
async function vnAction(sb, caller, body) {
  const scope = await vnScope(sb, caller, body);
  const own = (q) => { q = q.eq('client_id', scope.client); return scope.user ? q.eq('user_id', scope.user) : q; };
  if (body.action === 'voice_list') {
    const since = new Date(Date.now() - VN_DAYS * 864e5).toISOString();
    const { data, error } = await own(sb.from('pk_voice_notes').select('id,login_id,duration_ms,peaks,transcript,created_at')).gte('created_at', since).order('created_at', { ascending: false }).limit(40);
    if (error) { if (vnMissing(error)) return { notes: [], setup: false }; throw new HttpError(500, error.message); }
    return { notes: (data || []).reverse().map((r) => ({ id: r.id, dur: r.duration_ms, peaks: r.peaks || [], transcript: r.transcript || '', at: r.created_at, login: r.login_id })) };
  }
  const id = String(body.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, 'Voice note nahi mila');
  const { data: row, error } = await own(sb.from('pk_voice_notes').select('id,path')).eq('id', id).maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!row) throw new HttpError(404, 'Yeh voice note nahi mila (30 din se purana ho kar hat gaya hoga)');
  if (body.action === 'voice_get') {
    const { data, error: e2 } = await sb.storage.from(VN_BUCKET).createSignedUrl(row.path, 300);
    if (e2 || !data) throw new HttpError(500, (e2 && e2.message) || 'Link nahi bana');
    return { url: data.signedUrl };
  }
  if (body.action === 'voice_delete') {
    await sb.storage.from(VN_BUCKET).remove([row.path]);
    await sb.from('pk_voice_notes').delete().eq('id', id);
    return { ok: true };
  }
  throw new HttpError(400, 'Unknown action');
}

/** v10.2: save a voice note only when it is SENT (with the words already understood) — no AI call, no charge. */
async function vnSaveSent(caller, body) {
  const data = String(body.audioBase64 || '').replace(/^data:[^,]*,/, '').replace(/\s/g, '');
  if (!data || data.length > MAX_B64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new HttpError(400, 'Audio data kharab hai — dobara record kariye');
  const base = String(body.mimeType || '').toLowerCase().split(';')[0].trim();
  const mime = MIME_OK[base];
  if (!mime) throw Object.assign(new HttpError(415, `Audio format ${base || '(unknown)'} support nahi hai`), { code: 'AUDIO_FORMAT' });
  const sb = serviceClient();
  const client = await resolveShop(sb, caller, body);
  const note = await vnSave(sb, caller, client, Buffer.from(data, 'base64'), mime === 'audio/mp3' ? 'audio/mpeg' : mime, body, clip(body.transcript, 500));
  if (note.error) throw Object.assign(new HttpError(503, note.error), { code: 'VN_SAVE' });
  return { note };
}

export default handler(async (req, body) => {
  const caller = await getCaller(req);
  if (['voice_list', 'voice_get', 'voice_delete'].includes(body.action)) return vnAction(serviceClient(), caller, body);
  if (body.action === 'voice_save') return vnSaveSent(caller, body);
  if (!geminiKey()) {
    throw Object.assign(new HttpError(501, 'Voice ke liye Gemini AI chahiye — Super Admin: Vercel → Settings → Environment Variables mein GEMINI_API_KEY daal kar Redeploy kariye. Tab tak likhkar bhejiye.'), { code: 'NO_AI' });
  }

  const data = String(body.audioBase64 || '').replace(/^data:[^,]*,/, '').replace(/\s/g, '');
  if (!data) throw new HttpError(400, 'Audio nahi mila — mic dabakar dobara boliye');
  if (data.length > MAX_B64) throw new HttpError(413, 'Recording bahut lambi hai — 45 second tak boliye');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new HttpError(400, 'Audio data kharab hai — dobara record kariye');
  const base = String(body.mimeType || '').toLowerCase().split(';')[0].trim();
  const mime = MIME_OK[base];
  if (!mime) throw Object.assign(new HttpError(415, `Audio format ${base || '(unknown)'} support nahi hai`), { code: 'AUDIO_FORMAT' });
  const lang = body.lang === 'en-IN' ? 'en-IN' : 'hi-IN';

  const sb = serviceClient();
  // Speed: shop check + name lists in one parallel round trip
  const cid = caller.profile.role === 'admin' ? body.client_id : caller.profile.client_id;
  const known = cid !== undefined && cid !== null && cid !== '';
  const [client, wh, it, pa] = await Promise.all([
    resolveShop(sb, caller, body),
    known ? sb.from('warehouses').select('name').eq('client_id', cid).limit(100) : { data: [] },
    known ? sb.from('items').select('name').eq('client_id', cid).limit(400) : { data: [] },
    known ? sb.from('parties').select('name').eq('client_id', cid).limit(400) : { data: [] },
  ]);
  const wallet = walletOf(caller, client);            // empty wallet → mic stops too (same as before)
  const vw = walletOf(caller, client, 'transcribe');   // v14: voice → text charged only when the Super Admin switched it ON for this shop
  if (client.ai_enabled === false) throw aiOffError();      // v8: AI chat + mic switched off for this shop
  if (wallet.empty) throw walletEmptyError(wallet);
  for (const r of [wh, it, pa]) if (r.error) throw new HttpError(500, r.error.message);
  const uniq = (rows, n) => [...new Set((rows || []).map((x) => clip(x.name, n)).filter(Boolean))];
  const ctx = { shop: clip(client.business_name, 80), items: uniq(it.data, 60), parties: uniq(pa.data, 50), warehouses: uniq(wh.data, 40) };

  let json, model;
  try {
    ({ json, model } = await geminiGenerate({
      contents: [{ role: 'user', parts: [{ text: prompt(ctx, lang) }, { inline_data: { mime_type: mime, data } }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 2048 },     // v11.4: room for any thinking + the full sentence
    }, { timeoutMs: 25000 }));
    const who = `${(caller.profile.display_name || '').trim() || caller.profile.login_id}${caller.profile.role === 'staff' ? ' (staff)' : caller.profile.role === 'admin' ? ' (admin)' : ''}`;
    const usage = await logUsage(serviceClient(), { clientId: client.id, userId: caller.user.id, userName: who, note: 'Voice → text', kind: 'transcribe', model, json, free: caller.profile.role === 'admin' || !vw.charged });
    if (vw.charged && vw.v14) await chargeTokens(serviceClient(), { client, caller, kind: 'transcribe', usage, note: 'AI voice → text', meta: { model } });
  } catch (e) {
    const msg = String(e.message || e);
    if (/api key|permission|unauthori[sz]ed|forbidden/i.test(msg) || e.status === 401 || e.status === 403) {
      throw Object.assign(new HttpError(502, `Gemini ne key reject ki: ${msg} — Vercel mein GEMINI_API_KEY check kariye`), { code: 'AI_KEY' });
    }
    if (e.status === 400 && mime !== 'audio/wav') {
      // Usually an audio format Gemini does not accept → the browser converts to WAV and retries once
      throw Object.assign(new HttpError(415, `Gemini ne ${mime} audio nahi liya (${msg})`), { code: 'AUDIO_FORMAT' });
    }
    throw Object.assign(new HttpError(502, `Voice samajhne mein dikkat: ${msg}`), { code: 'AI_FAIL' });
  }

  const cand = json && json.candidates && json.candidates[0];
  if (!cand && json && json.promptFeedback && json.promptFeedback.blockReason) throw new HttpError(422, 'Yeh recording process nahi ho saki — dobara boliye');
  // v11.4: thought parts are not the transcript
  let text = ((cand && cand.content && cand.content.parts) || []).filter((p) => !p.thought).map((p) => p.text || '').join(' ');
  text = clip(text.replace(/^\s*(transcript|transcription)\s*:\s*/i, '').replace(/^["'“”]+|["'“”]+$/g, ''), 500);
  if (!text || text.includes(EMPTY)) text = '';
  if (body.save) {                                    // v10: keep the recording as a voice note (best effort)
    const note = await vnSave(sb, caller, client, Buffer.from(data, 'base64'), mime === 'audio/mp3' ? 'audio/mpeg' : mime, body, text);
    return { transcript: text, lang, note };
  }
  return { transcript: text, lang };
});
