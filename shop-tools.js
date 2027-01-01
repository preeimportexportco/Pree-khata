/* =====================================================================
   Pree Khata — shop-tools.js (v11.3) · loaded after config.js + pk-security.js
   config.js is not changed — this file wraps two of its functions:
   1. GST ON/OFF switch for the SHOP OWNER (sidebar, under "Your shop").
      Saved through pk_set_my_gst() — the database lets an owner change only
      his own shop's GST and nothing else. Staff see the status only.
   2. Shop load self-heal: if the shop list comes back without the user's own
      shop right after login (login registration still finishing), the app
      re-checks the login and loads again, instead of showing "Account band hai".
   ===================================================================== */
(function (PK) {
  'use strict';
  if (!PK || !PK.sb) return;
  const esc = (s) => PK.u.esc(s);

  /* ---------- 1. GST switch for the owner ---------- */
  const origChrome = PK.renderChrome;
  PK.renderChrome = (...a) => {
    const r = origChrome.apply(PK, a);
    try { drawGst(); } catch (e) { /* never break the chrome */ }
    return r;
  };
  function drawGst() {
    const box = document.getElementById('side-shop'), c = PK.client && PK.client();
    if (!box || !c || PK.isAdmin()) return;            // Super Admin keeps the orange "GST ON" bar switch
    const on = !!c.gst_enabled, owner = PK.isOwner();
    box.insertAdjacentHTML('beforeend', `<div class="mt-3 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2" data-own-gst-row>
      <div class="min-w-0 mr-auto"><div class="text-sm font-semibold">GST ${on ? 'ON' : 'OFF'}</div><div class="text-[11px] text-slate-500">${owner ? 'Naye bills par GST' : 'Sirf owner badal sakta hai'}</div></div>
      ${owner ? `<button type="button" id="own-gst" role="switch" aria-checked="${on}" aria-label="GST ${on ? 'band karein' : 'chalu karein'}" class="flex-none w-12 h-7 rounded-full relative ${on ? 'bg-wa' : 'bg-slate-300'}"><span class="absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${on ? 'left-6' : 'left-1'}"></span></button>` : ''}
    </div>`);
    const b = document.getElementById('own-gst');
    if (b) b.onclick = () => ask(c);
  }
  function ask(c) {
    const turnOn = !c.gst_enabled;
    const m = PK.modal({ title: turnOn ? 'GST chalu karein?' : 'GST band karein?', body: `<div class="space-y-3 text-sm">
      <p>${turnOn ? 'Ab se naye bills mein <b>GST</b> lagega (har item ka GST %).' : 'Ab se naye bills <b>bina GST</b> ke banenge.'}</p>
      <p class="text-slate-600">Pehle bane bills nahi badlenge. Baad mein kabhi bhi wapas badal sakte hain.</p>
      <p data-err class="text-red-700 hidden"></p>
      <button type="button" data-ok class="${PK.cls.btn} w-full ${turnOn ? 'bg-wa text-white hover:bg-wa-dark' : 'bg-slate-800 text-white'}">${turnOn ? 'Haan, GST ON' : 'Haan, GST OFF'}</button></div>` });
    m.el.querySelector('[data-ok]').onclick = async (e) => {
      e.target.disabled = true;
      const er = m.el.querySelector('[data-err]');
      try {
        const { data, error } = await PK.sb.rpc('pk_set_my_gst', { p_on: turnOn });
        if (error) throw new Error(/pk_set_my_gst|does not exist|schema cache/i.test(error.message) ? 'Abhi yeh option chalu nahi hua — Pree Khata team se sampark kariye.' : error.message);
        PK.updateClientLocal(c.id, { gst_enabled: !!(data && data.gst_enabled) });
        m.close(); PK.toast(`GST ${data && data.gst_enabled ? 'ON' : 'OFF'} — naye bills par lagu`);
        PK.renderChrome(); if (PK.rerender) PK.rerender();
      } catch (x) { e.target.disabled = false; er.textContent = x.message; er.classList.remove('hidden'); }
    };
  }

  /* ---------- 2. own shop missing right after login → re-check and load again ---------- */
  const origStart = PK.startApp;
  PK.startApp = async (...a) => {
    const r = await origStart.apply(PK, a);
    try { await heal(); } catch (e) { /* keep config.js's own message */ }
    return r;
  };
  const ownLoaded = (p) => (PK.state.clients || []).some((c) => String(c.id) === String(p.client_id));
  async function heal() {
    const p = PK.state.profile;
    if (!p || PK.isAdmin() || !p.client_id || ownLoaded(p)) return;
    if (PK.planDays && await PK.planDays.pausedScreen(true)) return;      // v17: plan days over → say so (no retries)
    for (let i = 1; i <= 3 && PK.state.profile === p; i++) {
      await new Promise((res) => setTimeout(res, 700 * i));
      try { if (PK.sec && PK.sec.ensure) await PK.sec.ensure(); await PK.loadClients(); } catch (e) { /* try again */ }
      if (ownLoaded(p)) {
        await PK.setClient(p.client_id, { rerender: false });
        PK.renderChrome();
        const want = location.hash.slice(1);
        PK.show(want && want !== 'admin' ? want : 'bot');
        return;
      }
    }
    // still nothing: the shop really is closed (Suspended) — or the network failed. Offer a retry.
    const v = document.getElementById('view');
    if (v && /Account band hai/.test(v.textContent) && !v.querySelector('[data-pk-retry]')) {
      v.querySelector('p').insertAdjacentHTML('afterend', `<button type="button" data-pk-retry class="${PK.cls.btn} mt-4 bg-wa text-white hover:bg-wa-dark">↻ Dobara try kariye</button>`);
      v.querySelector('[data-pk-retry]').onclick = () => location.reload();
    }
  }

  /* ---------- 3. v11.4: a tab left open after an update → "Naya update aaya hai · ↻ Reload" ---------- */
  const mine = String(window.PK_BUILD || '');
  let shown = false, lastCheck = 0;
  const T0 = Date.now();
  // v41: the app checks right away on open and every time it comes back to the screen.
  // Just opened and nothing typed yet → it reloads by itself (once), so the new version shows at once.
  // v60: never reload by itself once the person has touched / typed anything (a bill being made must not vanish)
  let touched = false;
  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => window.addEventListener(ev, () => { touched = true; }, { capture: true, passive: true }));
  const busy = () => { const i = document.getElementById('wb-input'); return touched || !!(i && i.value.trim()) || !!document.querySelector('.fixed [role="dialog"], [data-modal], #modal-root .modal-wrap'); };
  /* v60: the server names its app copy "pk-app-<build>-vps" — look for both names. Before, the check never matched on
     the VPS, so every update waited 25 s and then reloaded the page in the middle of work. */
  const hasBuild = async (b) => { try { return (await caches.keys()).some((k) => k === `pk-app-${b}` || k.startsWith(`pk-app-${b}-`)); } catch (e) { return true; } };
  /** reload only once the new version is downloaded on the phone (else the old copy would open again) */
  async function reloadFresh(build, auto) {
    const sw = navigator.serviceWorker;
    try {
      const r = sw && sw.controller ? await sw.getRegistration() : null;
      // ready = the new copy is on the phone AND its worker has taken over (no install still running)
      const ready = async () => (await hasBuild(build)) && !(r && (r.installing || r.waiting));
      if (r && !(await ready())) {
        r.update().catch(() => {});
        await new Promise((ok) => {   // at most 12 s
          let done = false; const fin = () => { if (!done) { done = true; clearInterval(t); ok(); } };
          sw.addEventListener('controllerchange', fin, { once: true });
          const t = setInterval(async () => { if (await ready()) fin(); }, 400);
          setTimeout(fin, 12000);
        });
      }
    } catch (e) { /* no cache API — plain reload */ }
    if (auto && busy()) { fresh = build; banner(); return; }   // v60: started typing while it got ready → ask instead
    location.reload();
  }
  let fresh = '';
  async function checkUpdate(force) {
    if (shown || !mine || (!force && Date.now() - lastCheck < 15000)) return;
    lastCheck = Date.now();
    try {
      if (navigator.serviceWorker) navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {});
      const t = await (await fetch(`pk-build.js?ts=${Date.now()}`, { cache: 'no-store' })).text();
      const m = t.match(/PK_BUILD\s*=\s*'([^']+)'/);
      if (m && m[1] !== mine) {
        let tried = ''; try { tried = sessionStorage.getItem('pk.autoreload') || ''; } catch (e) { /* storage off */ }
        if (Date.now() - T0 < 45000 && !busy() && tried !== m[1]) { try { sessionStorage.setItem('pk.autoreload', m[1]); } catch (e) { /* storage off */ } reloadFresh(m[1], true); return; }
        fresh = m[1]; banner();
      }
    } catch (e) { /* offline — try later */ }
  }
  function banner() {
    shown = true;
    const b = document.createElement('div');
    b.id = 'pk-update'; b.setAttribute('role', 'status');
    b.className = 'fixed left-3 right-3 bottom-3 sm:left-auto sm:w-96 z-[60] flex items-center gap-3 rounded-2xl bg-slate-900 text-white px-4 py-3 shadow-2xl';
    b.innerHTML = `<div class="min-w-0 mr-auto"><div class="font-semibold">🆕 Naya update aaya hai</div><div class="text-xs text-white/70">Reload karte hi naye features chalenge</div></div>
      <button type="button" data-pk-reload class="flex-none min-h-[40px] px-4 rounded-xl bg-white text-slate-900 font-bold">↻ Reload</button>`;
    document.body.appendChild(b);
    b.querySelector('[data-pk-reload]').onclick = (ev) => { ev.currentTarget.textContent = '… ho raha hai'; ev.currentTarget.disabled = true; reloadFresh(fresh); };
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(true); });
  window.addEventListener('focus', () => checkUpdate());
  setTimeout(() => checkUpdate(true), 2500);
  setInterval(checkUpdate, 2 * 60000);
  PK.checkUpdate = checkUpdate;
})(window.PK);
