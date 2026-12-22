/* =====================================================================
   Pree Khata — voicenote.js (v10): WhatsApp-style voice notes in the chat.
   Bubble = photo-style initials + mic badge · ▶ / ❚❚ · waveform (tap to jump) · 0:02 · 1× / 1.5× / 2× · ✓✓
   One player for the whole page, so a chat re-draw never stops the sound.
   Saved notes are fetched through a 5-minute private link and played from memory (blob:),
   so nothing needs to be allowed beyond the site's Content-Security-Policy.
   ===================================================================== */
(function (PK) {
  'use strict';
  if (!PK) return;
  const esc = (PK.u && PK.u.esc) || ((s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const V = (PK.vnote = {});
  const BARS = 36, SPEEDS = [1, 1.5, 2];
  let audio = null, cur = null, raf = 0, speed = 1;
  const urls = {};            // note key → blob: URL
  const notes = {};           // note key → note (for the player)

  const fmt = (ms) => { const s = Math.max(0, Math.round((Number(ms) || 0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  V.fmt = fmt;
  V.key = (n) => n.id || n.lid;
  /** Downsamples the live recording levels (0–1) to the bubble's bar count. */
  V.peaks = (levels) => {
    const a = (levels || []).filter((x) => Number.isFinite(x));
    if (!a.length) return new Array(BARS).fill(0.2);
    const out = [];
    for (let i = 0; i < BARS; i++) {
      const s = Math.floor((i * a.length) / BARS), e = Math.max(s + 1, Math.floor(((i + 1) * a.length) / BARS));
      let m = 0; for (let j = s; j < e && j < a.length; j++) m = Math.max(m, a[j]);
      out.push(Math.round(Math.min(1, m) * 100) / 100);
    }
    const top = Math.max(...out, 0.01);
    return out.map((v) => Math.round(Math.max(0.08, v / top) * 100) / 100);
  };
  const initials = (s) => String(s || '').replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '🙂';

  const PLAY = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
  const PAUSE = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>';
  const LOAD = '<span class="pk-dots" aria-label="Load ho raha hai"><i></i><i></i><i></i></span>';
  const MIC = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-2.08A7 7 0 0 0 19 12z"/></svg>';

  /** Bubble content for a {kind:'voice'} chat message (the chat draws the bubble frame + time). */
  V.html = (m) => {
    const n = m.note, k = V.key(n); notes[k] = n;
    const playing = cur === k && audio && !audio.paused;
    const pk = (n.peaks && n.peaks.length ? n.peaks : new Array(BARS).fill(0.2));
    const prog = cur === k && audio && n.dur ? Math.min(1, (audio.currentTime * 1000) / n.dur) : 0;
    const me = PK.state.profile || {};
    const who = !n.login || n.login === me.login_id ? (me.display_name || me.login_id || '') : n.login;    // own note → own name
    return `<div class="flex items-center gap-2.5 w-[250px] sm:w-[290px] max-w-full" data-vn="${esc(k)}">
        <span class="relative flex-none w-11 h-11 rounded-full bg-white/25 grid place-items-center font-bold text-sm">${esc(initials(who))}
          <span class="absolute -bottom-0.5 -right-0.5 w-[18px] h-[18px] rounded-full bg-white text-wa grid place-items-center">${MIC}</span></span>
        <button type="button" data-vn-play class="flex-none w-9 h-9 rounded-full grid place-items-center hover:bg-white/15" aria-label="${playing ? 'Roko' : 'Suniye'}">${n.loading ? LOAD : playing ? PAUSE : PLAY}</button>
        <div class="flex-1 min-w-0">
          <div data-vn-wave class="relative flex items-center gap-[2px] h-8 cursor-pointer select-none" role="slider" aria-label="Voice note position" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(prog * 100)}">
            ${pk.map((v, i) => `<span data-b="${i}" class="flex-1 rounded-full ${i / pk.length < prog ? 'bg-white' : 'bg-white/45'}" style="height:${Math.round(4 + v * 24)}px"></span>`).join('')}
            <span data-vn-dot class="absolute top-1/2 -translate-y-1/2 -ml-1.5 w-3 h-3 rounded-full bg-white shadow" style="left:${(prog * 100).toFixed(1)}%"></span>
          </div>
          <div class="flex items-center justify-between text-[11px] text-blue-100 -mt-0.5">
            <span data-vn-time>${cur === k && audio ? fmt(audio.currentTime * 1000) : fmt(n.dur)}</span>
            <button type="button" data-vn-speed class="${cur === k ? '' : 'hidden'} px-1.5 rounded-full bg-white/20 font-bold">${speed}×</button>
          </div>
        </div>
      </div>
      ${n.transcript ? `<p class="text-[13px] leading-snug text-blue-50 mt-1.5 pt-1.5 border-t border-white/20 whitespace-pre-wrap">${esc(n.transcript)}</p>`
        : n.status === 'sending' ? '<p class="text-[12px] text-blue-100 mt-1">Samajh raha hoon…</p>'
        : n.err ? `<p class="text-[12px] text-amber-100 mt-1">${esc(n.err)}</p>` : ''}`;
  };
  /** ✓ = only on this phone · ✓✓ = saved (can be heard later) */
  V.ticks = (n) => (n.id ? '<span class="ml-1 text-sky-200" aria-label="Saved">✓✓</span>' : n.status === 'sending' || n.status === 'saving' ? '<span class="ml-1 opacity-70" aria-label="Save ho raha hai">🕓</span>' : '<span class="ml-1 opacity-80" aria-label="Sirf is phone par">✓</span>');

  async function src(n) {
    const k = V.key(n);
    if (urls[k]) return urls[k];
    if (n.blob) return (urls[k] = URL.createObjectURL(n.blob));
    if (!n.id) throw new Error('Yeh recording save nahi hui thi');
    const r = await PK.api('transcribe', { action: 'voice_get', id: n.id, client_id: n.client_id || (PK.client() && String(PK.client().id)) });
    const res = await fetch(r.url);
    if (!res.ok) throw new Error('Voice note load nahi hua — internet check kariye');
    return (urls[k] = URL.createObjectURL(await res.blob()));
  }
  function paint() {
    if (!cur) return;
    const el = document.querySelector(`[data-vn="${CSS.escape(cur)}"]`), n = notes[cur];
    if (!el || !n || !audio) return;
    const prog = n.dur ? Math.min(1, (audio.currentTime * 1000) / n.dur) : 0;
    const bars = el.querySelectorAll('[data-b]');
    bars.forEach((b, i) => { const on = i / bars.length < prog; b.classList.toggle('bg-white', on); b.classList.toggle('bg-white/45', !on); });
    const dot = el.querySelector('[data-vn-dot]'); if (dot) dot.style.left = `${(prog * 100).toFixed(1)}%`;
    const t = el.querySelector('[data-vn-time]'); if (t) t.textContent = fmt(audio.currentTime * 1000);
    const w = el.querySelector('[data-vn-wave]'); if (w) w.setAttribute('aria-valuenow', String(Math.round(prog * 100)));
  }
  function loop() { paint(); if (audio && !audio.paused) raf = requestAnimationFrame(loop); }
  function redraw(k) {
    const el = document.querySelector(`[data-vn="${CSS.escape(k)}"]`);
    if (!el || !notes[k]) return;
    const holder = document.createElement('div');
    holder.innerHTML = V.html({ note: notes[k] });
    el.replaceWith(holder.firstElementChild);
  }
  V.stop = () => { if (audio) { audio.pause(); } const k = cur; cur = null; cancelAnimationFrame(raf); if (k) redraw(k); };

  /** ▶ / ❚❚ — and jump to `frac` (0–1) of the note. */
  V.play = async (n, frac) => {
    const k = V.key(n);
    if (cur === k && audio && frac === undefined) {
      if (audio.paused) { await audio.play().catch(() => {}); loop(); } else audio.pause();
      return redraw(k);
    }
    if (cur && cur !== k) V.stop();
    if (PK.voice) PK.voice.stop();
    n.loading = true; redraw(k);
    try {
      const u = await src(n);
      if (!audio) {
        audio = new Audio();
        audio.addEventListener('ended', () => { const kk = cur; if (audio) audio.currentTime = 0; cur = null; cancelAnimationFrame(raf); if (kk) redraw(kk); });
        audio.addEventListener('pause', () => { if (cur) redraw(cur); });
      }
      if (audio.src !== u) audio.src = u;
      audio.playbackRate = speed;
      cur = k;
      if (frac !== undefined && n.dur) { try { audio.currentTime = (frac * n.dur) / 1000; } catch (e) { /* not seekable yet */ } }
      n.loading = false;
      await audio.play();
      redraw(k); loop();
    } catch (e) {
      n.loading = false; cur = null; redraw(k);
      PK.toast(/NotSupported|no supported source|DEMUXER/i.test(String(e && (e.name + e.message))) ? 'Is phone par yeh audio format nahi chal saka' : (e.message || 'Voice note nahi chala'), 'error');
    }
  };
  V.isPlaying = (n) => cur === V.key(n) && audio && !audio.paused;
  /** Deleted before sending → free the memory copy. */
  V.forget = (n) => { const k = V.key(n); if (urls[k]) { try { URL.revokeObjectURL(urls[k]); } catch (e) { /* ignore */ } delete urls[k]; } delete notes[k]; };
  V.toggleSpeed = () => { speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; if (audio) audio.playbackRate = speed; if (cur) redraw(cur); };

  /** One click handler on the chat list (works after every re-draw). */
  V.attach = (root) => {
    if (!root || root.__vn) return; root.__vn = true;
    root.addEventListener('click', (e) => {
      const box = e.target.closest('[data-vn]'); if (!box) return;
      const n = notes[box.dataset.vn]; if (!n) return;
      if (e.target.closest('[data-vn-speed]')) return V.toggleSpeed();
      if (e.target.closest('[data-vn-play]')) return V.play(n);
      const w = e.target.closest('[data-vn-wave]');
      if (w) { const r = w.getBoundingClientRect(); V.play(n, Math.max(0, Math.min(0.999, (e.clientX - r.left) / Math.max(1, r.width)))); }
    });
  };
  /** Saved notes of this person in this shop (Super Admin: the shop being viewed), oldest first. */
  V.list = async (clientId) => {
    try { const r = await PK.api('transcribe', { action: 'voice_list', client_id: String(clientId) }); return (r.notes || []).map((n) => ({ ...n, client_id: String(clientId) })); }
    catch (e) { return []; }
  };
})(window.PK);
