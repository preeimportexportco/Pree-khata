/* =====================================================================
   Pree Khata — speak.js  (v8) · AI Speaking (voice replies)
   • Uses the browser's own Hindi voice (speechSynthesis, hi-IN) — free, no extra API key
   • Super Admin: master ON/OFF + charge per spoken reply (+ GST) — global default, per client
     own charge and per client ON/OFF (Super Admin → AI). Each spoken reply is charged from the
     shop's AI wallet through /api/ai-chat {action:'speak'}; Super Admin's own use is free.
   • Clients / staff: speaker ON/OFF button in the chat bar (muted = nothing spoken, nothing charged)
   • Wallet ₹0 → speaking stops with a recharge notice
   • Hindi greeting after login (unlocked on the Login button click so phones allow audio)
   ===================================================================== */
(function (PK) {
  'use strict';
  const V = (PK.voice = {});
  const synth = () => (typeof window !== 'undefined' && window.speechSynthesis && window.SpeechSynthesisUtterance ? window.speechSynthesis : null);
  V.DEFAULT_GREETING = 'Namaste {name}! Aap kya jaanna chahenge ya kya karna chahte hain?';
  let stopped = '';            // reason speaking was stopped for this page (wallet empty / switched off)

  /** settings: app_settings (master, default charge, GST, greeting) + this shop's row */
  V.cfg = () => {
    const s = PK.state.speak || {}, c = PK.client ? PK.client() : null;
    const rate = c && c.speak_rate !== undefined && c.speak_rate !== null && c.speak_rate !== '' ? Number(c.speak_rate) : Number(s.rate ?? 0.05);
    const gst = Number(s.gst ?? 18);
    const voice = String(s.voice || 'device'), premium = voice.startsWith('sarvam:');   // v48: Super Admin picks the voice
    const own = c && c.speak_rate !== undefined && c.speak_rate !== null && c.speak_rate !== '' ? Number(c.speak_rate) : null;
    const r = premium ? (own ?? Number(s.premiumRate ?? 0.10)) : rate;   // v66: the shop's own fee, for the natural voice too
    return { master: !!s.enabled, shopOn: !!c && c.speak_enabled !== false, rate: r, gst, fee: Math.round(r * (1 + gst / 100) * 10000) / 10000, greeting: s.greeting || '', shop: c, voice, premium };
  };
  V.supported = () => !!synth();
  /** Speaking can be used in the chat now (master ON + shop ON + browser can speak) */
  V.available = () => { const k = V.cfg(); return V.supported() && k.master && k.shopOn && !!PK.state.profile; };
  const muteKey = () => `pk-speak-off-${(PK.state.profile && PK.state.profile.user_id) || (PK.state.session && PK.state.session.user && PK.state.session.user.id) || 'x'}`;
  V.muted = () => { try { return localStorage.getItem(muteKey()) === '1'; } catch (e) { return false; } };
  V.setMuted = (on) => { try { localStorage.setItem(muteKey(), on ? '1' : '0'); } catch (e) { /* storage blocked */ } if (on) V.stop(); PK.emit('voice:changed'); };
  V.on = () => V.available() && !V.muted() && !stopped;
  V.stoppedReason = () => stopped;
  let player = null;   // v48: one <audio> for Sarvam voices (unlocked by the login tap)
  const audioEl = () => { if (!player && typeof Audio !== 'undefined') player = new Audio(); return player; };
  V.stop = () => { const s = synth(); if (s) { try { s.cancel(); } catch (e) { /* ignore */ } } if (player) { try { player.pause(); } catch (e) { /* ignore */ } } };
  const playB64 = (b64, mime = 'audio/wav') => { const a = audioEl(); if (!a) return false; V.stop(); a.src = `data:${mime};base64,${b64}`; a.play().catch(() => {}); return true; };

  /* v66: a sentence already spoken in this voice is kept on the phone → played again for free (no server call, no charge) */
  const TC = 'pk-tts-v1', TMAX = 250;
  const hash = (str) => { let h1 = 0x811c9dc5, h2 = 0x1000193; for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519); } return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`; };
  const tUrl = (voice, text) => `${location.origin}/__pk-tts/${encodeURIComponent(voice)}/${hash(text)}`;
  async function tGet(voice, text) {
    try { if (!window.caches) return null; const c = await caches.open(TC), r = await c.match(tUrl(voice, text)); if (!r) return null; const j = await r.json(); return j && j.t === text && j.a ? j : null; } catch (e) { return null; }
  }
  async function tPut(voice, text, audio, mime) {
    try {
      if (!window.caches || !audio || audio.length > 600000) return;
      const c = await caches.open(TC);
      await c.put(tUrl(voice, text), new Response(JSON.stringify({ t: text, a: audio, m: mime }), { headers: { 'Content-Type': 'application/json' } }));
      const keys = await c.keys(); for (let i = 0; i < keys.length - TMAX; i++) await c.delete(keys[i]);   // oldest first
    } catch (e) { /* storage full / private mode → just no cache */ }
  }
  /** the natural voice is paid per character → speak the first sentences only (~240 letters) */
  const short = (t, n = 240) => { if (t.length <= n) return t; const cut = t.slice(0, n), i = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '), cut.lastIndexOf('। ')); return i > 60 ? cut.slice(0, i + 1) : `${cut.replace(/\s+\S*$/, '')}…`; };

  /* ---------- voice ---------- */
  let voice = null;
  const pickVoice = () => {
    const s = synth(); if (!s) return null;
    const vs = s.getVoices() || [];
    // v47: a male Hindi voice first when the phone / PC has one (Edge: Madhur, Hemant…) — the replies are written as a man speaks
    const hi = vs.filter((v) => /^hi/i.test(v.lang));
    voice = hi.find((v) => MALE.test(v.name) && /natural|online|neural/i.test(v.name)) || hi.find((v) => MALE.test(v.name))
      || hi.find((v) => /google/i.test(v.name)) || hi[0] || vs.find((v) => /en[-_]IN/i.test(v.lang)) || null;
    return voice;
  };
  const MALE = /madhur|hemant|prabhat|ravi|arjun|aarav|male|\bman\b/i;
  /** v47: most phones only have a woman's Hindi voice → say "kar dungi", not "kar dunga" (screen text stays as it is) */
  const fem = (t) => t
    .replace(/\b(\w+)(unga|oonga)\b/gi, (m, a, b) => a + (b.toLowerCase() === 'unga' ? 'ungi' : 'oongi'))
    .replace(/\b(sakta|raha|gaya|chuka|chahta|deta|karta|leta|samjha|bola|aaya|bataata|batata|dekhta|sunta)\s+(hoon|hun|hu|tha)\b/gi, (m, v, h) => `${{ gaya: 'gayi', samjha: 'samjhi', bola: 'boli', aaya: 'aayi' }[v.toLowerCase()] || v.replace(/a$/i, 'i')} ${h}`);
  V.voiceIsMale = () => !!(voice && MALE.test(voice.name));
  if (synth()) { pickVoice(); try { synth().addEventListener('voiceschanged', pickVoice); } catch (e) { synth().onvoiceschanged = pickVoice; } }

  /** Call inside a click (Login button): mobile browsers only allow speech that starts from a tap. */
  V.unlock = () => {
    const s = synth(); if (!s) return;
    try { s.cancel(); const u = new window.SpeechSynthesisUtterance(' '); u.volume = 0; u.lang = 'hi-IN'; s.speak(u); if (s.resume) s.resume(); } catch (e) { /* ignore */ }
    pickVoice();
    try { const a = audioEl(); if (a) { a.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='; a.play().catch(() => {}); } } catch (e) { /* ignore */ }
  };

  /** Text → something pleasant to hear: no emojis / symbols, ₹ → rupaye, short. */
  V.clean = (text) => {
    let t = String(text || '').replace(/<[^>]+>/g, ' ');
    t = t.replace(/₹\s*([\d,]+(?:\.\d+)?)/g, (m, n) => `${n.replace(/,/g, '')} rupaye`).replace(/(\d),(\d{2,3})/g, '$1$2');
    t = t.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, ' ');
    t = t.replace(/[•·|→←↑✓✔✕✗"“”*_#]/g, ' ').replace(/\s*\n+\s*/g, '. ').replace(/\s+/g, ' ').replace(/(\.\s*){2,}/g, '. ').trim();
    if (t.length > 320) { const cut = t.slice(0, 320); const i = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? ')); t = i > 120 ? cut.slice(0, i + 1) : `${cut}…`; }
    return t;
  };

  const utter = (text) => {
    const s = synth(); if (!s || !text) return;
    const u = new window.SpeechSynthesisUtterance(voice && MALE.test(voice.name) ? text : fem(text));
    u.lang = (voice && voice.lang) || 'hi-IN'; if (voice) u.voice = voice;
    u.rate = 1; u.pitch = 1;
    try { s.cancel(); s.speak(u); if (s.resume) s.resume(); } catch (e) { /* ignore */ }
  };
  const notice = (msg) => PK.emit('voice:notice', msg);

  /**
   * Speaks one reply. charge=true → the speaking fee is taken from the shop's wallet (in parallel,
   * so the voice starts at once; if the wallet is empty the voice is stopped).
   */
  V.say = async (text, { charge = true } = {}) => {
    const t = V.clean(text);
    if (!t || !V.on()) return false;
    const k = V.cfg(), admin = PK.isAdmin && PK.isAdmin();
    if (charge && !admin && k.fee > 0 && k.shop && k.shop.wallet_balance !== undefined && Number(k.shop.wallet_balance) < k.fee) {
      stopped = 'wallet'; notice('🔇 AI wallet mein balance khatam — bolna band. Recharge ke liye Pree Khata team se sampark kariye.'); PK.emit('voice:changed'); return false;
    }
    if (k.premium) {   // v48: natural Sarvam voice — the server makes the audio and charges once
      try {
        const g = (V.VOICES.find((x) => x[0] === k.voice) || [])[2];
        const say = short(g === 'f' ? fem(t) : t);
        const hit = await tGet(k.voice, say);
        if (hit) {   // v66: spoken before → no Sarvam cost · v71: the reply fee still applies when the Super Admin keeps "repeat par bhi fee" on
          playB64(hit.a, hit.m || 'audio/wav');
          if (charge && !admin && k.shop) PK.api('ai-chat', { action: 'speak', voice: k.voice, client_id: String(k.shop.id), text: say, charge_only: true }).then((r) => {
            if (r && r.balance !== null && r.balance !== undefined && PK.updateClientLocal) PK.updateClientLocal(k.shop.id, { wallet_balance: r.balance });
          }, (e) => { if (e && e.code === 'WALLET_EMPTY') { stopped = 'wallet'; if (PK.updateClientLocal) PK.updateClientLocal(k.shop.id, { wallet_balance: 0 }); notice(`🔇 ${e.message}`); PK.emit('voice:changed'); } });
          return true;
        }
        const r = await PK.api('ai-chat', { action: 'speak', voice: k.voice, client_id: k.shop ? String(k.shop.id) : undefined, text: say, greet: charge ? undefined : true });
        if (r && r.audio) {
          playB64(r.audio, r.mime || 'audio/wav'); tPut(k.voice, say, r.audio, r.mime || 'audio/wav');
          if (r.balance !== null && r.balance !== undefined && k.shop && PK.updateClientLocal) PK.updateClientLocal(k.shop.id, { wallet_balance: r.balance });
          return true;
        }
        // no Sarvam key / Sarvam down → phone voice (normal charge below)
      } catch (e) {
        if (e.code === 'WALLET_EMPTY') { stopped = 'wallet'; if (k.shop && PK.updateClientLocal) PK.updateClientLocal(k.shop.id, { wallet_balance: 0 }); notice(`🔇 ${e.message}`); PK.emit('voice:changed'); return false; }
        if (e.code === 'SPEAK_OFF') { stopped = 'off'; notice(`🔇 ${e.message}`); PK.emit('voice:changed'); return false; }
      }
    }
    utter(t);
    if (!charge || admin) return true;
    try {
      const r = await PK.api('ai-chat', { action: 'speak', client_id: String(k.shop.id), text: t.slice(0, 120) });
      if (r && r.balance !== null && r.balance !== undefined && PK.updateClientLocal) PK.updateClientLocal(k.shop.id, { wallet_balance: r.balance });
      return true;
    } catch (e) {
      V.stop();
      if (e.code === 'WALLET_EMPTY') { stopped = 'wallet'; if (PK.updateClientLocal) PK.updateClientLocal(k.shop.id, { wallet_balance: 0 }); notice(`🔇 ${e.message}`); }
      else if (e.code === 'SPEAK_OFF' || e.code === 'NO_SPEAK') { stopped = 'off'; notice(`🔇 ${e.message}`); }
      PK.emit('voice:changed');
      return false;
    }
  };

  /* ---------- Hindi greeting after login ---------- */
  const GKEY = 'pk-greet';
  V.armGreeting = () => { try { sessionStorage.setItem(GKEY, '1'); } catch (e) { /* ignore */ } };
  V.greetingText = (tpl) => {
    const p = PK.state.profile || {}, c = PK.client ? PK.client() : null;
    const name = String(p.display_name || '').trim() || (c && c.owner_name) || p.login_id || '';
    return String(tpl || V.cfg().greeting || V.DEFAULT_GREETING).replace(/\{name\}/g, name || (c ? c.business_name : '')).replace(/\{shop\}/g, c ? c.business_name : '').replace(/\s+!/g, '!');
  };
  /** Once, right after a Login click, for clients and staff (free — not a chat reply). */
  V.greetOnce = () => {
    let armed = false; try { armed = sessionStorage.getItem(GKEY) === '1'; sessionStorage.removeItem(GKEY); } catch (e) { armed = false; }
    if (!armed || PK.isAdmin() || !V.on()) return false;
    setTimeout(() => { if (V.cfg().premium) V.say(V.greetingText(), { charge: false }); else utter(V.clean(V.greetingText())); }, 250);
    return true;
  };
  /** Super Admin preview (free) */
  V.preview = async (text, voice) => {
    const v = voice || V.cfg().voice;
    if (String(v).startsWith('sarvam:')) {
      try { const g = (V.VOICES.find((x) => x[0] === v) || [])[2]; const r = await PK.api('ai-chat', { action: 'speak', voice: v, preview: true, text: (g === 'f' ? fem(V.clean(text)) : V.clean(text)).slice(0, 300) }); if (r && r.audio) { audioEl(); playB64(r.audio, r.mime || 'audio/wav'); return; } PK.toast(r && r.error ? `${r.error} — phone ki awaaz se suna rahe hain` : 'Sarvam awaaz nahi chali', 'warn'); }
      catch (e) { PK.toast(e.message, 'error'); return; }
    }
    if (!synth()) return PK.toast('Is browser mein bolne ki suvidha (speech) nahi hai', 'warn'); pickVoice(); utter(V.clean(text));
  };
  /** v48: voices the Super Admin can pick (Sarvam Bulbul v3) */
  V.VOICES = [['device', 'Phone / computer ki apni awaaz', 'free'],
    ['sarvam:shubh', 'Shubh — aadmi (male)', 'm'], ['sarvam:aditya', 'Aditya — aadmi (male)', 'm'], ['sarvam:rahul', 'Rahul — aadmi (male)', 'm'], ['sarvam:kabir', 'Kabir — aadmi (male)', 'm'], ['sarvam:amit', 'Amit — aadmi (male)', 'm'], ['sarvam:varun', 'Varun — aadmi (male)', 'm'],
    ['sarvam:priya', 'Priya — mahila (female)', 'f'], ['sarvam:neha', 'Neha — mahila (female)', 'f'], ['sarvam:simran', 'Simran — mahila (female)', 'f'], ['sarvam:ishita', 'Ishita — mahila (female)', 'f'], ['sarvam:shreya', 'Shreya — mahila (female)', 'f'], ['sarvam:kavya', 'Kavya — mahila (female)', 'f']];
})(window.PK);
