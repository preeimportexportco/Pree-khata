// POST /api/transcribe — turns a short mic recording into text with Gemini (server-side key).
// body: { audioBase64, mimeType, lang: 'hi-IN' | 'en-IN', client_id }
// → { transcript }   ('' when nothing clear was spoken)
//
// The active shop's item / party / godown names are sent with the audio so Gemini spells them
// exactly as saved. Scoping is the same as /api/ai-chat: Super Admin must send client_id (the shop
// being viewed); shop owners and staff are always limited to their own shop.
import { handler, getCaller, serviceClient, HttpError } from './_lib/common.js';
import { geminiGenerate, geminiKey } from './_lib/gemini.js';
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

export default handler(async (req, body) => {
  const caller = await getCaller(req);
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
  const wallet = walletOf(caller, client);            // voice → text is free; the command it becomes is charged in /api/ai-chat
  if (client.ai_enabled === false) throw aiOffError();      // v8: AI chat + mic switched off for this shop
  if (wallet.empty) throw walletEmptyError(wallet);
  for (const r of [wh, it, pa]) if (r.error) throw new HttpError(500, r.error.message);
  const uniq = (rows, n) => [...new Set((rows || []).map((x) => clip(x.name, n)).filter(Boolean))];
  const ctx = { shop: clip(client.business_name, 80), items: uniq(it.data, 60), parties: uniq(pa.data, 50), warehouses: uniq(wh.data, 40) };

  let json;
  try {
    ({ json } = await geminiGenerate({
      contents: [{ role: 'user', parts: [{ text: prompt(ctx, lang) }, { inline_data: { mime_type: mime, data } }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 400 },
    }, { timeoutMs: 25000 }));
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
  let text = ((cand && cand.content && cand.content.parts) || []).map((p) => p.text || '').join(' ');
  text = clip(text.replace(/^\s*(transcript|transcription)\s*:\s*/i, '').replace(/^["'“”]+|["'“”]+$/g, ''), 500);
  if (!text || text.includes(EMPTY)) text = '';
  return { transcript: text, lang };
});
